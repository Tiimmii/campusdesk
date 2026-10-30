-- S15-3 (Epic 11, Story 11.3): Pay a fee online.
-- S15-4 (Epic 11, Story 11.4): Partial payments and installments - extends
-- this same suite in place (same RPC, same fixtures) rather than a new file.
--
-- Story 11.4 was redesigned mid-implementation after a direct conversation
-- with the user: the payer never supplies an amount at all. A School
-- Administrator configures a per-fee-category percentage installment split
-- (or leaves it unconfigured, defaulting to pay-in-full); initiate_online_
-- payment now takes p_fee_category_id in place of the old p_amount, and
-- computes the next installment amount itself.

begin;

select plan(90);

-- ---------------------------------------------------------------------------
-- Structural
-- ---------------------------------------------------------------------------

select has_table('public', 'online_payment_transactions', 'online_payment_transactions table exists');
select has_column('public', 'payments', 'source', 'payments has source');
select has_column('public', 'payments', 'provider_reference', 'payments has provider_reference');
select has_column('public', 'payments', 'commission_amount', 'payments has commission_amount');

select ok(
  not has_table_privilege('authenticated', 'public.online_payment_transactions', 'INSERT')
  and not has_table_privilege('authenticated', 'public.online_payment_transactions', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.online_payment_transactions', 'DELETE'),
  'authenticated has no direct insert/update/delete on online_payment_transactions - RPC-only'
);

select has_function('public', 'initiate_online_payment', ARRAY['uuid','text','uuid','uuid','uuid','boolean'], 'initiate_online_payment RPC exists (p_pay_in_full, review fix 2026-09-03)');
select has_function('public', 'record_online_payment_authorization_url', ARRAY['uuid','text'], 'record_online_payment_authorization_url RPC exists');
select has_function('public', 'get_online_payment_transaction_status', ARRAY['uuid'], 'get_online_payment_transaction_status RPC exists');
select has_function('public', 'confirm_online_payment', ARRAY['text','text','jsonb'], 'confirm_online_payment RPC exists');
select has_function('public', 'mark_online_payment_failed', ARRAY['uuid','text'], 'mark_online_payment_failed RPC exists (live-feedback fix, 2026-09-03)');

select ok(
  not has_function_privilege('anon', 'public.initiate_online_payment(uuid,text,uuid,uuid,uuid,boolean)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.confirm_online_payment(text,text,jsonb)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.mark_online_payment_failed(uuid,text)', 'EXECUTE'),
  'anon cannot execute initiate_online_payment, confirm_online_payment, or mark_online_payment_failed'
);

select ok(
  not has_function_privilege('authenticated', 'public.confirm_online_payment(text,text,jsonb)', 'EXECUTE'),
  'authenticated (not just anon) cannot execute confirm_online_payment - service_role only'
);

select has_table('public', 'fee_category_payment_plans', 'fee_category_payment_plans table exists (Story 11.4)');
select has_column('public', 'payments', 'fee_category_id', 'payments has fee_category_id (Story 11.4)');
select has_column('public', 'online_payment_transactions', 'fee_category_id', 'online_payment_transactions has fee_category_id (Story 11.4)');
select has_function('public', 'set_fee_category_payment_plan', ARRAY['uuid','text','uuid','numeric[]'], 'set_fee_category_payment_plan RPC exists');
select has_function('public', 'get_own_student_fee_category_next_installments', ARRAY['uuid','text'], 'get_own_student_fee_category_next_installments RPC exists');
select has_function('public', 'get_own_linked_students_fee_category_next_installments', ARRAY['uuid','text'], 'get_own_linked_students_fee_category_next_installments RPC exists');

select ok(
  not has_function_privilege('anon', 'public.set_fee_category_payment_plan(uuid,text,uuid,numeric[])', 'EXECUTE'),
  'anon cannot execute set_fee_category_payment_plan'
);

-- ---------------------------------------------------------------------------
-- fee_category_next_installment_amount - direct spot checks (Story 11.4's
-- own single most important correctness property: the last step always
-- targets amount_due exactly, never the rounded percentage sum). Run here,
-- before any `set local role authenticated` below - this internal helper is
-- revoked from authenticated/anon/public entirely (never granted directly,
-- called only from other security definer functions), so it must run as
-- the pgTAP script's own default (superuser) role.
-- ---------------------------------------------------------------------------

select is(
  public.fee_category_next_installment_amount(10000, 0, ARRAY[60, 40]),
  6000::numeric,
  'a [60,40] split of 10000 with nothing paid yet returns the first installment (6000)'
);
select is(
  public.fee_category_next_installment_amount(10000, 6000, ARRAY[60, 40]),
  4000::numeric,
  'after paying the first installment, the next call returns exactly the remainder (4000), not a rounding-drifted figure'
);
select is(
  public.fee_category_next_installment_amount(10001, 0, ARRAY[30, 30, 40]),
  3000.30::numeric,
  'an uneven total (10001) with a [30,30,40] split: first installment is 30% of 10001, rounded'
);
select is(
  public.fee_category_next_installment_amount(10001, 3000.30, ARRAY[30, 30, 40]),
  3000.30::numeric,
  'an uneven total: second installment matches the first (both non-last steps use the rounded percentage)'
);
select is(
  public.fee_category_next_installment_amount(10001, 6000.60, ARRAY[30, 30, 40]),
  4000.40::numeric,
  'an uneven total: the LAST installment is forced to the exact remaining balance (10001 - 6000.60), never a rounding-drifted percentage figure - the three installments sum to exactly 10001'
);
select is(
  public.fee_category_next_installment_amount(5000, 0, '{}'::numeric[]),
  5000::numeric,
  'an empty percentages array falls back to the full remaining balance rather than erroring'
);
select is(
  public.fee_category_next_installment_amount(5000, 5000, ARRAY[100]),
  0::numeric,
  'a category already paid in full returns 0, not a negative or the full amount again'
);

-- ---------------------------------------------------------------------------
-- Fixtures
--
-- Tenant A: verified subaccount, commission configured (5% / 2% / cap 150) -
--   main happy-path/breakdown/confirm/idempotency/correction/dashboard tests.
-- Tenant B: finance active, no subaccount ever onboarded - unverified gate.
-- Tenant C: verified subaccount, no commission override - platform default
--   (0/0/0, Story 11.2's own seed) exercises the cap=0 interpretation. Also
--   gets a second fee category (Transport) - used only for the cross-
--   category ALREADY_INITIATED guard-scoping test (Story 11.4, Scope
--   Decision #7), never touched by any aggregate balance assertion, so it
--   cannot ripple into the existing tenant-C tests.
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('d9800000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'online-admin-a@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9800000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'online-platform@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9800000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'online-student-a1@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9800000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'online-student-a2@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9800000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'online-student-a3@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9800000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'online-guardian-g1@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9800000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'online-admin-b@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9800000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'online-student-b1@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9800000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'online-admin-c@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9800000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'online-student-c1@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'Online Payment School A', 'school', 'active'),
  ('d9810000-0000-0000-0000-000000000002', 'online-payment-school-b', 'Online Payment School B', 'school', 'active'),
  ('d9810000-0000-0000-0000-000000000003', 'online-payment-school-c', 'Online Payment School C', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id in (
    'd9810000-0000-0000-0000-000000000001',
    'd9810000-0000-0000-0000-000000000002',
    'd9810000-0000-0000-0000-000000000003'
  )
  and m.slug = 'finance';

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('d9820000-0000-0000-0000-000000000001', 'd9800000-0000-0000-0000-000000000001', 'online-admin-a@example.test', 'Online Admin A', 'active'),
  ('d9820000-0000-0000-0000-000000000002', 'd9800000-0000-0000-0000-000000000002', 'online-platform@example.test', 'Online Platform Admin', 'active'),
  ('d9820000-0000-0000-0000-000000000003', 'd9800000-0000-0000-0000-000000000003', 'online-student-a1@example.test', 'Online Student A1', 'active'),
  ('d9820000-0000-0000-0000-000000000004', 'd9800000-0000-0000-0000-000000000004', 'online-student-a2@example.test', 'Online Student A2', 'active'),
  ('d9820000-0000-0000-0000-000000000005', 'd9800000-0000-0000-0000-000000000005', 'online-student-a3@example.test', 'Online Student A3', 'active'),
  ('d9820000-0000-0000-0000-000000000006', 'd9800000-0000-0000-0000-000000000006', 'online-guardian-g1@example.test', 'Online Guardian G1', 'active'),
  ('d9820000-0000-0000-0000-000000000007', 'd9800000-0000-0000-0000-000000000007', 'online-admin-b@example.test', 'Online Admin B', 'active'),
  ('d9820000-0000-0000-0000-000000000008', 'd9800000-0000-0000-0000-000000000008', 'online-student-b1@example.test', 'Online Student B1', 'active'),
  ('d9820000-0000-0000-0000-000000000009', 'd9800000-0000-0000-0000-000000000009', 'online-admin-c@example.test', 'Online Admin C', 'active'),
  ('d9820000-0000-0000-0000-000000000010', 'd9800000-0000-0000-0000-000000000010', 'online-student-c1@example.test', 'Online Student C1', 'active');

insert into public.students (id, tenant_id, first_name, last_name, status)
values
  ('d9830000-0000-0000-0000-000000000001', 'd9810000-0000-0000-0000-000000000001', 'A1', 'Student', 'active'),
  ('d9830000-0000-0000-0000-000000000002', 'd9810000-0000-0000-0000-000000000001', 'A2', 'Student', 'active'),
  ('d9830000-0000-0000-0000-000000000003', 'd9810000-0000-0000-0000-000000000001', 'A3', 'Student', 'active'),
  ('d9830000-0000-0000-0000-000000000004', 'd9810000-0000-0000-0000-000000000002', 'B1', 'Student', 'active'),
  ('d9830000-0000-0000-0000-000000000005', 'd9810000-0000-0000-0000-000000000003', 'C1', 'Student', 'active'),
  ('d9830000-0000-0000-0000-000000000006', 'd9810000-0000-0000-0000-000000000001', 'A4', 'Student', 'active');

insert into public.fee_categories (id, tenant_id, name)
values
  ('d9840000-0000-0000-0000-000000000001', 'd9810000-0000-0000-0000-000000000001', 'Tuition'),
  ('d9840000-0000-0000-0000-000000000002', 'd9810000-0000-0000-0000-000000000002', 'Tuition'),
  ('d9840000-0000-0000-0000-000000000003', 'd9810000-0000-0000-0000-000000000003', 'Tuition'),
  ('d9840000-0000-0000-0000-000000000004', 'd9810000-0000-0000-0000-000000000003', 'Transport'),
  -- Tenant A's own second category, deliberately given no fee_structure at
  -- all - it exists only to prove the idempotency-key comparison catches a
  -- genuinely different fee_category_id; it must never contribute to any
  -- student's aggregate balance_due, so no test above this point can ripple.
  ('d9840000-0000-0000-0000-000000000005', 'd9810000-0000-0000-0000-000000000001', 'Transport');

-- Tenant-wide (null academic_level_id/department_id) so it applies to every
-- student in the tenant, matching finance_student_balances_base's own join.
insert into public.fee_structures (tenant_id, fee_category_id, name, amount, status)
values
  ('d9810000-0000-0000-0000-000000000001', 'd9840000-0000-0000-0000-000000000001', 'Term Fee', 10000, 'active'),
  ('d9810000-0000-0000-0000-000000000002', 'd9840000-0000-0000-0000-000000000002', 'Term Fee', 5000, 'active'),
  ('d9810000-0000-0000-0000-000000000003', 'd9840000-0000-0000-0000-000000000003', 'Term Fee', 5000, 'active'),
  ('d9810000-0000-0000-0000-000000000003', 'd9840000-0000-0000-0000-000000000004', 'Transport Fee', 3000, 'active');

-- Self-sufficient workaround for a documented, deliberately-deferred
-- infrastructure gap (deferred-work.md, "Real, pre-existing infrastructure
-- gap, not specific to any one story" / s15-1's own "Discovered during"
-- entry): 000054_finance_manual_payments.sql's finance.payments.read/
-- record/correct permissions - and their school_administrator/accountant
-- role mappings - are migration-time inserts joined against
-- public.permissions/role_templates by slug, both of which are only ever
-- created by supabase/seeds/001_platform_catalog.sql, which runs AFTER
-- every migration during db reset. On a from-scratch reset these three
-- permissions (and their mappings) never actually get created - confirmed
-- directly against this local database. This test needs
-- get_payment_receipt_detail (finance.payments.read) to work for its LEFT
-- JOIN fix assertion, so - matching the established precedent
-- (000137/000138's self-sufficient inserts, and s14-4's identical
-- pgTAP-fixture-only workaround for this exact gap) - insert the missing
-- catalog rows here, scoped to this test's own transaction, rather than
-- patching the seed file or 000054 itself (explicitly out of scope per
-- deferred-work.md - "not by touching 000054"). Also covers finance.fees.
-- manage/read for the same reason - Story 11.4's set_fee_category_payment_
-- plan needs it.
insert into public.permissions (code, module_id, area, action, description, sensitivity)
select v.code, m.id, v.area, v.action, v.description, 'sensitive'
from (values
  ('finance.payments.read', 'payments', 'read', 'Read tenant payment records.'),
  ('finance.payments.record', 'payments', 'record', 'Record manual payments against a tenant student.'),
  ('finance.payments.correct', 'payments', 'correct', 'Record an additive correction against an existing payment.'),
  ('finance.balances.read', 'balances', 'read', 'Read tenant student fee balances.'),
  ('finance.fees.manage', 'fees', 'manage', 'Create, update, archive, and delete tenant fee categories, payment categories, and fee structures.'),
  ('finance.fees.read', 'fees', 'read', 'Read tenant fee categories, payment categories, and fee structures.')
) as v(code, area, action, description)
join public.modules m on m.slug = 'finance'
on conflict (code) do nothing;

insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select rt.id, p.id, true, true
from (values
  ('school_administrator', 'finance.payments.read'), ('school_administrator', 'finance.payments.record'),
  ('school_administrator', 'finance.payments.correct'), ('school_administrator', 'finance.balances.read'),
  ('school_administrator', 'finance.fees.manage'), ('school_administrator', 'finance.fees.read')
) as v(role_slug, permission_code)
join public.role_templates rt on rt.slug = v.role_slug
join public.permissions p on p.code = v.permission_code
on conflict (role_template_id, permission_id) do update set granted = excluded.granted, locked = excluded.locked;

insert into public.guardians (id, tenant_id, first_name, last_name)
values ('d9850000-0000-0000-0000-000000000001', 'd9810000-0000-0000-0000-000000000001', 'G1', 'Guardian');

-- G1 is linked to A2 and A4 (for the idempotency-key-reuse-with-a-different-
-- but-still-authorized student test, which needs BOTH students to pass the
-- auth chain so the idempotency check is what actually fires) - not A1 or
-- A3, which stays unlinked on purpose (the "guardian cannot pay for an
-- unlinked student" rejection test).
insert into public.student_guardians (tenant_id, student_id, guardian_id, relationship_label)
values
  ('d9810000-0000-0000-0000-000000000001', 'd9830000-0000-0000-0000-000000000002', 'd9850000-0000-0000-0000-000000000001', 'Parent'),
  ('d9810000-0000-0000-0000-000000000001', 'd9830000-0000-0000-0000-000000000006', 'd9850000-0000-0000-0000-000000000001', 'Parent');

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select 'd9860000-0000-0000-0000-000000000001'::uuid, 'd9810000-0000-0000-0000-000000000001'::uuid, 'd9820000-0000-0000-0000-000000000001'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'd9860000-0000-0000-0000-000000000002'::uuid, t.id, 'd9820000-0000-0000-0000-000000000002'::uuid, rt.id, 'active'
from public.tenants t, public.role_templates rt
where t.tenant_type = 'platform' and rt.slug = 'platform_super_admin'
union all
select 'd9860000-0000-0000-0000-000000000003'::uuid, 'd9810000-0000-0000-0000-000000000001'::uuid, 'd9820000-0000-0000-0000-000000000003'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'student'
union all
select 'd9860000-0000-0000-0000-000000000004'::uuid, 'd9810000-0000-0000-0000-000000000001'::uuid, 'd9820000-0000-0000-0000-000000000004'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'student'
union all
select 'd9860000-0000-0000-0000-000000000005'::uuid, 'd9810000-0000-0000-0000-000000000001'::uuid, 'd9820000-0000-0000-0000-000000000005'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'student'
union all
select 'd9860000-0000-0000-0000-000000000006'::uuid, 'd9810000-0000-0000-0000-000000000001'::uuid, 'd9820000-0000-0000-0000-000000000006'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'parent_guardian'
union all
select 'd9860000-0000-0000-0000-000000000007'::uuid, 'd9810000-0000-0000-0000-000000000002'::uuid, 'd9820000-0000-0000-0000-000000000007'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'd9860000-0000-0000-0000-000000000008'::uuid, 'd9810000-0000-0000-0000-000000000002'::uuid, 'd9820000-0000-0000-0000-000000000008'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'student'
union all
select 'd9860000-0000-0000-0000-000000000009'::uuid, 'd9810000-0000-0000-0000-000000000003'::uuid, 'd9820000-0000-0000-0000-000000000009'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'd9860000-0000-0000-0000-000000000010'::uuid, 'd9810000-0000-0000-0000-000000000003'::uuid, 'd9820000-0000-0000-0000-000000000010'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'student';

insert into public.student_accounts (tenant_id, student_id, user_profile_id, membership_id)
values
  ('d9810000-0000-0000-0000-000000000001', 'd9830000-0000-0000-0000-000000000001', 'd9820000-0000-0000-0000-000000000003', 'd9860000-0000-0000-0000-000000000003'),
  ('d9810000-0000-0000-0000-000000000001', 'd9830000-0000-0000-0000-000000000002', 'd9820000-0000-0000-0000-000000000004', 'd9860000-0000-0000-0000-000000000004'),
  ('d9810000-0000-0000-0000-000000000001', 'd9830000-0000-0000-0000-000000000003', 'd9820000-0000-0000-0000-000000000005', 'd9860000-0000-0000-0000-000000000005'),
  ('d9810000-0000-0000-0000-000000000002', 'd9830000-0000-0000-0000-000000000004', 'd9820000-0000-0000-0000-000000000008', 'd9860000-0000-0000-0000-000000000008'),
  ('d9810000-0000-0000-0000-000000000003', 'd9830000-0000-0000-0000-000000000005', 'd9820000-0000-0000-0000-000000000010', 'd9860000-0000-0000-0000-000000000010');

insert into public.guardian_accounts (tenant_id, guardian_id, user_profile_id, membership_id)
values ('d9810000-0000-0000-0000-000000000001', 'd9850000-0000-0000-0000-000000000001', 'd9820000-0000-0000-0000-000000000006', 'd9860000-0000-0000-0000-000000000006');

-- Onboard + verify tenant A's and tenant C's subaccounts (tenant B is left
-- with none at all - the unverified-gate test). Tenant A also gets a real
-- commission override; tenant C deliberately does not, so it falls through
-- to the platform default (0/0/0, Story 11.2's own seed).
set local role authenticated;
set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000001';
select subaccount_id as a_subaccount_id from public.initiate_payment_subaccount(
  'd9810000-0000-0000-0000-000000000001', 'online-payment-school-a', gen_random_uuid(),
  'Online School A Ltd', '044', 'Access Bank', '0123456789', 0
) \gset
select public.finalize_payment_subaccount(:'a_subaccount_id'::uuid, 'verified', 'ONLINE_SUB_A_CODE', 'Online School A Ltd');

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000009';
select subaccount_id as c_subaccount_id from public.initiate_payment_subaccount(
  'd9810000-0000-0000-0000-000000000003', 'online-payment-school-c', gen_random_uuid(),
  'Online School C Ltd', '044', 'Access Bank', '0123456789', 0
) \gset
select public.finalize_payment_subaccount(:'c_subaccount_id'::uuid, 'verified', 'ONLINE_SUB_C_CODE', 'Online School C Ltd');

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000002';
select public.set_payment_commission_settings(
  'd9810000-0000-0000-0000-000000000001', gen_random_uuid(), 5, 2, 150
);

-- ---------------------------------------------------------------------------
-- initiate_online_payment - rejections
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000003';
select throws_ok(
  $$ select * from public.initiate_online_payment('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9830000-0000-0000-0000-000000000002', 'd9840000-0000-0000-0000-000000000001', gen_random_uuid()) $$,
  'P0001',
  'ONLINE_PAYMENT_FORBIDDEN',
  'a student cannot initiate a payment for a different student'
);

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000006';
select throws_ok(
  $$ select * from public.initiate_online_payment('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9830000-0000-0000-0000-000000000003', 'd9840000-0000-0000-0000-000000000001', gen_random_uuid()) $$,
  'P0001',
  'ONLINE_PAYMENT_FORBIDDEN',
  'a guardian cannot initiate a payment for a student they are not linked to'
);

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000008';
select throws_ok(
  $$ select * from public.initiate_online_payment('d9810000-0000-0000-0000-000000000002', 'online-payment-school-b', 'd9830000-0000-0000-0000-000000000004', 'd9840000-0000-0000-0000-000000000002', gen_random_uuid()) $$,
  'P0001',
  'ONLINE_PAYMENT_SUBACCOUNT_NOT_VERIFIED',
  'initiation is rejected when the tenant has no verified subaccount at all'
);

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000003';
select throws_ok(
  $$ select * from public.initiate_online_payment('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9830000-0000-0000-0000-000000000001', 'd9840000-0000-0000-0000-000000000003', gen_random_uuid()) $$,
  'P0001',
  'ONLINE_PAYMENT_FEE_CATEGORY_NOT_FOUND',
  'a fee category belonging to a different tenant is rejected'
);

-- ---------------------------------------------------------------------------
-- initiate_online_payment - happy path + breakdown math (tenant A, student A1)
-- No plan is configured for Tuition yet, so this exercises the default
-- pay-in-full behavior (array[100]).
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000003';
select
  transaction_id as a1_transaction_id,
  paystack_reference as a1_reference,
  base_amount as a1_base_amount,
  commission_amount as a1_commission_amount,
  service_fee_amount as a1_service_fee_amount,
  total_amount as a1_total_amount,
  subaccount_code as a1_subaccount_code
from public.initiate_online_payment(
  'd9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9830000-0000-0000-0000-000000000001', 'd9840000-0000-0000-0000-000000000001', 'd9870000-0000-0000-0000-000000000001'
) \gset

select is(:'a1_base_amount'::numeric, 10000::numeric, 'base_amount defaults to the full balance when no installment plan is configured for the category - Story 11.4');
select is(:'a1_commission_amount'::numeric, 500::numeric, 'commission_amount = 10000 * 5% = 500');
select is(:'a1_service_fee_amount'::numeric, 150::numeric, 'service_fee_amount is capped at 150 (raw 10000 * 2% = 200 would exceed the cap)');
select is(:'a1_total_amount'::numeric, 10150::numeric, 'total_amount = base_amount + capped service_fee_amount');
select is(:'a1_subaccount_code'::text, 'ONLINE_SUB_A_CODE', 'subaccount_code is returned for the Edge Function to pass to Paystack');

select is(
  (select transaction_id from public.initiate_online_payment(
    'd9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9830000-0000-0000-0000-000000000001', 'd9840000-0000-0000-0000-000000000001', 'd9870000-0000-0000-0000-000000000001'
  )),
  :'a1_transaction_id'::uuid,
  'an identical-key AND identical-fee-category replay for the same student returns the same transaction, not a new one'
);

-- ---------------------------------------------------------------------------
-- Linked guardian can initiate for their linked student (tenant A, A2) -
-- and reusing that same idempotency key for a DIFFERENT student they are
-- ALSO authorized for (A4) is rejected on the idempotency check itself, not
-- masked by an auth rejection (both students are guardian-linked to G1).
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000006';
select base_amount as a2_base_amount from public.initiate_online_payment(
  'd9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9830000-0000-0000-0000-000000000002', 'd9840000-0000-0000-0000-000000000001', 'd9870000-0000-0000-0000-000000000002'
) \gset
select is(:'a2_base_amount'::numeric, 10000::numeric, 'a linked guardian can initiate for their linked student and gets the correct default (pay-in-full) amount');

select throws_ok(
  format(
    $$ select * from public.initiate_online_payment('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9830000-0000-0000-0000-000000000006', 'd9840000-0000-0000-0000-000000000001', %L::uuid) $$,
    'd9870000-0000-0000-0000-000000000002'
  ),
  'P0001',
  'ONLINE_PAYMENT_IDEMPOTENCY_KEY_REUSED',
  'the same idempotency key AND same fee category reused for a different student (both authorized) is rejected on the idempotency check, not masked by an auth failure'
);

-- ---------------------------------------------------------------------------
-- Unconfigured tenant falls through to the platform default (0/0/0) -
-- commission_amount/service_fee_amount both correctly compute to 0.
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000010';
select
  transaction_id as c1_transaction_id,
  commission_amount as c1_commission_amount,
  service_fee_amount as c1_service_fee_amount,
  total_amount as c1_total_amount
from public.initiate_online_payment(
  'd9810000-0000-0000-0000-000000000003', 'online-payment-school-c', 'd9830000-0000-0000-0000-000000000005', 'd9840000-0000-0000-0000-000000000003', gen_random_uuid()
) \gset

select is(:'c1_commission_amount'::numeric, 0::numeric, 'an unconfigured tenant''s commission falls back to the platform default (0)');
select is(:'c1_service_fee_amount'::numeric, 0::numeric, 'a service_fee_cap_amount of 0 (platform default) correctly yields a 0 service fee via plain least(), no special-casing');
select is(:'c1_total_amount'::numeric, 5000::numeric, 'total_amount equals base_amount alone when commission/service fee are both 0');

-- ---------------------------------------------------------------------------
-- ALREADY_INITIATED guard is scoped per (student, fee_category) - Story
-- 11.4, Scope Decision #7. C1's Tuition transaction above was never
-- confirmed, so it's still sitting at 'initiated'. A second Tuition
-- initiation is rejected; a Transport initiation for the SAME student
-- succeeds, since categories are now paid independently.
-- ---------------------------------------------------------------------------

select throws_ok(
  $$ select * from public.initiate_online_payment('d9810000-0000-0000-0000-000000000003', 'online-payment-school-c', 'd9830000-0000-0000-0000-000000000005', 'd9840000-0000-0000-0000-000000000003', gen_random_uuid()) $$,
  'P0001',
  'ONLINE_PAYMENT_ALREADY_INITIATED',
  'a second initiation for the SAME fee category is rejected while an earlier one is still initiated'
);

select is(
  (select status from public.initiate_online_payment(
    'd9810000-0000-0000-0000-000000000003', 'online-payment-school-c', 'd9830000-0000-0000-0000-000000000005', 'd9840000-0000-0000-0000-000000000004', gen_random_uuid()
  )),
  'initiated',
  'a DIFFERENT fee category (Transport) for the same student initiates successfully even while Tuition is still initiated - categories are paid independently'
);

-- ---------------------------------------------------------------------------
-- mark_online_payment_failed - live-feedback fix (2026-09-03): C1's Tuition
-- transaction above is still stuck 'initiated' (never confirmed). This
-- proves the Server Action's new failure-path call unblocks a retry instead
-- of leaving that row stuck behind ONLINE_PAYMENT_ALREADY_INITIATED forever.
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000003';
select throws_ok(
  format(
    $$ select public.mark_online_payment_failed(%L::uuid, 'wrong caller') $$,
    :'c1_transaction_id'
  ),
  'P0001',
  'ONLINE_PAYMENT_FORBIDDEN',
  'a caller who does not own the transaction cannot mark it failed'
);

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000010';
select public.mark_online_payment_failed(:'c1_transaction_id'::uuid, 'paystack_rejected_test_subaccount');

select is(
  (select status from public.get_online_payment_transaction_status(:'c1_transaction_id'::uuid)),
  'failed',
  'mark_online_payment_failed transitions the owning caller''s initiated transaction to failed'
);

select lives_ok(
  format(
    $$ select public.mark_online_payment_failed(%L::uuid, 'called again') $$,
    :'c1_transaction_id'
  ),
  'calling mark_online_payment_failed again on an already-resolved row is a harmless idempotent no-op, not an error'
);

select is(
  (select status from public.get_online_payment_transaction_status(:'c1_transaction_id'::uuid)),
  'failed',
  'the idempotent no-op call does not change the already-failed status'
);

select is(
  (select status from public.initiate_online_payment(
    'd9810000-0000-0000-0000-000000000003', 'online-payment-school-c', 'd9830000-0000-0000-0000-000000000005', 'd9840000-0000-0000-0000-000000000003', gen_random_uuid()
  )),
  'initiated',
  'once the stuck transaction is marked failed, a fresh initiation for the SAME (student, fee category) is no longer blocked by ONLINE_PAYMENT_ALREADY_INITIATED'
);

-- ---------------------------------------------------------------------------
-- confirm_online_payment - success path (AC1, AC2, AC4)
-- ---------------------------------------------------------------------------

reset role;

select payment_id as a1_payment_id, already_processed as a1_first_already_processed
from public.confirm_online_payment(:'a1_reference', 'success', '{"raw":"payload"}'::jsonb) \gset

select is(:'a1_first_already_processed'::boolean, false, 'a fresh success confirmation is not already_processed');

select is(
  (select count(*)::integer from public.payments where id = :'a1_payment_id'::uuid),
  1,
  'confirm_online_payment creates exactly one payments row'
);

select ok(
  (
    select amount = 10000 and source = 'online' and provider = 'paystack'
      and provider_reference = :'a1_reference' and commission_amount = 500 and service_fee_amount = 150
      and payment_category_id is null and fee_category_id = 'd9840000-0000-0000-0000-000000000001'::uuid
    from public.payments where id = :'a1_payment_id'::uuid
  ),
  'the created payments row carries the right amount/source/provider/commission/service_fee/fee_category_id - amount is base_amount only, never total_amount'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000003';
select is(
  (select balance_due from public.get_own_student_fee_summary('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a')),
  0::numeric,
  'the student''s own balance reflects the confirmed online payment (AC2)'
);

reset role;
select ok(
  (
    select count(*)::integer from public.audit_events
    where entity_type = 'payment' and entity_id = :'a1_payment_id'::uuid and action = 'finance.payment.recorded' and source = 'paystack_webhook'
  ) = 1,
  'confirm_online_payment writes an audit event with source = paystack_webhook'
);

-- ---------------------------------------------------------------------------
-- confirm_online_payment - duplicate/retried webhook is a pure no-op (AC3)
-- ---------------------------------------------------------------------------

select payment_id as a1_dup_payment_id, already_processed as a1_dup_already_processed
from public.confirm_online_payment(:'a1_reference', 'success', null) \gset

select is(:'a1_dup_already_processed'::boolean, true, 'a repeated confirmation for the same reference reports already_processed = true');
select is(:'a1_dup_payment_id'::uuid, :'a1_payment_id'::uuid, 'a repeated confirmation returns the same payment id, not a new one');
select is(
  (select count(*)::integer from public.payments where provider_reference = :'a1_reference'),
  1,
  'a repeated confirmation never creates a second payments row - AC3''s core guarantee'
);

-- ---------------------------------------------------------------------------
-- confirm_online_payment - ambiguous/failed status never marks paid (AC3)
-- ---------------------------------------------------------------------------

select ok(
  (
    select payment_id is null and already_processed = false
    from public.confirm_online_payment(
      (select paystack_reference from public.online_payment_transactions where student_id = 'd9830000-0000-0000-0000-000000000002'),
      'abandoned',
      null
    )
  ),
  'a non-success status returns a null payment_id and already_processed = false'
);
select is(
  (select status from public.online_payment_transactions where student_id = 'd9830000-0000-0000-0000-000000000002'),
  'failed',
  'a non-success status marks the transaction failed, never confirmed'
);
select is(
  (select count(*)::integer from public.payments where student_id = 'd9830000-0000-0000-0000-000000000002'),
  0,
  'an ambiguous/failed outcome creates no payments row and never touches the balance'
);

select throws_ok(
  $$ select * from public.confirm_online_payment('does-not-exist-reference', 'success', null) $$,
  'P0001',
  'ONLINE_PAYMENT_TRANSACTION_NOT_FOUND',
  'a nonexistent paystack_reference is rejected'
);

-- ---------------------------------------------------------------------------
-- No balance due once fully paid
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000003';
select throws_ok(
  $$ select * from public.initiate_online_payment('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9830000-0000-0000-0000-000000000001', 'd9840000-0000-0000-0000-000000000001', gen_random_uuid()) $$,
  'P0001',
  'ONLINE_PAYMENT_NO_BALANCE_DUE',
  'initiation is rejected once the student''s balance for that category is already fully paid'
);

-- ---------------------------------------------------------------------------
-- get_payment_receipt_detail - LEFT join fix (an online payment must still
-- have a working receipt, unlike the pre-fix INNER join)
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000001';
select is(
  (select payment_category_name from public.get_payment_receipt_detail('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a', :'a1_payment_id'::uuid)),
  'Online Payments',
  'an online payment''s receipt reads a synthetic category name instead of vanishing behind the old inner join'
);

-- ---------------------------------------------------------------------------
-- get_finance_dashboard_summary - categorySummary includes the synthetic
-- online-payments row once the subaccount is verified
-- ---------------------------------------------------------------------------

select ok(
  (
    select (elem->>'totalAmount')::numeric = 10000 and (elem->>'paymentCount')::integer = 1
    from jsonb_array_elements((public.get_finance_dashboard_summary('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a')->'categorySummary')) elem
    where elem->>'paymentCategoryName' = 'Online Payments'
  ),
  'the dashboard''s categorySummary includes a synthetic Online Payments row totalling the confirmed online payment - the old query would have silently excluded it'
);

-- Code review fix: an unverified tenant must show NO synthetic row at all,
-- not a 0/0 one - the original WHERE-based gate always produced exactly
-- one row regardless of verification status (a bare aggregate with no
-- GROUP BY always collapses to one row); only a HAVING-based gate can
-- correctly produce zero rows here. Tenant B has no subaccount at all.
set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000007';
select ok(
  not exists (
    select 1
    from jsonb_array_elements((public.get_finance_dashboard_summary('d9810000-0000-0000-0000-000000000002', 'online-payment-school-b')->'categorySummary')) elem
    where elem->>'paymentCategoryName' = 'Online Payments'
  ),
  'an unverified tenant shows no synthetic Online Payments row at all - not even a 0/0 one'
);
set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- correct_payment forward-fix: correcting an online payment must succeed
-- and carry source/provider forward honestly
-- ---------------------------------------------------------------------------

select id as a1_correction_id from public.correct_payment(
  'd9810000-0000-0000-0000-000000000001', 'online-payment-school-a', gen_random_uuid(), :'a1_payment_id'::uuid, -1000, 'Overcharge correction'
) \gset

select is(
  (select source from public.payments where id = :'a1_correction_id'::uuid),
  'online',
  'a correction against an online-sourced payment reads source = online, not the manual default'
);
select is(
  (select provider from public.payments where id = :'a1_correction_id'::uuid),
  'paystack',
  'the correction also carries provider forward'
);

-- Live-feedback fix (2026-09-03): the correction row must carry
-- fee_category_id through from the original, or the payer-facing "next
-- installment" preview (and initiate_online_payment itself) silently can't
-- see it, undercounting how much the payer has actually paid and hiding
-- the "Pay online" button entirely for a category that genuinely still
-- owes a balance.
select is(
  (select fee_category_id from public.payments where id = :'a1_correction_id'::uuid),
  'd9840000-0000-0000-0000-000000000001'::uuid,
  'a correction against an online payment carries fee_category_id forward from the original, not null'
);

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000003';
select ok(
  (
    select balance_due = 1000 and next_installment_amount = 1000
    from public.get_own_student_fee_category_next_installments('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a')
    where fee_category_id = 'd9840000-0000-0000-0000-000000000001'::uuid
  ),
  'after a -1000 correction against a fully-paid online payment, the payer-facing preview correctly shows a 1000 balance still due (and thus a "Pay online" button) instead of silently still reading as fully paid'
);

-- ---------------------------------------------------------------------------
-- S15-4: set_fee_category_payment_plan - School Administrator write path
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000001';

select isnt(
  (select plan_id from public.set_fee_category_payment_plan(
    'd9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9840000-0000-0000-0000-000000000001', ARRAY[40, 60]
  )),
  null::uuid,
  'a School Administrator can configure an installment plan for a fee category they manage'
);

select throws_ok(
  $$ select * from public.set_fee_category_payment_plan('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9840000-0000-0000-0000-000000000001', ARRAY[50, 40]) $$,
  'P0001',
  'FEE_CATEGORY_PAYMENT_PLAN_MUST_SUM_TO_100',
  'a percentage split that does not sum to 100 is rejected'
);

select throws_ok(
  $$ select * from public.set_fee_category_payment_plan('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9840000-0000-0000-0000-000000000002', ARRAY[50, 50]) $$,
  'P0001',
  'FEE_CATEGORY_PAYMENT_PLAN_CATEGORY_NOT_FOUND',
  'a fee category belonging to a different tenant is rejected'
);

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000003';
select throws_ok(
  $$ select * from public.set_fee_category_payment_plan('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9840000-0000-0000-0000-000000000001', ARRAY[40, 60]) $$,
  'P0001',
  'FINANCE_FORBIDDEN',
  'a student (no finance.fees.manage) cannot configure an installment plan'
);

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000001';
select is(
  (select count(*)::integer from public.fee_category_payment_plans where fee_category_id = 'd9840000-0000-0000-0000-000000000001'::uuid),
  1,
  'setting a plan for the same category twice upserts rather than creating a duplicate row'
);

-- ---------------------------------------------------------------------------
-- S15-4: partial payments and installments (AC1, AC2, AC3) - A2's Tuition
-- balance is still the full, untouched 10000 (its only prior transaction
-- above was explicitly driven to 'failed', so it holds no blocking
-- 'initiated' row and was never actually paid down). The [40,60] plan set
-- immediately above now governs every future Tuition installment call.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000004';

select
  transaction_id as a2p1_transaction_id,
  paystack_reference as a2p1_reference,
  base_amount as a2p1_base_amount,
  commission_amount as a2p1_commission_amount,
  service_fee_amount as a2p1_service_fee_amount,
  total_amount as a2p1_total_amount
from public.initiate_online_payment(
  'd9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9830000-0000-0000-0000-000000000002', 'd9840000-0000-0000-0000-000000000001', gen_random_uuid()
) \gset

select is(:'a2p1_base_amount'::numeric, 4000::numeric, 'the payer never supplies an amount - the first installment is auto-computed from the configured [40,60] plan (40% of 10000 = 4000) (AC1)');
select is(:'a2p1_commission_amount'::numeric, 200::numeric, 'commission on the first installment is computed off the installment amount (4000 * 5% = 200), not the full 10000 balance');
select is(:'a2p1_service_fee_amount'::numeric, 80::numeric, 'service fee on the first installment too (4000 * 2% = 80, well under the 150 cap)');
select is(:'a2p1_total_amount'::numeric, 4080::numeric, 'total_amount = the installment''s base_amount + its own service fee, not a full-balance figure');

reset role;
select payment_id as a2p1_payment_id
from public.confirm_online_payment(:'a2p1_reference', 'success', null) \gset

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000004';
select is(
  (select balance_due from public.get_own_student_fee_summary('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a')),
  6000::numeric,
  'the balance reduces by exactly the first installment paid (10000 - 4000 = 6000) (AC1)'
);
select is(
  (select balance_status from public.get_own_student_fee_summary('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a')),
  'partial',
  'balance_status correctly reflects a partial/installment state rather than only paid/unpaid (AC1)'
);

select ok(
  (
    select balance_due = 6000 and next_installment_amount = 6000
    from public.get_own_student_fee_category_next_installments('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a')
    where fee_category_id = 'd9840000-0000-0000-0000-000000000001'::uuid
  ),
  'the payer-facing preview shows the SAME next-installment figure (6000, the forced-exact last step) the payment RPC will actually charge - never a stale 60%-of-original figure'
);

-- Second, final installment - the balance must reach fully-paid state
-- identically to how a single full payment would, with no amount entry
-- needed at any point.
select
  transaction_id as a2p2_transaction_id,
  paystack_reference as a2p2_reference,
  base_amount as a2p2_base_amount
from public.initiate_online_payment(
  'd9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9830000-0000-0000-0000-000000000002', 'd9840000-0000-0000-0000-000000000001', gen_random_uuid()
) \gset

select is(:'a2p2_base_amount'::numeric, 6000::numeric, 'the second, final installment is auto-computed as exactly the remaining balance (6000), the forced-exact last-step rule guaranteeing no rounding-stranded balance');

reset role;
select public.confirm_online_payment(:'a2p2_reference', 'success', null);

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000004';
select is(
  (select balance_due from public.get_own_student_fee_summary('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a')),
  0::numeric,
  'multiple partial payments accumulate correctly - balance reaches 0 after the second covers the exact remainder (AC2)'
);
select is(
  (select balance_status from public.get_own_student_fee_summary('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a')),
  'paid',
  'a balance fully paid off across multiple partial payments shows as fully paid, consistent with a single full payment (AC3)'
);
select is(
  (
    select count(*)::integer
    from public.get_own_student_fee_category_next_installments('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a')
    where fee_category_id = 'd9840000-0000-0000-0000-000000000001'::uuid
  ),
  0,
  'a fully-paid category is omitted from the preview entirely - nothing left to show a Pay button for'
);

-- Scope Decision #1: verify (not assume) that this required zero changes to
-- the staff-facing balance read either.
set local role authenticated;
set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000001';
select ok(
  (
    select amount_paid = 10000 and balance_status = 'paid'
    from public.list_student_fee_balances('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a')
    where student_id = 'd9830000-0000-0000-0000-000000000002'
  ),
  'the staff-facing list_student_fee_balances also correctly reflects the cumulative partial payments with zero code changes to it'
);

-- ---------------------------------------------------------------------------
-- S15-4: idempotency replay now compares fee_category_id, not an amount -
-- A4 has its Tuition balance untouched (its only prior use was a rejected-
-- before-insert idempotency-mismatch attempt, no row was ever created).
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000006';
select public.initiate_online_payment(
  'd9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9830000-0000-0000-0000-000000000006', 'd9840000-0000-0000-0000-000000000001', 'd9870000-0000-0000-0000-000000000003'
);
select throws_ok(
  $$ select * from public.initiate_online_payment('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9830000-0000-0000-0000-000000000006', 'd9840000-0000-0000-0000-000000000005', 'd9870000-0000-0000-0000-000000000003') $$,
  'P0001',
  'ONLINE_PAYMENT_IDEMPOTENCY_KEY_REUSED',
  'the same idempotency key and same student, but a DIFFERENT fee category, is rejected rather than silently replayed against the old category'
);

reset role;

-- ---------------------------------------------------------------------------
-- 000148 code review fixes
-- ---------------------------------------------------------------------------

-- set_fee_category_payment_plan: a NULL element must be rejected explicitly,
-- not silently accepted because NULL <= 0 is unknown and sum() ignores it.
set local role authenticated;
set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000001';
select throws_ok(
  $$ select * from public.set_fee_category_payment_plan('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9840000-0000-0000-0000-000000000001', ARRAY[50, 50, NULL]) $$,
  'P0001',
  'FEE_CATEGORY_PAYMENT_PLAN_INVALID_PERCENTAGE',
  'a NULL element is rejected outright, not silently treated as a 0-weighted step'
);

-- delete_fee_category: a category blocked by an online payment (no
-- fee_structures at all) must report HAS_PAYMENTS, not the fee_structures
-- message the generic FK-violation handler previously always produced.
-- authenticated has no direct insert on payments (RPC-only) - this fixture
-- row is inserted as the script's own default role, like every other
-- direct-insert fixture in this file.
reset role;
insert into public.payments (
  tenant_id, student_id, payment_category_id, fee_category_id, amount, payment_date,
  idempotency_key, receipt_number, source, provider, provider_reference
) values (
  'd9810000-0000-0000-0000-000000000001', 'd9830000-0000-0000-0000-000000000001', null,
  'd9840000-0000-0000-0000-000000000005', 1000, current_date,
  gen_random_uuid(), 999999, 'online', 'paystack', 'ams_review_fix_test_reference'
);
set local role authenticated;
set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000001';
select throws_ok(
  format(
    $$ select * from public.delete_fee_category('d9810000-0000-0000-0000-000000000001', 'online-payment-school-a', %L::uuid, (select updated_at from public.fee_categories where id = %L::uuid)) $$,
    'd9840000-0000-0000-0000-000000000005', 'd9840000-0000-0000-0000-000000000005'
  ),
  'P0001',
  'FINANCE_FEE_CATEGORY_HAS_PAYMENTS',
  'deleting a category blocked only by an online payment (no fee_structures) reports HAS_PAYMENTS, not a misleading HAS_FEE_STRUCTURES'
);

reset role;

-- ---------------------------------------------------------------------------
-- Review fix (2026-09-03): p_pay_in_full - a payer can opt to clear a
-- category's full remaining balance in one payment even when a multi-step
-- plan is configured, instead of only ever paying the next installment.
-- Fresh category/fee_structure (tenant A, student A1) so this doesn't
-- disturb any of the sequential installment balance math exercised above.
-- ---------------------------------------------------------------------------

insert into public.fee_categories (id, tenant_id, name)
values ('d9840000-0000-0000-0000-000000000006', 'd9810000-0000-0000-0000-000000000001', 'Excursion Fee');

insert into public.fee_structures (tenant_id, fee_category_id, name, amount, status)
values ('d9810000-0000-0000-0000-000000000001', 'd9840000-0000-0000-0000-000000000006', 'Term Fee', 9000, 'active');

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000001';
select public.set_fee_category_payment_plan(
  'd9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9840000-0000-0000-0000-000000000006', ARRAY[30, 30, 40]
);

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000003';

select
  base_amount as excursion_full_base_amount, total_amount as excursion_full_total_amount
from public.initiate_online_payment(
  'd9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9830000-0000-0000-0000-000000000001',
  'd9840000-0000-0000-0000-000000000006', gen_random_uuid(), true
) \gset

select is(:'excursion_full_base_amount'::numeric, 9000::numeric, 'p_pay_in_full=true charges the FULL remaining balance (9000), not the first installment of a [30,30,40] plan (which would be 2700) (live feedback, 2026-09-03)');

-- A second, independent payer (guardian G1, linked to A2 - A1 stays
-- unlinked to G1 per this file''s own established fixture roles) confirms
-- the DEFAULT (p_pay_in_full omitted) is completely unaffected - still
-- only the next installment, on a fresh category of its own.
reset role;
insert into public.fee_categories (id, tenant_id, name)
values ('d9840000-0000-0000-0000-000000000007', 'd9810000-0000-0000-0000-000000000001', 'Excursion Fee 2');

insert into public.fee_structures (tenant_id, fee_category_id, name, amount, status)
values ('d9810000-0000-0000-0000-000000000001', 'd9840000-0000-0000-0000-000000000007', 'Term Fee', 9000, 'active');

set local role authenticated;

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000001';
select public.set_fee_category_payment_plan(
  'd9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9840000-0000-0000-0000-000000000007', ARRAY[30, 30, 40]
);

set local "request.jwt.claim.sub" = 'd9800000-0000-0000-0000-000000000006';
select
  base_amount as excursion2_default_base_amount
from public.initiate_online_payment(
  'd9810000-0000-0000-0000-000000000001', 'online-payment-school-a', 'd9830000-0000-0000-0000-000000000002',
  'd9840000-0000-0000-0000-000000000007', gen_random_uuid()
) \gset

select is(:'excursion2_default_base_amount'::numeric, 2700::numeric, 'omitting p_pay_in_full still defaults to false - the first installment (30% of 9000 = 2700) only, unchanged regression behavior');

reset role;

select * from finish();
rollback;
