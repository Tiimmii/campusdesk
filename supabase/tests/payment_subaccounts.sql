-- S15-1 (Epic 11, Story 11.1): Subaccount onboarding and verification.

begin;

select plan(39);

-- ---------------------------------------------------------------------------
-- Structural
-- ---------------------------------------------------------------------------

select has_table('public', 'payment_subaccounts', 'payment_subaccounts table exists');
select has_column('public', 'payment_subaccounts', 'tenant_id', 'payment_subaccounts has tenant_id');
select has_column('public', 'payment_subaccounts', 'verification_status', 'payment_subaccounts has verification_status');
select has_column('public', 'payment_subaccounts', 'percentage_charge', 'payment_subaccounts has percentage_charge');

select ok(
  exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'payment_subaccounts'
      and policyname = 'payment_subaccounts_select_staff'
  ),
  'payment_subaccounts_select_staff RLS policy exists'
);

select ok(
  not has_table_privilege('authenticated', 'public.payment_subaccounts', 'INSERT')
  and not has_table_privilege('authenticated', 'public.payment_subaccounts', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.payment_subaccounts', 'DELETE'),
  'authenticated has no direct insert/update/delete on payment_subaccounts'
);

select ok(
  exists (select 1 from public.permissions where code = 'finance.subaccount.manage'),
  'finance.subaccount.manage permission is seeded'
);

select ok(
  exists (
    select 1
    from public.role_templates rt
    join public.role_template_permissions rtp on rtp.role_template_id = rt.id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'school_administrator'
      and p.code = 'finance.subaccount.manage'
      and rtp.granted
  )
  and not exists (
    select 1
    from public.role_templates rt
    join public.role_template_permissions rtp on rtp.role_template_id = rt.id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'ict_administrator'
      and p.code = 'finance.subaccount.manage'
      and rtp.granted
  ),
  'school_administrator holds finance.subaccount.manage, ict_administrator does not'
);

select has_function('public', 'initiate_payment_subaccount', ARRAY['uuid','text','uuid','text','text','text','text','numeric'], 'initiate_payment_subaccount RPC exists');
select has_function('public', 'finalize_payment_subaccount', ARRAY['uuid','text','text','text','text','boolean'], 'finalize_payment_subaccount RPC exists');
select has_function('public', 'get_payment_subaccount_status', ARRAY['uuid','text'], 'get_payment_subaccount_status RPC exists');

select ok(
  not has_function_privilege('anon', 'public.initiate_payment_subaccount(uuid,text,uuid,text,text,text,text,numeric)', 'EXECUTE'),
  'anon cannot execute initiate_payment_subaccount'
);
select ok(
  not has_function_privilege('anon', 'public.finalize_payment_subaccount(uuid,text,text,text,text,boolean)', 'EXECUTE'),
  'anon cannot execute finalize_payment_subaccount'
);
select ok(
  not has_function_privilege('anon', 'public.get_payment_subaccount_status(uuid,text)', 'EXECUTE'),
  'anon cannot execute get_payment_subaccount_status'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('d9600000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'subaccount-admin-a@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9600000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'subaccount-ict-a@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9600000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'subaccount-admin-b@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9600000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'subaccount-admin-c@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9600000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'subaccount-platform@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9600000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'subaccount-parent-a@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9600000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'subaccount-parent-d@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('d9610000-0000-0000-0000-000000000001', 'subaccount-school-a', 'Subaccount School A', 'school', 'active'),
  ('d9610000-0000-0000-0000-000000000002', 'subaccount-school-b', 'Subaccount School B', 'school', 'active'),
  ('d9610000-0000-0000-0000-000000000003', 'subaccount-school-c', 'Subaccount School C', 'school', 'active'),
  ('d9610000-0000-0000-0000-000000000004', 'subaccount-school-d', 'Subaccount School D', 'school', 'active'),
  ('d9610000-0000-0000-0000-000000000005', 'subaccount-platform', 'Subaccount Platform', 'platform', 'active');

-- finance module active for A, C, D - deliberately NOT activated for B.
insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id in (
    'd9610000-0000-0000-0000-000000000001',
    'd9610000-0000-0000-0000-000000000003',
    'd9610000-0000-0000-0000-000000000004'
  )
  and m.slug = 'finance';

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('d9620000-0000-0000-0000-000000000001', 'd9600000-0000-0000-0000-000000000001', 'subaccount-admin-a@example.test', 'Subaccount Admin A', 'active'),
  ('d9620000-0000-0000-0000-000000000002', 'd9600000-0000-0000-0000-000000000002', 'subaccount-ict-a@example.test', 'Subaccount ICT A', 'active'),
  ('d9620000-0000-0000-0000-000000000003', 'd9600000-0000-0000-0000-000000000003', 'subaccount-admin-b@example.test', 'Subaccount Admin B', 'active'),
  ('d9620000-0000-0000-0000-000000000004', 'd9600000-0000-0000-0000-000000000004', 'subaccount-admin-c@example.test', 'Subaccount Admin C', 'active'),
  ('d9620000-0000-0000-0000-000000000005', 'd9600000-0000-0000-0000-000000000005', 'subaccount-platform@example.test', 'Subaccount Platform Admin', 'active'),
  ('d9620000-0000-0000-0000-000000000006', 'd9600000-0000-0000-0000-000000000006', 'subaccount-parent-a@example.test', 'Subaccount Parent A', 'active'),
  ('d9620000-0000-0000-0000-000000000007', 'd9600000-0000-0000-0000-000000000007', 'subaccount-parent-d@example.test', 'Subaccount Parent D', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'd9610000-0000-0000-0000-000000000001'::uuid, 'd9620000-0000-0000-0000-000000000001'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'd9610000-0000-0000-0000-000000000001'::uuid, 'd9620000-0000-0000-0000-000000000002'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'ict_administrator'
union all
select 'd9610000-0000-0000-0000-000000000002'::uuid, 'd9620000-0000-0000-0000-000000000003'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'd9610000-0000-0000-0000-000000000003'::uuid, 'd9620000-0000-0000-0000-000000000004'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
-- Platform platform actor - membership on the platform tenant only, no
-- membership row on any school tenant (matches how has_platform_role/every
-- other platform-actor test fixture in this codebase models it).
select 'd9610000-0000-0000-0000-000000000005'::uuid, 'd9620000-0000-0000-0000-000000000005'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'platform_super_admin'
union all
select 'd9610000-0000-0000-0000-000000000001'::uuid, 'd9620000-0000-0000-0000-000000000006'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'parent_guardian'
union all
select 'd9610000-0000-0000-0000-000000000004'::uuid, 'd9620000-0000-0000-0000-000000000007'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'parent_guardian'
union all
-- Reuses school-admin-a's existing profile for a second, independent
-- membership on tenant D (school_administrator) - only needed for the
-- account-number-format validation test below, kept minimal rather than
-- adding a whole new auth user/profile just for one assertion.
select 'd9610000-0000-0000-0000-000000000004'::uuid, 'd9620000-0000-0000-0000-000000000001'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Rejections
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9600000-0000-0000-0000-000000000003';
select throws_ok(
  $$ select * from public.initiate_payment_subaccount('d9610000-0000-0000-0000-000000000002', 'subaccount-school-b', gen_random_uuid(), 'School B Ltd', '044', 'Access Bank', '0123456789', 0) $$,
  'P0001',
  'FINANCE_MODULE_DISABLED',
  'module-inactive tenant rejects subaccount initiation'
);

set local "request.jwt.claim.sub" = 'd9600000-0000-0000-0000-000000000002';
select throws_ok(
  $$ select * from public.initiate_payment_subaccount('d9610000-0000-0000-0000-000000000001', 'subaccount-school-a', gen_random_uuid(), 'School A Ltd', '044', 'Access Bank', '0123456789', 0) $$,
  'P0001',
  'FINANCE_FORBIDDEN',
  'ict_administrator is rejected - finance.subaccount.manage is school_administrator only'
);

set local "request.jwt.claim.sub" = 'd9600000-0000-0000-0000-000000000005';
select throws_ok(
  $$ select * from public.initiate_payment_subaccount('d9610000-0000-0000-0000-000000000001', 'subaccount-school-a', gen_random_uuid(), 'School A Ltd', '044', 'Access Bank', '0123456789', 0) $$,
  'P0001',
  'FINANCE_FORBIDDEN',
  'an Platform platform actor with no school membership is rejected'
);

-- ---------------------------------------------------------------------------
-- Happy path - tenant A (school_administrator)
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9600000-0000-0000-0000-000000000001';

select status as a_fresh_status from public.initiate_payment_subaccount(
  'd9610000-0000-0000-0000-000000000001', 'subaccount-school-a', 'd9630000-0000-0000-0000-000000000001',
  'Subaccount School A Ltd', '044', 'Access Bank', '0123456789', 0
) \gset

select is(:'a_fresh_status'::text, 'pending', 'fresh submission returns pending status');

select is(
  (select verification_status from public.payment_subaccounts where tenant_id = 'd9610000-0000-0000-0000-000000000001'),
  'pending',
  'fresh submission creates a pending row'
);

select id as a_subaccount_id from public.payment_subaccounts where tenant_id = 'd9610000-0000-0000-0000-000000000001' \gset

select is(
  (select subaccount_id from public.initiate_payment_subaccount(
    'd9610000-0000-0000-0000-000000000001', 'subaccount-school-a', 'd9630000-0000-0000-0000-000000000001',
    'Subaccount School A Ltd', '044', 'Access Bank', '0123456789', 0
  )),
  :'a_subaccount_id'::uuid,
  'a replay with the identical idempotency key returns the same row, not a new one'
);

set local "request.jwt.claim.sub" = 'd9600000-0000-0000-0000-000000000002';
select throws_ok(
  format(
    $$ select public.finalize_payment_subaccount(%L::uuid, 'verified', 'SUB_A_CODE', 'Subaccount School A Ltd') $$,
    :'a_subaccount_id'
  ),
  'P0001',
  'FINANCE_FORBIDDEN',
  'finalize_payment_subaccount re-validates the caller still holds finance.subaccount.manage - ict_administrator is rejected'
);
set local "request.jwt.claim.sub" = 'd9600000-0000-0000-0000-000000000001';

select public.finalize_payment_subaccount(:'a_subaccount_id'::uuid, 'verified', 'SUB_A_CODE', 'Subaccount School A Ltd');

select is(
  (select verification_status from public.payment_subaccounts where id = :'a_subaccount_id'::uuid),
  'verified',
  'finalize(verified) updates the row to verified'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where entity_type = 'payment_subaccount'
      and entity_id = :'a_subaccount_id'::uuid
      and action = 'finance.payment_subaccount.verified'
  ),
  1,
  'finalize(verified) writes an audit event'
);

select throws_ok(
  $$ select * from public.initiate_payment_subaccount('d9610000-0000-0000-0000-000000000001', 'subaccount-school-a', gen_random_uuid(), 'Renamed School A Ltd', '044', 'Access Bank', '0123456789', 0) $$,
  'P0001',
  'PAYMENT_SUBACCOUNT_ALREADY_VERIFIED',
  'a school with an already-verified subaccount cannot re-onboard'
);

-- ---------------------------------------------------------------------------
-- Retry-after-failed - tenant C (school_administrator)
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9600000-0000-0000-0000-000000000004';

select subaccount_id as c_subaccount_id from public.initiate_payment_subaccount(
  'd9610000-0000-0000-0000-000000000003', 'subaccount-school-c', 'd9630000-0000-0000-0000-000000000002',
  'Subaccount School C Ltd', '058', 'Guaranty Trust Bank', '9876543210', 0
) \gset

select public.finalize_payment_subaccount(:'c_subaccount_id'::uuid, 'failed', null, null, 'Could not resolve account number');

select is(
  (select verification_status from public.payment_subaccounts where id = :'c_subaccount_id'::uuid),
  'failed',
  'finalize(failed) updates the row to failed'
);

select is(
  (select verification_error from public.payment_subaccounts where id = :'c_subaccount_id'::uuid),
  'Could not resolve account number',
  'finalize(failed) stores the verification error'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where entity_type = 'payment_subaccount'
      and entity_id = :'c_subaccount_id'::uuid
      and action = 'finance.payment_subaccount.verification_failed'
  ),
  1,
  'finalize(failed) writes an audit event'
);

select subaccount_id as c_retry_subaccount_id from public.initiate_payment_subaccount(
  'd9610000-0000-0000-0000-000000000003', 'subaccount-school-c', 'd9630000-0000-0000-0000-000000000003',
  'Subaccount School C Ltd', '058', 'Guaranty Trust Bank', '9876543210', 0
) \gset

select is(:'c_retry_subaccount_id'::uuid, :'c_subaccount_id'::uuid, 'retry after failed updates the same row rather than inserting a new one');

select ok(
  (select verification_status from public.payment_subaccounts where id = :'c_subaccount_id'::uuid) = 'pending'
  and (select verification_error from public.payment_subaccounts where id = :'c_subaccount_id'::uuid) is null,
  'retry after failed resets status to pending and clears the previous error'
);

-- ---------------------------------------------------------------------------
-- RLS cross-tenant isolation
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9600000-0000-0000-0000-000000000001';
select is(
  (select count(*)::integer from public.payment_subaccounts where tenant_id = 'd9610000-0000-0000-0000-000000000001'),
  1,
  'school_administrator can see their own tenant''s subaccount row'
);

set local "request.jwt.claim.sub" = 'd9600000-0000-0000-0000-000000000004';
select is(
  (select count(*)::integer from public.payment_subaccounts where tenant_id = 'd9610000-0000-0000-0000-000000000001'),
  0,
  'a different tenant''s staff cannot see tenant A''s subaccount row'
);

-- ---------------------------------------------------------------------------
-- Payer-facing narrow read (get_payment_subaccount_status)
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9600000-0000-0000-0000-000000000006';

select is(
  (select verification_status from public.get_payment_subaccount_status('d9610000-0000-0000-0000-000000000001', 'subaccount-school-a')),
  'verified',
  'a Parent/Student can read verification_status without finance.subaccount.manage'
);

select is(
  (select count(*)::integer from public.payment_subaccounts where tenant_id = 'd9610000-0000-0000-0000-000000000001'),
  0,
  'a Parent/Student cannot select bank account details directly from the base table'
);

set local "request.jwt.claim.sub" = 'd9600000-0000-0000-0000-000000000003';
select throws_ok(
  $$ select * from public.get_payment_subaccount_status('d9610000-0000-0000-0000-000000000002', 'subaccount-school-b') $$,
  'P0001',
  'FINANCE_MODULE_DISABLED',
  'get_payment_subaccount_status also rejects when the finance module is inactive'
);

set local "request.jwt.claim.sub" = 'd9600000-0000-0000-0000-000000000007';
select is(
  (select count(*)::integer from public.get_payment_subaccount_status('d9610000-0000-0000-0000-000000000004', 'subaccount-school-d')),
  0,
  'get_payment_subaccount_status returns zero rows when no subaccount has been created yet'
);

set local "request.jwt.claim.sub" = 'd9600000-0000-0000-0000-000000000005';
select throws_ok(
  $$ select * from public.get_payment_subaccount_status('d9610000-0000-0000-0000-000000000001', 'subaccount-school-a') $$,
  'P0001',
  'FINANCE_FORBIDDEN',
  'get_payment_subaccount_status rejects a caller with zero membership on the target tenant'
);

-- ---------------------------------------------------------------------------
-- Code review fixes: outcome-unknown retry guard, account-number format
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9600000-0000-0000-0000-000000000004';

-- Simulates the Edge Function call itself being unreachable (network
-- failure) rather than Paystack explicitly rejecting the request - the
-- caller genuinely does not know whether Paystack already created a
-- subaccount for this attempt.
select public.finalize_payment_subaccount(
  :'c_subaccount_id'::uuid, 'failed', null, null, 'Could not reach Paystack.', true
);

select ok(
  (select verification_status from public.payment_subaccounts where id = :'c_subaccount_id'::uuid) = 'failed'
  and (select verification_outcome_unknown from public.payment_subaccounts where id = :'c_subaccount_id'::uuid) = true,
  'finalize(failed, outcome_unknown=true) marks the row as an unconfirmed outcome'
);

select throws_ok(
  $$ select * from public.initiate_payment_subaccount('d9610000-0000-0000-0000-000000000003', 'subaccount-school-c', gen_random_uuid(), 'Subaccount School C Ltd', '058', 'Guaranty Trust Bank', '9876543210', 0) $$,
  'P0001',
  'PAYMENT_SUBACCOUNT_OUTCOME_UNKNOWN_MANUAL_REVIEW_REQUIRED',
  'a row left with an unconfirmed Paystack outcome refuses an automatic retry'
);

set local "request.jwt.claim.sub" = 'd9600000-0000-0000-0000-000000000001';
select throws_ok(
  $$ select * from public.initiate_payment_subaccount('d9610000-0000-0000-0000-000000000004', 'subaccount-school-d', gen_random_uuid(), 'Subaccount School D Ltd', '044', 'Access Bank', '12345', 0) $$,
  'P0001',
  'PAYMENT_SUBACCOUNT_INVALID_ACCOUNT_NUMBER',
  'the RPC re-validates the 10-digit NUBAN account number format server-side'
);

reset role;

select * from finish();
rollback;
