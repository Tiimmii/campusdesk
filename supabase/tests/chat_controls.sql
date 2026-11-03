begin;

select plan(9);

-- FR-17, FR-20..22: the per-school switch and the owner controls refuse
-- anyone who lacks the permission or the Platform super administrator role.

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values (
  'c3000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'chat-controls@example.test', '',
  now(), now(), now(), '{}', '{}'
);
insert into public.tenants (id, slug, display_name, tenant_type, status)
values ('c4000000-0000-0000-0000-000000000001', 'chat-controls', 'Chat Controls School', 'school', 'active');

select has_table('public', 'chat_tenant_settings', 'chat_tenant_settings exists');
select ok(
  not has_function_privilege('anon', 'public.chat_set_tenant_assistant(uuid,boolean)', 'EXECUTE'),
  'anon cannot call chat_set_tenant_assistant'
);
select ok(
  not has_function_privilege('anon', 'public.chat_admin_overview()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.chat_admin_update_settings(jsonb)', 'EXECUTE'),
  'anon cannot call the owner functions'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c3000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

select throws_ok(
  $$ select public.chat_set_tenant_assistant('c4000000-0000-0000-0000-000000000001', false) $$,
  'CHAT_TENANT_SETTING_FORBIDDEN',
  'a user without institution_profile.manage cannot switch a school off'
);
select throws_ok(
  $$ select public.chat_admin_overview() $$,
  'CHAT_ADMIN_FORBIDDEN',
  'a non-owner cannot read the usage overview'
);
select throws_ok(
  $$ select public.chat_admin_update_settings('{"enabled": false}'::jsonb) $$,
  'CHAT_ADMIN_FORBIDDEN',
  'a non-owner cannot change limits or switches'
);
select is(
  (select count(*)::int from public.chat_tenant_settings),
  0,
  'a non-member sees no school settings rows'
);
select throws_ok(
  $$ select * from public.chat_settings $$,
  null,
  'chat_settings is not readable by a signed-in user'
);
select throws_ok(
  $$ select * from public.chat_usage_daily $$,
  null,
  'chat_usage_daily is not readable by a signed-in user'
);

select * from finish();
rollback;
