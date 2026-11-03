begin;

select plan(17);

-- AD-4 / AD-5 / AD-6: chat tables, atomic budget RPC, service-role-only access.

select has_table('public', 'chat_conversations', 'chat_conversations exists');
select has_table('public', 'chat_messages', 'chat_messages exists');
select has_function('public', 'chat_consume_budget', array['text', 'text', 'text'], 'budget rpc exists');

select ok(
  not has_function_privilege('anon', 'public.chat_consume_budget(text,text,text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.chat_consume_budget(text,text,text)', 'EXECUTE'),
  'budget rpc is not callable by anon or authenticated'
);
select ok(
  has_function_privilege('service_role', 'public.chat_consume_budget(text,text,text)', 'EXECUTE'),
  'budget rpc is callable by the service role'
);

-- Tight limits for the test, restored by the rollback.
-- Start from a clean slate so earlier traffic in the same minute cannot count.
delete from public.chat_budget_counters;
delete from public.chat_usage_daily;
update public.chat_settings
set anon_per_minute = 2, anon_per_day = 5, global_per_minute = 100,
    global_per_day = 6, global_per_month = 100;

select is((public.chat_consume_budget('landing', 'visitor-a', 'anon'))->>'allowed', 'true', 'first request is allowed');
select is((public.chat_consume_budget('landing', 'visitor-a', 'anon'))->>'allowed', 'true', 'second request is allowed');
select is(
  (public.chat_consume_budget('landing', 'visitor-a', 'anon'))->>'reason',
  'limit',
  'third request in the minute is limited'
);
select is(
  (public.chat_consume_budget('landing', 'visitor-b', 'anon'))->>'allowed',
  'true',
  'a second visitor has an independent allowance'
);

update public.chat_settings set global_per_day = 3;
select is(
  (public.chat_consume_budget('landing', 'visitor-c', 'anon'))->>'reason',
  'cap',
  'the global daily cap stops everyone'
);

-- A landing flood cannot exhaust the school assistant's cap.
update public.chat_settings set global_per_day = 1, landing_enabled = true;
delete from public.chat_budget_counters;
select public.chat_consume_budget('landing', 'flood-1', 'anon');
select is(
  (public.chat_consume_budget('landing', 'flood-2', 'anon'))->>'reason',
  'cap',
  'the landing assistant hits its own daily cap'
);
select is(
  (public.chat_consume_budget('school', 'a-real-user', 'user'))->>'allowed',
  'true',
  'the school assistant is unaffected by the landing cap'
);
delete from public.chat_budget_counters;

-- All assistants share a per-minute cap that protects the provider's limit.
update public.chat_settings set global_per_minute = 1, global_per_day = 100, landing_enabled = true;
delete from public.chat_budget_counters;
select public.chat_consume_budget('landing', 'rate-1', 'anon');
select is(
  (public.chat_consume_budget('school', 'rate-2', 'user'))->>'reason',
  'rate',
  'the per-minute cap spans both assistants'
);
delete from public.chat_budget_counters;

update public.chat_settings set landing_enabled = false;
select is(
  (public.chat_consume_budget('landing', 'visitor-d', 'anon'))->>'reason',
  'off',
  'the landing switch turns the assistant off'
);

select public.chat_record_usage('landing', 120, 40);
select public.chat_record_usage('landing', 30, 10);
select is(
  (select input_tokens::int + output_tokens::int from public.chat_usage_daily where surface = 'landing'),
  200,
  'usage accumulates tokens per day and surface'
);

-- Anonymous rows are unreachable to signed-in clients (AD-4).
insert into public.chat_conversations (id, surface, anon_session_hash, expires_at)
values ('c1000000-0000-0000-0000-000000000001', 'landing', 'hash-1', now() + interval '30 days');

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values (
  'c2000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'chat-user@example.test', '',
  now(), now(), now(), '{}', '{}'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c2000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

select is(
  (select count(*)::int from public.chat_conversations),
  0,
  'a signed-in user cannot read anonymous landing conversations'
);

select throws_ok(
  $$ select public.chat_consume_budget('school', 'x', 'user') $$,
  null,
  'a signed-in user cannot call the budget rpc'
);

select * from finish();
rollback;
