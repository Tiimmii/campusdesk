begin;

select plan(9);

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
    '13000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'school-profile-admin@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '13000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'school-profile-teacher@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '13000000-0000-0000-0000-000000000003',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'school-profile-other@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '13000000-0000-0000-0000-000000000004',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'school-profile-platform@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  );

insert into public.tenants (id, slug, display_name, tenant_type, status, school_type)
values
  ('23000000-0000-0000-0000-000000000001', 'profile-school', 'Profile School', 'school', 'setup', 'primary'),
  ('23000000-0000-0000-0000-000000000002', 'profile-other-school', 'Other Profile School', 'school', 'active', 'secondary'),
  ('23000000-0000-0000-0000-000000000003', 'profile-platform', 'Profile Platform', 'platform', 'active', null);

insert into public.user_profiles (id, auth_user_id, email, display_name)
values
  ('33000000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000001', 'school-profile-admin@example.test', 'School Profile Admin'),
  ('33000000-0000-0000-0000-000000000002', '13000000-0000-0000-0000-000000000002', 'school-profile-teacher@example.test', 'School Profile Teacher'),
  ('33000000-0000-0000-0000-000000000003', '13000000-0000-0000-0000-000000000003', 'school-profile-other@example.test', 'Other School Admin'),
  ('33000000-0000-0000-0000-000000000004', '13000000-0000-0000-0000-000000000004', 'school-profile-platform@example.test', 'Platform Profile Admin');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '23000000-0000-0000-0000-000000000001',
  '33000000-0000-0000-0000-000000000001',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '23000000-0000-0000-0000-000000000001',
  '33000000-0000-0000-0000-000000000002',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'teacher';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '23000000-0000-0000-0000-000000000002',
  '33000000-0000-0000-0000-000000000003',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '23000000-0000-0000-0000-000000000003',
  '33000000-0000-0000-0000-000000000004',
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
      and p.code = 'institution_profile.manage'
      and rtp.granted = true
  ),
  1,
  'School Administrator receives institution profile permission'
);

set local role authenticated;
set local "request.jwt.claim.sub" = '13000000-0000-0000-0000-000000000001';

select is(
  (
    select primary_institution_type
    from public.update_tenant_institution_profile(
      '23000000-0000-0000-0000-000000000001',
      'profile-school',
      'Profile School Updated',
      'Profile School Legal',
      array['primary', 'secondary', 'day'],
      'primary',
      'NG',
      'Africa/Lagos'
    )
  ),
  'primary',
  'School Administrator can update own tenant institution profile'
);

select is(
  (
    select metadata #>> '{institution_profile,institutionTypes,2}'
    from public.tenants
    where id = '23000000-0000-0000-0000-000000000001'
  ),
  'secondary',
  'RPC persists multi-type institution profile metadata'
);

select is(
  (
    select count(*)::integer
    from public.audit_events ae
    where ae.tenant_id = '23000000-0000-0000-0000-000000000001'
      and ae.action = 'institution_profile.updated'
      and ae.previous_values->>'displayName' = 'Profile School'
      and ae.new_values->>'displayName' = 'Profile School Updated'
      and ae.new_values->>'primaryInstitutionType' = 'primary'
  ),
  1,
  'RPC writes institution profile audit event with previous and new values'
);

select throws_ok(
  $$
    select * from public.update_tenant_institution_profile(
      '23000000-0000-0000-0000-000000000001',
      'profile-school',
      'Profile School Updated',
      'Profile School Legal',
      array['space_school'],
      'space_school',
      'NG',
      'Africa/Lagos'
    )
  $$,
  'INSTITUTION_PROFILE_INVALID_TYPES',
  'RPC rejects unsupported institution types'
);

select throws_ok(
  $$
    select * from public.update_tenant_institution_profile(
      '23000000-0000-0000-0000-000000000001',
      'profile-school',
      'Profile School Updated',
      'Profile School Legal',
      array['primary'],
      'secondary',
      'NG',
      'Africa/Lagos'
    )
  $$,
  'INSTITUTION_PROFILE_INVALID_PRIMARY_TYPE',
  'RPC requires primary type to be one of the selected institution types'
);

set local "request.jwt.claim.sub" = '13000000-0000-0000-0000-000000000002';

select throws_ok(
  $$
    select * from public.update_tenant_institution_profile(
      '23000000-0000-0000-0000-000000000001',
      'profile-school',
      'Teacher Attempt',
      null,
      array['primary'],
      'primary',
      'NG',
      'Africa/Lagos'
    )
  $$,
  'INSTITUTION_PROFILE_FORBIDDEN',
  'Non-admin tenant members cannot update institution profile'
);

set local "request.jwt.claim.sub" = '13000000-0000-0000-0000-000000000003';

select throws_ok(
  $$
    select * from public.update_tenant_institution_profile(
      '23000000-0000-0000-0000-000000000001',
      'profile-school',
      'Other Tenant Attempt',
      null,
      array['primary'],
      'primary',
      'NG',
      'Africa/Lagos'
    )
  $$,
  'INSTITUTION_PROFILE_FORBIDDEN',
  'School Administrator from another tenant cannot update target tenant profile'
);

set local "request.jwt.claim.sub" = '13000000-0000-0000-0000-000000000004';

select throws_ok(
  $$
    select * from public.update_tenant_institution_profile(
      '23000000-0000-0000-0000-000000000001',
      'profile-school',
      'Platform Attempt',
      null,
      array['primary'],
      'primary',
      'NG',
      'Africa/Lagos'
    )
  $$,
  'INSTITUTION_PROFILE_FORBIDDEN',
  'Platform platform actor cannot use school institution profile RPC without matching tenant membership'
);

reset role;

select * from finish();

rollback;
