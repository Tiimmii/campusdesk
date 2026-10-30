begin;

select plan(2);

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
    '11000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'platform-decision@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '11000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'school-decision@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  );

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('21000000-0000-0000-0000-000000000001', 'decision-platform', 'Decision Platform', 'platform', 'active'),
  ('21000000-0000-0000-0000-000000000002', 'decision-school', 'Decision School', 'school', 'active');

insert into public.user_profiles (id, auth_user_id, email, display_name)
values
  ('31000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001', 'platform-decision@example.test', 'Platform Decision'),
  ('31000000-0000-0000-0000-000000000002', '11000000-0000-0000-0000-000000000002', 'school-decision@example.test', 'School Decision');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '21000000-0000-0000-0000-000000000001',
  '31000000-0000-0000-0000-000000000001',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'platform_super_admin';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '21000000-0000-0000-0000-000000000002',
  '31000000-0000-0000-0000-000000000002',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'school_administrator';

insert into public.access_requests (
  id,
  school_name,
  contact_name,
  contact_email,
  school_type,
  estimated_student_count,
  modules_of_interest
) values (
  '41000000-0000-0000-0000-000000000001',
  'Decision RLS School',
  'Decision Contact',
  'decision@example.test',
  'Secondary',
  120,
  array['records']
);

set local role authenticated;
set local "request.jwt.claim.sub" = '11000000-0000-0000-0000-000000000001';

with changed as (
  update public.access_requests
  set
    status = 'reviewing',
    notes = 'Reviewed by platform actor.',
    reviewed_by_profile_id = '31000000-0000-0000-0000-000000000001',
    reviewed_at = now(),
    updated_at = now()
  where id = '41000000-0000-0000-0000-000000000001'
  returning id
)
select is(
  (select count(*)::integer from changed),
  1,
  'Platform platform actor can update access request decision fields'
);

set local "request.jwt.claim.sub" = '11000000-0000-0000-0000-000000000002';

with changed as (
  update public.access_requests
  set
    status = 'declined',
    notes = 'Attempted by school actor.',
    reviewed_by_profile_id = '31000000-0000-0000-0000-000000000002',
    reviewed_at = now(),
    updated_at = now()
  where id = '41000000-0000-0000-0000-000000000001'
  returning id
)
select is(
  (select count(*)::integer from changed),
  0,
  'School actor cannot update access request decision fields'
);

reset role;

select * from finish();

rollback;
