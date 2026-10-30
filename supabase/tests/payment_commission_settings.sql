-- S15-2 (Epic 11, Story 11.2): Configure commission and service fee.

begin;

select plan(29);

-- ---------------------------------------------------------------------------
-- Structural
-- ---------------------------------------------------------------------------

select has_table('public', 'payment_commission_settings', 'payment_commission_settings table exists');
select has_column('public', 'payment_commission_settings', 'tenant_id', 'payment_commission_settings has tenant_id');
select has_column('public', 'payment_commission_settings', 'commission_percentage', 'payment_commission_settings has commission_percentage');
select has_column('public', 'payment_commission_settings', 'idempotency_key', 'payment_commission_settings has idempotency_key');

select ok(
  not has_table_privilege('authenticated', 'public.payment_commission_settings', 'SELECT')
  and not has_table_privilege('authenticated', 'public.payment_commission_settings', 'INSERT')
  and not has_table_privilege('authenticated', 'public.payment_commission_settings', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.payment_commission_settings', 'DELETE'),
  'authenticated has no direct table access at all - RPC-only, matching platform-configuration-data posture'
);

select ok(
  exists (
    select 1 from public.permissions
    where code = 'finance.commission.manage'
      and module_id = (select id from public.modules where slug = 'finance')
  ),
  'finance.commission.manage permission is seeded and associated with the finance module'
);

select ok(
  exists (
    select 1
    from public.role_templates rt
    join public.role_template_permissions rtp on rtp.role_template_id = rt.id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'platform_super_admin'
      and p.code = 'finance.commission.manage'
      and rtp.granted
  ),
  'platform_super_admin holds finance.commission.manage'
);

select has_function('public', 'get_effective_payment_commission_settings', ARRAY['uuid'], 'get_effective_payment_commission_settings RPC exists');
select has_function('public', 'set_payment_commission_settings', ARRAY['uuid','uuid','numeric','numeric','numeric'], 'set_payment_commission_settings RPC exists');

select ok(
  not has_function_privilege('anon', 'public.get_effective_payment_commission_settings(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.set_payment_commission_settings(uuid,uuid,numeric,numeric,numeric)', 'EXECUTE'),
  'anon cannot execute either RPC'
);

-- ---------------------------------------------------------------------------
-- Platform tenant + default row (migration's own idempotent ensure-step)
-- ---------------------------------------------------------------------------

select is(
  (select count(*)::integer from public.tenants where tenant_type = 'platform'),
  1,
  'exactly one platform tenant exists after db reset - the migration''s own ensure-step, not a test fixture'
);

select id as platform_tenant_id from public.tenants where tenant_type = 'platform' \gset

select ok(
  (select commission_percentage from public.payment_commission_settings where tenant_id = :'platform_tenant_id'::uuid) = 0
  and (select service_fee_percentage from public.payment_commission_settings where tenant_id = :'platform_tenant_id'::uuid) = 0
  and (select service_fee_cap_amount from public.payment_commission_settings where tenant_id = :'platform_tenant_id'::uuid) = 0,
  'the platform tenant''s default row is seeded with the inert 0/0/0 placeholder'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('d9700000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'commission-admin-a@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9700000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'commission-platform@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9700000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'commission-nomember@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('d9710000-0000-0000-0000-000000000001', 'commission-school-a', 'Commission School A', 'school', 'active'),
  ('d9710000-0000-0000-0000-000000000002', 'commission-school-b', 'Commission School B', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id in (
    'd9710000-0000-0000-0000-000000000001',
    'd9710000-0000-0000-0000-000000000002'
  )
  and m.slug = 'finance';

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('d9720000-0000-0000-0000-000000000001', 'd9700000-0000-0000-0000-000000000001', 'commission-admin-a@example.test', 'Commission Admin A', 'active'),
  ('d9720000-0000-0000-0000-000000000002', 'd9700000-0000-0000-0000-000000000002', 'commission-platform@example.test', 'Commission Platform Admin', 'active'),
  ('d9720000-0000-0000-0000-000000000003', 'd9700000-0000-0000-0000-000000000003', 'commission-nomember@example.test', 'Commission No Member', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'd9710000-0000-0000-0000-000000000001'::uuid, 'd9720000-0000-0000-0000-000000000001'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select t.id, 'd9720000-0000-0000-0000-000000000002'::uuid, rt.id, 'active'
from public.tenants t, public.role_templates rt
where t.tenant_type = 'platform' and rt.slug = 'platform_super_admin';

set local role authenticated;

-- ---------------------------------------------------------------------------
-- get_effective_payment_commission_settings
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9700000-0000-0000-0000-000000000003';
select throws_ok(
  $$ select * from public.get_effective_payment_commission_settings('d9710000-0000-0000-0000-000000000001') $$,
  'P0001',
  'PAYMENT_COMMISSION_FORBIDDEN',
  'a caller with no membership on the target tenant and no platform role is rejected'
);

set local "request.jwt.claim.sub" = 'd9700000-0000-0000-0000-000000000001';
select is(
  (select is_platform_default from public.get_effective_payment_commission_settings('d9710000-0000-0000-0000-000000000001')),
  true,
  'a member of the target tenant reads the platform default when the tenant has no override'
);

set local "request.jwt.claim.sub" = 'd9700000-0000-0000-0000-000000000002';
select is(
  (select is_platform_default from public.get_effective_payment_commission_settings('d9710000-0000-0000-0000-000000000001')),
  true,
  'an platform_super_admin can read a school''s effective settings despite holding no membership there'
);

select throws_ok(
  $$ select * from public.get_effective_payment_commission_settings('00000000-0000-0000-0000-000000000000') $$,
  'P0001',
  'PAYMENT_COMMISSION_TENANT_NOT_FOUND',
  'a nonexistent tenant id is rejected rather than silently returning the platform default'
);

select is(
  (select is_platform_default from public.get_effective_payment_commission_settings(:'platform_tenant_id'::uuid)),
  true,
  'querying the platform tenant''s own id correctly reports is_platform_default = true, not false'
);

-- ---------------------------------------------------------------------------
-- set_payment_commission_settings - rejections
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9700000-0000-0000-0000-000000000001';
select throws_ok(
  $$ select * from public.set_payment_commission_settings('d9710000-0000-0000-0000-000000000001', gen_random_uuid(), 5, 1.5, 500) $$,
  'P0001',
  'PAYMENT_COMMISSION_SET_FORBIDDEN',
  'a school_administrator cannot configure their own school''s commission'
);

set local "request.jwt.claim.sub" = 'd9700000-0000-0000-0000-000000000003';
select throws_ok(
  $$ select * from public.set_payment_commission_settings('d9710000-0000-0000-0000-000000000001', gen_random_uuid(), 5, 1.5, 500) $$,
  'P0001',
  'PAYMENT_COMMISSION_SET_FORBIDDEN',
  'an actor with zero platform membership at all is rejected'
);

-- ---------------------------------------------------------------------------
-- set_payment_commission_settings - happy path (platform_super_admin)
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9700000-0000-0000-0000-000000000002';

select settings_id as a_settings_id from public.set_payment_commission_settings(
  'd9710000-0000-0000-0000-000000000001', 'd9730000-0000-0000-0000-000000000001', 5, 1.5, 500
) \gset

select ok(
  (
    select count(*)::integer
    from public.audit_events
    where entity_type = 'payment_commission_settings'
      and entity_id = :'a_settings_id'::uuid
      and action = 'finance.commission_settings.created'
      and previous_values is null
  ) = 1,
  'a first-ever override writes an audit event with previous_values = null'
);

select is(
  (select is_platform_default from public.get_effective_payment_commission_settings('d9710000-0000-0000-0000-000000000001')),
  false,
  'once a school has its own override, get_effective_payment_commission_settings stops reporting the platform default'
);

select is(
  (select settings_id from public.set_payment_commission_settings(
    'd9710000-0000-0000-0000-000000000001', 'd9730000-0000-0000-0000-000000000001', 5, 1.5, 500
  )),
  :'a_settings_id'::uuid,
  'an identical-key replay returns the same row rather than raising or inserting a new one'
);

select throws_ok(
  $$ select * from public.set_payment_commission_settings('d9710000-0000-0000-0000-000000000001', 'd9730000-0000-0000-0000-000000000001', 7, 1.5, 500) $$,
  'P0001',
  'PAYMENT_COMMISSION_SET_IDEMPOTENCY_KEY_REUSED',
  'the same idempotency key resubmitted with a different payload is rejected, not silently applied'
);

select public.set_payment_commission_settings(
  'd9710000-0000-0000-0000-000000000001', 'd9730000-0000-0000-0000-000000000002', 7, 2, 750
);

select ok(
  (
    select count(*)::integer
    from public.audit_events
    where entity_type = 'payment_commission_settings'
      and entity_id = :'a_settings_id'::uuid
      and action = 'finance.commission_settings.updated'
      and previous_values->>'commission_percentage' = '5'
      and new_values->>'commission_percentage' = '7'
  ) = 1,
  'a genuine update (new key, changed values) writes an audit event with real previous/new values'
);

-- ---------------------------------------------------------------------------
-- Updating the platform default itself
-- ---------------------------------------------------------------------------

select public.set_payment_commission_settings(
  :'platform_tenant_id'::uuid, 'd9730000-0000-0000-0000-000000000003', 3, 1, 250
);

-- Queried as the platform_super_admin actor (already authorized regardless of
-- membership) rather than school-admin-a, who has no membership on tenant B.
set local "request.jwt.claim.sub" = 'd9700000-0000-0000-0000-000000000002';
select is(
  (select commission_percentage from public.get_effective_payment_commission_settings('d9710000-0000-0000-0000-000000000002')),
  3::numeric,
  'updating the platform tenant''s own row updates the default a different, still-unconfigured tenant falls back to'
);

-- ---------------------------------------------------------------------------
-- Validation
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9700000-0000-0000-0000-000000000002';
select throws_ok(
  $$ select * from public.set_payment_commission_settings('d9710000-0000-0000-0000-000000000002', gen_random_uuid(), 150, 1, 500) $$,
  'P0001',
  'PAYMENT_COMMISSION_SET_INVALID_COMMISSION',
  'an out-of-range commission percentage is rejected'
);

select throws_ok(
  $$ select * from public.set_payment_commission_settings('d9710000-0000-0000-0000-000000000002', gen_random_uuid(), 5, 101, 500) $$,
  'P0001',
  'PAYMENT_COMMISSION_SET_INVALID_SERVICE_FEE',
  'an out-of-range service fee percentage is rejected'
);

select throws_ok(
  $$ select * from public.set_payment_commission_settings('d9710000-0000-0000-0000-000000000002', gen_random_uuid(), 5, 1, -1) $$,
  'P0001',
  'PAYMENT_COMMISSION_SET_INVALID_SERVICE_FEE_CAP',
  'a negative service fee cap is rejected'
);

-- ---------------------------------------------------------------------------
-- Audit module resolution failure
-- ---------------------------------------------------------------------------

reset role;
update public.modules set is_active = false where slug = 'finance';
set local role authenticated;

select throws_ok(
  $$ select * from public.set_payment_commission_settings('d9710000-0000-0000-0000-000000000002', gen_random_uuid(), 5, 1, 500) $$,
  'P0001',
  'PAYMENT_COMMISSION_SET_AUDIT_MODULE_NOT_FOUND',
  'a globally-deactivated finance module blocks the write with a clear error'
);

reset role;
update public.modules set is_active = true where slug = 'finance';
set local role authenticated;

reset role;

select * from finish();
rollback;
