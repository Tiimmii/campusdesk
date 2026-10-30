begin;

select plan(6);

insert into auth.users (
  id,
  instance_id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  created_at,
  updated_at,
  raw_app_meta_data,
  raw_user_meta_data
) values
  (
    '10000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'rls-a@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '10000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'rls-b@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  );

insert into public.tenants (id, slug, display_name, status)
values
  ('20000000-0000-0000-0000-000000000001', 'rls-test-alpha', 'RLS Test Alpha', 'active'),
  ('20000000-0000-0000-0000-000000000002', 'rls-test-beta', 'RLS Test Beta', 'active');

insert into public.user_profiles (id, auth_user_id, email, display_name)
values
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'rls-a@example.test', 'RLS A'),
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'rls-b@example.test', 'RLS B');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '20000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '20000000-0000-0000-0000-000000000002',
  '30000000-0000-0000-0000-000000000002',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'school_administrator';

insert into public.tenant_modules (tenant_id, module_id, status)
select '20000000-0000-0000-0000-000000000001', m.id, 'active'
from public.modules m
where m.slug = 'platform';

insert into public.tenant_modules (tenant_id, module_id, status)
select '20000000-0000-0000-0000-000000000002', m.id, 'active'
from public.modules m
where m.slug = 'platform';

insert into public.audit_events (tenant_id, actor_profile_id, action, entity_type, outcome)
values
  ('20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'tenant.read', 'tenant', 'success'),
  ('20000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', 'tenant.read', 'tenant', 'success');

set local role authenticated;
set local "request.jwt.claim.sub" = '10000000-0000-0000-0000-000000000001';

select is(
  (select count(*)::integer from public.tenants where slug like 'rls-test-%'),
  1,
  'tenant RLS limits authenticated user A to their tenant'
);

select is(
  (select count(*)::integer from public.tenant_modules tm join public.tenants t on t.id = tm.tenant_id where t.slug like 'rls-test-%'),
  1,
  'tenant_modules RLS limits authenticated user A to their tenant modules'
);

select is(
  (select count(*)::integer from public.audit_events ae join public.tenants t on t.id = ae.tenant_id where t.slug like 'rls-test-%'),
  1,
  'audit_events RLS limits authenticated user A to their tenant audit events'
);

set local "request.jwt.claim.sub" = '10000000-0000-0000-0000-000000000002';

select is(
  (select count(*)::integer from public.tenants where slug like 'rls-test-%'),
  1,
  'tenant RLS limits authenticated user B to their tenant'
);

select is(
  (select count(*)::integer from public.tenant_modules tm join public.tenants t on t.id = tm.tenant_id where t.slug like 'rls-test-%'),
  1,
  'tenant_modules RLS limits authenticated user B to their tenant modules'
);

select is(
  (select count(*)::integer from public.audit_events ae join public.tenants t on t.id = ae.tenant_id where t.slug like 'rls-test-%'),
  1,
  'audit_events RLS limits authenticated user B to their tenant audit events'
);

reset role;

select * from finish();

rollback;
