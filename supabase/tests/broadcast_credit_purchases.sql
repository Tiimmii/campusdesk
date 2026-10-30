-- S15-7 (Epic 11, Story 11.7): Purchase broadcast credits online.

begin;

select plan(45);

-- ---------------------------------------------------------------------------
-- Structural
-- ---------------------------------------------------------------------------

select has_table('public', 'broadcast_credit_pricing', 'broadcast_credit_pricing table exists');
select has_table('public', 'broadcast_credit_purchase_transactions', 'broadcast_credit_purchase_transactions table exists');

select ok(
  not has_table_privilege('authenticated', 'public.broadcast_credit_purchase_transactions', 'INSERT')
  and not has_table_privilege('authenticated', 'public.broadcast_credit_purchase_transactions', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.broadcast_credit_purchase_transactions', 'DELETE'),
  'authenticated has no direct insert/update/delete on broadcast_credit_purchase_transactions - RPC-only'
);

select has_function('public', 'get_broadcast_credit_pricing', ARRAY['uuid','text'], 'get_broadcast_credit_pricing RPC exists (review fix: now takes optional tenant context)');
select has_function('public', 'set_broadcast_credit_pricing', ARRAY['numeric'], 'set_broadcast_credit_pricing RPC exists');
select has_function('public', 'initiate_broadcast_credit_purchase', ARRAY['uuid','text','integer','uuid'], 'initiate_broadcast_credit_purchase RPC exists');
select has_function('public', 'get_broadcast_credit_purchase_transaction_status', ARRAY['uuid'], 'get_broadcast_credit_purchase_transaction_status RPC exists');
select has_function('public', 'confirm_broadcast_credit_purchase', ARRAY['text','text','jsonb'], 'confirm_broadcast_credit_purchase RPC exists');
select has_function('public', 'record_broadcast_credit_purchase_authorization_url', ARRAY['uuid','text'], 'record_broadcast_credit_purchase_authorization_url RPC exists (review fix)');

select ok(
  not has_function_privilege('anon', 'public.initiate_broadcast_credit_purchase(uuid,text,integer,uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.confirm_broadcast_credit_purchase(text,text,jsonb)', 'EXECUTE'),
  'anon cannot execute initiate_broadcast_credit_purchase or confirm_broadcast_credit_purchase'
);

select ok(
  not has_function_privilege('authenticated', 'public.confirm_broadcast_credit_purchase(text,text,jsonb)', 'EXECUTE'),
  'authenticated (not just anon) cannot execute confirm_broadcast_credit_purchase - service_role only'
);

select ok(
  exists (
    select 1 from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where p.code = 'broadcast_credits.purchase' and rt.slug = 'school_administrator' and rtp.granted
  )
  and not exists (
    select 1 from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where p.code = 'broadcast_credits.purchase' and rt.slug = 'accountant' and rtp.granted
  ),
  'broadcast_credits.purchase is granted to school_administrator only, not accountant (Scope Decision #9)'
);

-- ---------------------------------------------------------------------------
-- Fixtures
--
-- Tenant A: email_broadcasting active, verified subaccount, school_
--   administrator (admin-a) and accountant (accountant-a) memberships -
--   main happy-path/confirm/idempotency/permission-gate tests.
-- Tenant B: email_broadcasting active, no subaccount ever onboarded -
--   unverified-gate test.
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('d9870000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'credit-admin-a@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9870000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'credit-accountant-a@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9870000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'credit-admin-b@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9870000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'credit-platform@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('d9810000-0000-0000-0000-000000000101', 'credit-purchase-school-a', 'Credit Purchase School A', 'school', 'active'),
  ('d9810000-0000-0000-0000-000000000102', 'credit-purchase-school-b', 'Credit Purchase School B', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id in ('d9810000-0000-0000-0000-000000000101', 'd9810000-0000-0000-0000-000000000102')
  and m.slug = 'email_broadcasting';

-- Tenant A only - finance must be active for initiate_payment_subaccount's
-- own resolve_finance_actor gate below (Scope Decision #5's KYC precondition
-- is finance-module infrastructure, distinct from email_broadcasting).
insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id = 'd9810000-0000-0000-0000-000000000101'
  and m.slug = 'finance';

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('d9820000-0000-0000-0000-000000000101', 'd9870000-0000-0000-0000-000000000001', 'credit-admin-a@example.test', 'Credit Admin A', 'active'),
  ('d9820000-0000-0000-0000-000000000102', 'd9870000-0000-0000-0000-000000000002', 'credit-accountant-a@example.test', 'Credit Accountant A', 'active'),
  ('d9820000-0000-0000-0000-000000000103', 'd9870000-0000-0000-0000-000000000003', 'credit-admin-b@example.test', 'Credit Admin B', 'active'),
  ('d9820000-0000-0000-0000-000000000104', 'd9870000-0000-0000-0000-000000000004', 'credit-platform@example.test', 'Credit Platform Admin', 'active');

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select 'd9860000-0000-0000-0000-000000000101'::uuid, 'd9810000-0000-0000-0000-000000000101'::uuid, 'd9820000-0000-0000-0000-000000000101'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'd9860000-0000-0000-0000-000000000102'::uuid, 'd9810000-0000-0000-0000-000000000101'::uuid, 'd9820000-0000-0000-0000-000000000102'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'accountant'
union all
select 'd9860000-0000-0000-0000-000000000103'::uuid, 'd9810000-0000-0000-0000-000000000102'::uuid, 'd9820000-0000-0000-0000-000000000103'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'd9860000-0000-0000-0000-000000000104'::uuid, t.id, 'd9820000-0000-0000-0000-000000000104'::uuid, rt.id, 'active'
from public.tenants t, public.role_templates rt
where t.tenant_type = 'platform' and rt.slug = 'platform_super_admin';

-- Verify tenant A's subaccount only - tenant B is left with none at all
-- (the unverified-gate test). Neither subaccount is ever actually charged
-- against by this story's flow (Scope Decision #4/#5) - it exists purely
-- as the platform Paystack-KYC precondition.
set local role authenticated;
set local "request.jwt.claim.sub" = 'd9870000-0000-0000-0000-000000000001';
select subaccount_id as a_subaccount_id from public.initiate_payment_subaccount(
  'd9810000-0000-0000-0000-000000000101', 'credit-purchase-school-a', gen_random_uuid(),
  'Credit School A Ltd', '044', 'Access Bank', '0123456789', 0
) \gset
select public.finalize_payment_subaccount(:'a_subaccount_id'::uuid, 'verified', 'CREDIT_SUB_A_CODE', 'Credit School A Ltd');

-- ---------------------------------------------------------------------------
-- initiate_broadcast_credit_purchase - rejected before pricing is
-- configured (AC3) - never silently treated as free.
-- ---------------------------------------------------------------------------

select throws_ok(
  $$ select * from public.initiate_broadcast_credit_purchase('d9810000-0000-0000-0000-000000000101', 'credit-purchase-school-a', 100, gen_random_uuid()) $$,
  'P0001',
  'BROADCAST_CREDIT_PURCHASE_PRICING_NOT_CONFIGURED',
  'AC3: a purchase attempt is rejected outright when Platform has not yet configured a price'
);

-- ---------------------------------------------------------------------------
-- set_broadcast_credit_pricing - Platform-only
-- ---------------------------------------------------------------------------

select throws_ok(
  $$ select * from public.set_broadcast_credit_pricing(50) $$,
  'P0001',
  'BROADCAST_CREDIT_PRICING_SET_FORBIDDEN',
  'a School Administrator (not Platform) cannot set the broadcast credit price'
);

-- Review fix: get_broadcast_credit_pricing() now requires real
-- authorization - a school actor with no tenant context (the Platform-only
-- zero-arg form) is rejected outright, closing the "any authenticated user
-- can read the platform-wide price" gap two review layers flagged.
select throws_ok(
  $$ select public.get_broadcast_credit_pricing() $$,
  'P0001',
  'BROADCAST_CREDIT_PRICING_FORBIDDEN',
  'a School Administrator cannot read pricing via the Platform-only zero-arg form - a tenant context is required'
);

select is(
  public.get_broadcast_credit_pricing('d9810000-0000-0000-0000-000000000101', 'credit-purchase-school-a'),
  null,
  'get_broadcast_credit_pricing (tenant form) returns null before Platform configures a price'
);

set local "request.jwt.claim.sub" = 'd9870000-0000-0000-0000-000000000004';
select public.set_broadcast_credit_pricing(50);
select is(public.get_broadcast_credit_pricing(), 50::numeric, 'get_broadcast_credit_pricing (Platform zero-arg form) reflects the price Platform just set');

-- Review fix: an upper bound on the price itself, matching credits_amount's
-- own 1,000,000 ceiling on the purchase side - catches a data-entry typo
-- before it ever reaches a real Paystack checkout.
select throws_ok(
  $$ select * from public.set_broadcast_credit_pricing(1000001) $$,
  'P0001',
  'BROADCAST_CREDIT_PRICING_SET_INVALID_PRICE',
  'a price above the 1,000,000 ceiling is rejected'
);

set local "request.jwt.claim.sub" = 'd9870000-0000-0000-0000-000000000001';
select is(
  public.get_broadcast_credit_pricing('d9810000-0000-0000-0000-000000000101', 'credit-purchase-school-a'),
  50::numeric,
  'get_broadcast_credit_pricing (tenant form) reflects the price Platform just set, for a school holding broadcast_credits.view'
);

-- ---------------------------------------------------------------------------
-- initiate_broadcast_credit_purchase - subaccount-not-verified gate
-- (tenant B, price now configured, no subaccount ever onboarded)
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9870000-0000-0000-0000-000000000003';
select throws_ok(
  $$ select * from public.initiate_broadcast_credit_purchase('d9810000-0000-0000-0000-000000000102', 'credit-purchase-school-b', 100, gen_random_uuid()) $$,
  'P0001',
  'BROADCAST_CREDIT_PURCHASE_SUBACCOUNT_NOT_VERIFIED',
  'a school with no verified Paystack subaccount cannot initiate a credit purchase, even though it is never charged against (Scope Decision #5)'
);

-- ---------------------------------------------------------------------------
-- initiate_broadcast_credit_purchase - permission gate (Accountant lacks
-- broadcast_credits.purchase, Scope Decision #9)
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9870000-0000-0000-0000-000000000002';
select throws_ok(
  $$ select * from public.initiate_broadcast_credit_purchase('d9810000-0000-0000-0000-000000000101', 'credit-purchase-school-a', 100, gen_random_uuid()) $$,
  'P0001',
  'BROADCAST_CREDIT_PURCHASE_FORBIDDEN',
  'an Accountant cannot initiate a broadcast credit purchase - only school_administrator holds broadcast_credits.purchase'
);

-- ---------------------------------------------------------------------------
-- initiate_broadcast_credit_purchase - invalid amount
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9870000-0000-0000-0000-000000000001';
select throws_ok(
  $$ select * from public.initiate_broadcast_credit_purchase('d9810000-0000-0000-0000-000000000101', 'credit-purchase-school-a', 0, gen_random_uuid()) $$,
  'P0001',
  'BROADCAST_CREDIT_PURCHASE_INVALID_AMOUNT',
  'zero credits is rejected'
);
select throws_ok(
  $$ select * from public.initiate_broadcast_credit_purchase('d9810000-0000-0000-0000-000000000101', 'credit-purchase-school-a', 2000000, gen_random_uuid()) $$,
  'P0001',
  'BROADCAST_CREDIT_PURCHASE_INVALID_AMOUNT',
  'an amount above the 1,000,000 ceiling is rejected before ever reaching Paystack'
);

-- ---------------------------------------------------------------------------
-- initiate_broadcast_credit_purchase - happy path (tenant A, admin-a, 100
-- credits at 50 naira/credit)
-- ---------------------------------------------------------------------------

select
  transaction_id as txn1_id, paystack_reference as txn1_reference,
  credits_amount as txn1_credits, total_amount as txn1_total, status as txn1_status
from public.initiate_broadcast_credit_purchase(
  'd9810000-0000-0000-0000-000000000101', 'credit-purchase-school-a', 100, gen_random_uuid()
) \gset

select is(:'txn1_credits'::integer, 100, 'credits_amount is echoed back exactly');
select is(:'txn1_total'::numeric, 5000::numeric, 'total_amount = 100 credits * 50 naira/credit');
select is(:'txn1_status'::text, 'initiated', 'a fresh purchase starts initiated');
select ok(:'txn1_reference'::text like 'amc\_%', 'the reference is amc_-prefixed (Scope Decision #8), distinguishing it from an amc_ fee-payment reference');

-- ---------------------------------------------------------------------------
-- record_broadcast_credit_purchase_authorization_url (review fix) - mirrors
-- record_online_payment_authorization_url's own ownership-checked shape.
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9870000-0000-0000-0000-000000000002';
select throws_ok(
  format($$ select public.record_broadcast_credit_purchase_authorization_url(%L::uuid, 'https://paystack.test/pay/abc') $$, :'txn1_id'),
  'P0001',
  'BROADCAST_CREDIT_PURCHASE_FORBIDDEN',
  'a different profile (even same-tenant Accountant) cannot record an authorization_url on another profile''s own-initiated purchase'
);

set local "request.jwt.claim.sub" = 'd9870000-0000-0000-0000-000000000001';
select public.record_broadcast_credit_purchase_authorization_url(:'txn1_id'::uuid, 'https://paystack.test/pay/abc');
select is(
  (select authorization_url from public.broadcast_credit_purchase_transactions where id = :'txn1_id'::uuid),
  'https://paystack.test/pay/abc',
  'the owning actor can record the authorization_url, persisted for a future idempotency-key replay to reuse'
);

-- Idempotency-key replay: exact match is a safe no-op.
select
  transaction_id as txn1_replay_id
from public.initiate_broadcast_credit_purchase(
  'd9810000-0000-0000-0000-000000000101', 'credit-purchase-school-a', 100,
  (select idempotency_key from public.broadcast_credit_purchase_transactions where id = :'txn1_id'::uuid)
) \gset
select is(:'txn1_replay_id'::uuid, :'txn1_id'::uuid, 'replaying the same idempotency key with the same credits_amount returns the original transaction as a safe no-op');

select throws_ok(
  format(
    $$ select * from public.initiate_broadcast_credit_purchase('d9810000-0000-0000-0000-000000000101', 'credit-purchase-school-a', 999, %L::uuid) $$,
    (select idempotency_key from public.broadcast_credit_purchase_transactions where id = :'txn1_id'::uuid)
  ),
  'P0001',
  'BROADCAST_CREDIT_PURCHASE_IDEMPOTENCY_KEY_REUSED',
  'reusing the same idempotency key with a different credits_amount is rejected, not silently returned as the old result'
);

-- ---------------------------------------------------------------------------
-- get_broadcast_credit_purchase_transaction_status - ownership check
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9870000-0000-0000-0000-000000000002';
select throws_ok(
  format($$ select * from public.get_broadcast_credit_purchase_transaction_status(%L::uuid) $$, :'txn1_id'),
  'P0001',
  'BROADCAST_CREDIT_PURCHASE_FORBIDDEN',
  'a different tenant actor (even a same-tenant Accountant) cannot read another profile''s own-initiated purchase status'
);

-- ---------------------------------------------------------------------------
-- confirm_broadcast_credit_purchase - service_role only, no auth.uid()
-- required (matches confirm_online_payment's own posture)
-- ---------------------------------------------------------------------------

reset role;

select credits_before_confirm.balance as a_balance_before
from (select public.broadcast_credit_ledger_balance('d9810000-0000-0000-0000-000000000101') as balance) as credits_before_confirm \gset

-- Non-'success' status never creates a ledger entry (AC2). ledger_entry_id
-- is NULL on this branch - \gset unsets a variable on a NULL column, so the
-- nullity is asserted via the transaction row afterward instead of a
-- captured variable.
select
  already_processed as txn1_fail_already_processed
from public.confirm_broadcast_credit_purchase(:'txn1_reference', 'abandoned', '{"status":"abandoned"}'::jsonb) \gset
select is(
  (select ledger_entry_id from public.broadcast_credit_purchase_transactions where id = :'txn1_id'::uuid),
  null,
  'an ambiguous/non-success webhook status never produces a ledger_entry_id'
);
select is(
  public.broadcast_credit_ledger_balance('d9810000-0000-0000-0000-000000000101'),
  :'a_balance_before'::numeric,
  'AC2: the tenant balance is unchanged after a non-success confirmation attempt'
);
select is(
  (select status from public.broadcast_credit_purchase_transactions where id = :'txn1_id'::uuid),
  'failed',
  'the transaction itself is marked failed after a non-success webhook status'
);

-- A failed transaction can be retried under a fresh idempotency key.
-- `reset role;` above only resets the ROLE, not the request.jwt.claim.sub
-- GUC left over from the ownership-check test (the accountant) - re-set
-- both explicitly rather than relying on stale session state.
set local role authenticated;
set local "request.jwt.claim.sub" = 'd9870000-0000-0000-0000-000000000001';
select
  transaction_id as txn2_id, paystack_reference as txn2_reference, total_amount as txn2_total
from public.initiate_broadcast_credit_purchase(
  'd9810000-0000-0000-0000-000000000101', 'credit-purchase-school-a', 40, gen_random_uuid()
) \gset

reset role;
select
  ledger_entry_id as txn2_ledger_id, already_processed as txn2_first_already_processed
from public.confirm_broadcast_credit_purchase(:'txn2_reference', 'success', '{"raw":"payload"}'::jsonb) \gset

select is(:'txn2_first_already_processed'::boolean, false, 'a fresh success confirmation is not already_processed');
select ok(:'txn2_ledger_id'::uuid is not null, 'a successful confirmation produces a real ledger_entry_id');
select is(
  (select entry_type from public.broadcast_credit_ledger where id = :'txn2_ledger_id'::uuid),
  'grant',
  'the ledger row is a grant entry (Scope Decision #2 - no new entry type invented)'
);
select is(
  (select amount from public.broadcast_credit_ledger where id = :'txn2_ledger_id'::uuid),
  40::numeric,
  'the ledger grant amount equals the purchased credits_amount, not the naira total'
);
select is(
  (select note from public.broadcast_credit_ledger where id = :'txn2_ledger_id'::uuid),
  'Purchased online',
  'the ledger note distinguishes a purchase from an Platform manual grant'
);
select is(
  (select action from public.audit_events where entity_id = :'txn2_ledger_id'::uuid and entity_type = 'broadcast_credit_ledger'),
  'broadcast_credits.purchased',
  'the audit action is broadcast_credits.purchased, distinct from grant_broadcast_credits'' own broadcast_credits.granted'
);
select is(
  (select status from public.broadcast_credit_purchase_transactions where id = :'txn2_id'::uuid),
  'confirmed',
  'the transaction is marked confirmed after a successful webhook'
);

-- Duplicate/retried webhook delivery for the same reference is a safe no-op
-- (AC3's precedent, mirrored here).
select
  ledger_entry_id as txn2_dup_ledger_id, already_processed as txn2_dup_already_processed
from public.confirm_broadcast_credit_purchase(:'txn2_reference', 'success', '{"raw":"payload"}'::jsonb) \gset
select is(:'txn2_dup_already_processed'::boolean, true, 'a retried webhook delivery for an already-confirmed reference is reported already_processed');
select is(:'txn2_dup_ledger_id'::uuid, :'txn2_ledger_id'::uuid, 'the duplicate delivery returns the same ledger_entry_id, no second grant row is created');

select is(
  public.broadcast_credit_ledger_balance('d9810000-0000-0000-0000-000000000101'),
  :'a_balance_before'::numeric + 40,
  'the tenant balance increased by exactly the confirmed purchase''s credits_amount, once'
);

select * from finish();
rollback;
