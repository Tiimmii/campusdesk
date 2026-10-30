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
    '11000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'platform-module@example.test',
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
    'school-module@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  );

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('21000000-0000-0000-0000-000000000001', 'module-platform', 'Module Platform', 'platform', 'active'),
  ('21000000-0000-0000-0000-000000000002', 'module-school', 'Module School', 'school', 'active'),
  ('21000000-0000-0000-0000-000000000003', 'module-deleted-school', 'Deleted Module School', 'school', 'active'),
  ('21000000-0000-0000-0000-000000000004', 'module-target-platform', 'Target Platform', 'platform', 'active');

update public.tenants
set deleted_at = now()
where id = '21000000-0000-0000-0000-000000000003';

insert into public.user_profiles (id, auth_user_id, email, display_name)
values
  ('31000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001', 'platform-module@example.test', 'Platform Module'),
  ('31000000-0000-0000-0000-000000000002', '11000000-0000-0000-0000-000000000002', 'school-module@example.test', 'School Module');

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

set local role authenticated;
set local "request.jwt.claim.sub" = '11000000-0000-0000-0000-000000000001';

select is(
  (
    select new_state
    from public.update_tenant_module_activation(
      '21000000-0000-0000-0000-000000000002',
      'module-school',
      'records',
      true
    )
  ),
  'active',
  'Platform can activate a school tenant module through the constrained RPC'
);

select is(
  (
    select tm.status
    from public.tenant_modules tm
    join public.modules m on m.id = tm.module_id
    where tm.tenant_id = '21000000-0000-0000-0000-000000000002'
      and m.slug = 'records'
  ),
  'active',
  'RPC persists the tenant module activation state'
);

select is(
  (
    select count(*)::integer
    from public.audit_events ae
    where ae.tenant_id = '21000000-0000-0000-0000-000000000002'
      and ae.action = 'module_activation.updated'
      and ae.previous_values->>'status' = 'inactive'
      and ae.new_values->>'status' = 'active'
  ),
  1,
  'RPC writes the audit event in the same transaction'
);

select is(
  (
    select new_state
    from public.update_tenant_module_activation(
      '21000000-0000-0000-0000-000000000002',
      'module-school',
      'records',
      false
    )
  ),
  'inactive',
  'Platform can deactivate an active school tenant module'
);

select throws_ok(
  $$
    select * from public.update_tenant_module_activation(
      '21000000-0000-0000-0000-000000000002',
      'wrong-slug',
      'records',
      true
    )
  $$,
  'TENANT_MODULE_ACTIVATION_TENANT_NOT_FOUND',
  'RPC rejects mismatched tenant id and slug'
);

select throws_ok(
  $$
    select * from public.update_tenant_module_activation(
      '21000000-0000-0000-0000-000000000003',
      'module-deleted-school',
      'records',
      true
    )
  $$,
  'TENANT_MODULE_ACTIVATION_TENANT_NOT_FOUND',
  'RPC rejects deleted school tenants'
);

select throws_ok(
  $$
    select * from public.update_tenant_module_activation(
      '21000000-0000-0000-0000-000000000004',
      'module-target-platform',
      'records',
      true
    )
  $$,
  'TENANT_MODULE_ACTIVATION_TENANT_NOT_FOUND',
  'RPC rejects platform tenants as activation targets'
);

set local "request.jwt.claim.sub" = '11000000-0000-0000-0000-000000000002';

select throws_ok(
  $$
    select * from public.update_tenant_module_activation(
      '21000000-0000-0000-0000-000000000002',
      'module-school',
      'records',
      true
    )
  $$,
  'TENANT_MODULE_ACTIVATION_FORBIDDEN',
  'school actors cannot mutate module activation through the RPC'
);

reset role;

select * from finish();

rollback;
