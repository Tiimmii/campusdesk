begin;

select plan(5);

-- Rework phase 1 (Today): list_desk_marking_queue groups submitted, ungraded
-- sittings per assessment behind the same actor gate as
-- count_assessment_sessions_needing_grading.

select has_function(
  'public', 'list_desk_marking_queue',
  array['uuid', 'text'],
  'list_desk_marking_queue function exists'
);

select ok(
  has_function_privilege('authenticated', 'public.list_desk_marking_queue(uuid,text)', 'EXECUTE'),
  'authenticated can call list_desk_marking_queue'
);

select ok(
  not has_function_privilege('anon', 'public.list_desk_marking_queue(uuid,text)', 'EXECUTE'),
  'anon cannot call list_desk_marking_queue'
);

select is(
  (select prosecdef from pg_proc where proname = 'list_desk_marking_queue'),
  true,
  'list_desk_marking_queue is security definer (scope is enforced inside)'
);

-- A signed-in user with no membership in the tenant is turned away by
-- resolve_examination_actor before any row is read.
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values (
  'd1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'desk-outsider@example.test', '',
  now(), now(), now(), '{}', '{}'
);
insert into public.tenants (id, slug, display_name, tenant_type, status)
values ('d2000000-0000-0000-0000-000000000001', 'desk-school', 'Desk School', 'school', 'active');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"d1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

select throws_ok(
  $$ select * from public.list_desk_marking_queue('d2000000-0000-0000-0000-000000000001', 'desk-school') $$,
  null,
  'a user with no membership cannot read the marking queue'
);

select * from finish();
rollback;
