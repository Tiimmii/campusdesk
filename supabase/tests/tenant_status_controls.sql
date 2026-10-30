begin;

select plan(8);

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
    '12000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'platform-status@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '12000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'school-status@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  );

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('22000000-0000-0000-0000-000000000001', 'status-platform', 'Status Platform', 'platform', 'active'),
  ('22000000-0000-0000-0000-000000000002', 'status-school', 'Status School', 'school', 'active'),
  ('22000000-0000-0000-0000-000000000003', 'status-platform-target', 'Status Platform Target', 'platform', 'active');

insert into public.user_profiles (id, auth_user_id, email, display_name)
values
  ('32000000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000001', 'platform-status@example.test', 'Platform Status'),
  ('32000000-0000-0000-0000-000000000002', '12000000-0000-0000-0000-000000000002', 'school-status@example.test', 'School Status');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '22000000-0000-0000-0000-000000000001',
  '32000000-0000-0000-0000-000000000001',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'platform_super_admin';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '22000000-0000-0000-0000-000000000002',
  '32000000-0000-0000-0000-000000000002',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'school_administrator';

set local role authenticated;
set local "request.jwt.claim.sub" = '12000000-0000-0000-0000-000000000001';

select is(
  (
    select new_status
    from public.update_tenant_status(
      '22000000-0000-0000-0000-000000000002',
      'status-school',
      'suspended',
      'Subscription review required'
    )
  ),
  'suspended',
  'Platform can suspend an active school tenant through the constrained RPC'
);

select is(
  (
    select status
    from public.tenants
    where id = '22000000-0000-0000-0000-000000000002'
  ),
  'suspended',
  'RPC persists suspended tenant status'
);

select is(
  (
    select count(*)::integer
    from public.audit_events ae
    where ae.tenant_id = '22000000-0000-0000-0000-000000000002'
      and ae.action = 'tenant_status.updated'
      and ae.previous_values->>'status' = 'active'
      and ae.new_values->>'status' = 'suspended'
      and ae.data->>'reason' = 'Subscription review required'
  ),
  1,
  'RPC writes a tenant status audit event with reason and transition'
);

select is(
  (
    select new_status
    from public.update_tenant_status(
      '22000000-0000-0000-0000-000000000002',
      'status-school',
      'active',
      'Resolved by Platform'
    )
  ),
  'active',
  'Platform can reactivate a suspended school tenant'
);

select throws_ok(
  $$
    select * from public.update_tenant_status(
      '22000000-0000-0000-0000-000000000002',
      'status-school',
      'active',
      'Already active'
    )
  $$,
  'TENANT_STATUS_UPDATE_NOOP',
  'RPC rejects no-op status transitions'
);

select throws_ok(
  $$
    select * from public.update_tenant_status(
      '22000000-0000-0000-0000-000000000003',
      'status-platform-target',
      'suspended',
      'Cannot suspend platform target'
    )
  $$,
  'TENANT_STATUS_UPDATE_TENANT_NOT_FOUND',
  'RPC rejects platform tenants as status-control targets'
);

select throws_ok(
  $$
    select * from public.update_tenant_status(
      '22000000-0000-0000-0000-000000000002',
      'status-school',
      'archived',
      'Invalid status target'
    )
  $$,
  'TENANT_STATUS_UPDATE_INVALID_TRANSITION',
  'RPC rejects invalid status transition targets'
);

set local "request.jwt.claim.sub" = '12000000-0000-0000-0000-000000000002';

select throws_ok(
  $$
    select * from public.update_tenant_status(
      '22000000-0000-0000-0000-000000000002',
      'status-school',
      'suspended',
      'School actor attempt'
    )
  $$,
  'TENANT_STATUS_UPDATE_FORBIDDEN',
  'school actors cannot mutate tenant status through the RPC'
);

reset role;

select * from finish();

rollback;
