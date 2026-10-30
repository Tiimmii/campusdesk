begin;

select plan(12);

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
    '14000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'account-expectations-admin@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '14000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'account-expectations-teacher@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '14000000-0000-0000-0000-000000000003',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'account-expectations-other@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '14000000-0000-0000-0000-000000000004',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'account-expectations-platform@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  );

insert into public.tenants (id, slug, display_name, tenant_type, status, school_type)
values
  ('24000000-0000-0000-0000-000000000001', 'expectations-school', 'Expectations School', 'school', 'setup', 'primary'),
  ('24000000-0000-0000-0000-000000000002', 'expectations-other-school', 'Other Expectations School', 'school', 'active', 'secondary'),
  ('24000000-0000-0000-0000-000000000003', 'expectations-platform', 'Expectations Platform', 'platform', 'active', null),
  ('24000000-0000-0000-0000-000000000004', 'expectations-suspended-school', 'Suspended Expectations School', 'school', 'suspended', 'primary');

insert into public.user_profiles (id, auth_user_id, email, display_name)
values
  ('34000000-0000-0000-0000-000000000001', '14000000-0000-0000-0000-000000000001', 'account-expectations-admin@example.test', 'Expectations Admin'),
  ('34000000-0000-0000-0000-000000000002', '14000000-0000-0000-0000-000000000002', 'account-expectations-teacher@example.test', 'Expectations Teacher'),
  ('34000000-0000-0000-0000-000000000003', '14000000-0000-0000-0000-000000000003', 'account-expectations-other@example.test', 'Other Expectations Admin'),
  ('34000000-0000-0000-0000-000000000004', '14000000-0000-0000-0000-000000000004', 'account-expectations-platform@example.test', 'Platform Expectations Admin');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '24000000-0000-0000-0000-000000000001',
  '34000000-0000-0000-0000-000000000001',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '24000000-0000-0000-0000-000000000004',
  '34000000-0000-0000-0000-000000000001',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '24000000-0000-0000-0000-000000000001',
  '34000000-0000-0000-0000-000000000002',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'teacher';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '24000000-0000-0000-0000-000000000002',
  '34000000-0000-0000-0000-000000000003',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '24000000-0000-0000-0000-000000000003',
  '34000000-0000-0000-0000-000000000004',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'platform_super_admin';

select is(
  (
    select count(*)::integer
    from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'school_administrator'
      and p.code = 'account_expectations.manage'
      and rtp.granted = true
  ),
  1,
  'School Administrator receives account expectations permission'
);

set local role authenticated;
set local "request.jwt.claim.sub" = '14000000-0000-0000-0000-000000000001';

select is(
  (
    select parent_account_requirement
    from public.update_tenant_account_expectations(
      '24000000-0000-0000-0000-000000000001',
      'expectations-school',
      'required',
      'disabled'
    )
  ),
  'required',
  'School Administrator can update own tenant account expectations'
);

select is(
  (
    select student_account_requirement
    from public.tenants
    where id = '24000000-0000-0000-0000-000000000001'
  ),
  'disabled',
  'RPC persists student account requirement on the tenant row'
);

select is(
  (
    select count(*)::integer
    from public.audit_events ae
    where ae.tenant_id = '24000000-0000-0000-0000-000000000001'
      and ae.action = 'account_expectations.updated'
      and ae.previous_values->>'parentAccountRequirement' = 'optional'
      and ae.new_values->>'parentAccountRequirement' = 'required'
      and ae.new_values->>'studentAccountRequirement' = 'disabled'
  ),
  1,
  'RPC writes account expectations audit event with previous and new values'
);

select is(
  (
    select count(*)::integer
    from public.update_tenant_account_expectations(
      '24000000-0000-0000-0000-000000000001',
      'expectations-school',
      'required',
      'disabled'
    )
  ),
  1,
  'Resubmitting identical values still returns the current row'
);

select is(
  (
    select count(*)::integer
    from public.audit_events ae
    where ae.tenant_id = '24000000-0000-0000-0000-000000000001'
      and ae.action = 'account_expectations.updated'
  ),
  1,
  'Resubmitting identical values does not write a duplicate no-op audit event'
);

select throws_ok(
  $$
    select * from public.update_tenant_account_expectations(
      '24000000-0000-0000-0000-000000000001',
      'expectations-school',
      'mandatory',
      'disabled'
    )
  $$,
  'ACCOUNT_EXPECTATIONS_INVALID_PARENT_REQUIREMENT',
  'RPC rejects an unsupported parent account requirement value'
);

select throws_ok(
  $$
    select * from public.update_tenant_account_expectations(
      '24000000-0000-0000-0000-000000000001',
      'expectations-school',
      'required',
      'mandatory'
    )
  $$,
  'ACCOUNT_EXPECTATIONS_INVALID_STUDENT_REQUIREMENT',
  'RPC rejects an unsupported student account requirement value'
);

select throws_ok(
  $$
    select * from public.update_tenant_account_expectations(
      '24000000-0000-0000-0000-000000000004',
      'expectations-suspended-school',
      'required',
      'required'
    )
  $$,
  'ACCOUNT_EXPECTATIONS_TENANT_SUSPENDED',
  'RPC rejects updates against a suspended tenant'
);

set local "request.jwt.claim.sub" = '14000000-0000-0000-0000-000000000002';

select throws_ok(
  $$
    select * from public.update_tenant_account_expectations(
      '24000000-0000-0000-0000-000000000001',
      'expectations-school',
      'required',
      'required'
    )
  $$,
  'ACCOUNT_EXPECTATIONS_FORBIDDEN',
  'Non-admin tenant members cannot update account expectations'
);

set local "request.jwt.claim.sub" = '14000000-0000-0000-0000-000000000003';

select throws_ok(
  $$
    select * from public.update_tenant_account_expectations(
      '24000000-0000-0000-0000-000000000001',
      'expectations-school',
      'required',
      'required'
    )
  $$,
  'ACCOUNT_EXPECTATIONS_FORBIDDEN',
  'School Administrator from another tenant cannot update target tenant account expectations'
);

set local "request.jwt.claim.sub" = '14000000-0000-0000-0000-000000000004';

select throws_ok(
  $$
    select * from public.update_tenant_account_expectations(
      '24000000-0000-0000-0000-000000000001',
      'expectations-school',
      'required',
      'required'
    )
  $$,
  'ACCOUNT_EXPECTATIONS_FORBIDDEN',
  'Platform platform actor cannot use school account expectations RPC without matching tenant membership'
);

reset role;

select * from finish();

rollback;
