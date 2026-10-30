begin;

select plan(26);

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
  ('c1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'platform-broadcast@example.test', '', now(), now(), now(), '{}', '{}'),
  ('c1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'school-admin-a-broadcast@example.test', '', now(), now(), now(), '{}', '{}'),
  ('c1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ict-admin-a-broadcast@example.test', '', now(), now(), now(), '{}', '{}'),
  ('c1000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'teacher-a-broadcast@example.test', '', now(), now(), now(), '{}', '{}'),
  ('c1000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'school-admin-b-broadcast@example.test', '', now(), now(), now(), '{}', '{}'),
  ('c1000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'school-admin-c-broadcast@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('c2000000-0000-0000-0000-000000000001', 'broadcast-platform', 'Broadcast Platform', 'platform', 'active'),
  ('c2000000-0000-0000-0000-000000000002', 'broadcast-school-a', 'Broadcast School A', 'school', 'active'),
  ('c2000000-0000-0000-0000-000000000003', 'broadcast-school-b', 'Broadcast School B', 'school', 'active'),
  ('c2000000-0000-0000-0000-000000000004', 'broadcast-school-c', 'Broadcast School C', 'school', 'active');

-- Module active for A and B; deliberately left inactive for C to test the RLS module gate.
insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id in ('c2000000-0000-0000-0000-000000000002', 'c2000000-0000-0000-0000-000000000003')
  and m.slug = 'email_broadcasting';

insert into public.user_profiles (id, auth_user_id, email, display_name, status) values
  ('c3000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'platform-broadcast@example.test', 'Platform Broadcast', 'active'),
  ('c3000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000002', 'school-admin-a-broadcast@example.test', 'School Admin A', 'active'),
  ('c3000000-0000-0000-0000-000000000003', 'c1000000-0000-0000-0000-000000000003', 'ict-admin-a-broadcast@example.test', 'ICT Admin A', 'active'),
  ('c3000000-0000-0000-0000-000000000004', 'c1000000-0000-0000-0000-000000000004', 'teacher-a-broadcast@example.test', 'Teacher A', 'active'),
  ('c3000000-0000-0000-0000-000000000005', 'c1000000-0000-0000-0000-000000000005', 'school-admin-b-broadcast@example.test', 'School Admin B', 'active'),
  ('c3000000-0000-0000-0000-000000000006', 'c1000000-0000-0000-0000-000000000006', 'school-admin-c-broadcast@example.test', 'School Admin C', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'c2000000-0000-0000-0000-000000000001', 'c3000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'platform_super_admin';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'c2000000-0000-0000-0000-000000000002', 'c3000000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'c2000000-0000-0000-0000-000000000002', 'c3000000-0000-0000-0000-000000000003', rt.id, 'active'
from public.role_templates rt where rt.slug = 'ict_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'c2000000-0000-0000-0000-000000000002', 'c3000000-0000-0000-0000-000000000004', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'c2000000-0000-0000-0000-000000000003', 'c3000000-0000-0000-0000-000000000005', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'c2000000-0000-0000-0000-000000000004', 'c3000000-0000-0000-0000-000000000006', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

-- ---------------------------------------------------------------------------
-- Phase 1: Platform grants credits via the RPC.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'c1000000-0000-0000-0000-000000000001';

create temporary table grant_result_1 as
select * from public.grant_broadcast_credits(
  'c2000000-0000-0000-0000-000000000002',
  'broadcast-school-a',
  'd1000000-0000-0000-0000-000000000001',
  500,
  'Initial grant'
);

select isnt(
  (select ledger_entry_id from grant_result_1),
  null,
  'Platform can grant credits to a school tenant'
);

select is(
  (select new_balance from grant_result_1),
  500::numeric,
  'First grant returns a balance equal to the grant amount'
);

select is(
  (select entry_type from public.broadcast_credit_ledger where id = (select ledger_entry_id from grant_result_1)),
  'grant',
  'Ledger row is persisted with entry_type grant'
);

select is(
  (select amount from public.broadcast_credit_ledger where id = (select ledger_entry_id from grant_result_1)),
  500::numeric,
  'Ledger row is persisted with the granted amount'
);

select is(
  (select granted_by_profile_id from public.broadcast_credit_ledger where id = (select ledger_entry_id from grant_result_1)),
  'c3000000-0000-0000-0000-000000000001'::uuid,
  'Ledger row records the granting Platform actor'
);

select is(
  (
    select count(*)::integer
    from public.audit_events ae
    where ae.tenant_id = 'c2000000-0000-0000-0000-000000000002'
      and ae.action = 'broadcast_credits.granted'
      and ae.entity_id = (select ledger_entry_id from grant_result_1)
      and ae.outcome = 'success'
  ),
  1,
  'RPC writes the audit event in the same transaction'
);

create temporary table grant_result_2 as
select * from public.grant_broadcast_credits(
  'c2000000-0000-0000-0000-000000000002',
  'broadcast-school-a',
  'd1000000-0000-0000-0000-000000000002',
  250,
  'Top-up grant'
);

select is(
  (select new_balance from grant_result_2),
  750::numeric,
  'Balance is computed live as the sum of all grants, not a cached running total'
);

-- Resubmitting the same idempotency key with the same payload (a client
-- retry after a network failure) must be a safe no-op, not a second grant.
create temporary table grant_result_1_replay as
select * from public.grant_broadcast_credits(
  'c2000000-0000-0000-0000-000000000002',
  'broadcast-school-a',
  'd1000000-0000-0000-0000-000000000001',
  500,
  'Initial grant'
);

select is(
  (select ledger_entry_id from grant_result_1_replay),
  (select ledger_entry_id from grant_result_1),
  'Replaying the same idempotency key and payload returns the original grant, not a new one'
);

select is(
  (
    select count(*)::integer from public.broadcast_credit_ledger
    where tenant_id = 'c2000000-0000-0000-0000-000000000002'
  ),
  2,
  'The replayed grant did not insert a second ledger row'
);

-- Code-review fix: the target tenant is now resolved and validated
-- unconditionally, before the idempotency lookup - a replay call with a
-- mismatched tenant_slug for an otherwise-valid (tenant_id, key, amount,
-- note) must still be rejected, not silently succeed.
select throws_ok(
  $$
    select * from public.grant_broadcast_credits(
      'c2000000-0000-0000-0000-000000000002', 'wrong-slug-on-replay',
      'd1000000-0000-0000-0000-000000000001', 500, 'Initial grant'
    )
  $$,
  'BROADCAST_CREDITS_GRANT_TENANT_NOT_FOUND',
  'A replay call with a mismatched tenant_slug is rejected, not silently accepted'
);

-- Code-review fix: grant amount must now be a whole number no greater than
-- 1,000,000, enforced by both the RPC and the table's own check constraint.
select throws_ok(
  $$
    select * from public.grant_broadcast_credits(
      'c2000000-0000-0000-0000-000000000002', 'broadcast-school-a',
      'd1000000-0000-0000-0000-000000000009', 10.5, null
    )
  $$,
  'BROADCAST_CREDITS_GRANT_INVALID_AMOUNT',
  'RPC rejects a fractional grant amount'
);

select throws_ok(
  $$
    select * from public.grant_broadcast_credits(
      'c2000000-0000-0000-0000-000000000002', 'broadcast-school-a',
      'd1000000-0000-0000-0000-00000000000a', 1000001, null
    )
  $$,
  'BROADCAST_CREDITS_GRANT_INVALID_AMOUNT',
  'RPC rejects a grant amount above the 1,000,000 ceiling'
);

-- Code-review fix: broadcast_credit_ledger_balance() computes the sum
-- server-side (used by both platform-queries.ts and broadcast-credits/queries.ts)
-- instead of the caller fetching every row and summing client-side.
select is(
  public.broadcast_credit_ledger_balance('c2000000-0000-0000-0000-000000000002'),
  750::numeric,
  'broadcast_credit_ledger_balance() matches the live sum of every grant for the tenant'
);

-- Code-review fix: note has a DB-side length constraint now, not just a
-- client-side cap - a direct RPC call can no longer bypass it.
select throws_ok(
  $$
    select * from public.grant_broadcast_credits(
      'c2000000-0000-0000-0000-000000000002', 'broadcast-school-a',
      'd1000000-0000-0000-0000-00000000000b', 10, repeat('x', 501)
    )
  $$,
  '23514'
);

select throws_ok(
  $$
    select * from public.grant_broadcast_credits(
      'c2000000-0000-0000-0000-000000000002', 'broadcast-school-a',
      'd1000000-0000-0000-0000-000000000001', 999, 'Initial grant'
    )
  $$,
  'BROADCAST_CREDITS_GRANT_IDEMPOTENCY_KEY_REUSED',
  'Reusing an idempotency key with a different amount is rejected, not silently replayed'
);

-- Seed a grant for tenant C so the module-gate RLS test below has a real row to fail to see.
select public.grant_broadcast_credits(
  'c2000000-0000-0000-0000-000000000004',
  'broadcast-school-c',
  'd1000000-0000-0000-0000-000000000003',
  300,
  'Seed grant for module-gate test'
);

select throws_ok(
  $$ select * from public.grant_broadcast_credits('c2000000-0000-0000-0000-000000000002', 'broadcast-school-a', 'd1000000-0000-0000-0000-000000000004', 0, null) $$,
  'BROADCAST_CREDITS_GRANT_INVALID_AMOUNT',
  'RPC rejects a zero grant amount'
);

select throws_ok(
  $$ select * from public.grant_broadcast_credits('c2000000-0000-0000-0000-000000000002', 'broadcast-school-a', 'd1000000-0000-0000-0000-000000000005', -10, null) $$,
  'BROADCAST_CREDITS_GRANT_INVALID_AMOUNT',
  'RPC rejects a negative grant amount'
);

select throws_ok(
  $$ select * from public.grant_broadcast_credits('c2000000-0000-0000-0000-000000000002', 'wrong-slug', 'd1000000-0000-0000-0000-000000000006', 100, null) $$,
  'BROADCAST_CREDITS_GRANT_TENANT_NOT_FOUND',
  'RPC rejects mismatched tenant id and slug'
);

select throws_ok(
  $$ select * from public.grant_broadcast_credits('c2000000-0000-0000-0000-000000000001', 'broadcast-platform', 'd1000000-0000-0000-0000-000000000007', 100, null) $$,
  'BROADCAST_CREDITS_GRANT_TENANT_NOT_FOUND',
  'RPC rejects platform tenants as a grant target'
);

-- ---------------------------------------------------------------------------
-- Phase 2: non-Platform actors cannot call the RPC at all.
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'c1000000-0000-0000-0000-000000000002';

select throws_ok(
  $$ select * from public.grant_broadcast_credits('c2000000-0000-0000-0000-000000000002', 'broadcast-school-a', 'd1000000-0000-0000-0000-000000000008', 100, null) $$,
  'BROADCAST_CREDITS_GRANT_FORBIDDEN',
  'A school actor cannot grant broadcast credits through the RPC'
);

-- ---------------------------------------------------------------------------
-- Phase 3: RLS SELECT gating (module-active AND permission-granted).
-- ---------------------------------------------------------------------------

select is(
  (
    select count(*)::integer from public.broadcast_credit_ledger
    where tenant_id = 'c2000000-0000-0000-0000-000000000002'
  ),
  2,
  'school_administrator with the view permission and an active module sees own-tenant ledger rows'
);

set local "request.jwt.claim.sub" = 'c1000000-0000-0000-0000-000000000003';

select is(
  (
    select count(*)::integer from public.broadcast_credit_ledger
    where tenant_id = 'c2000000-0000-0000-0000-000000000002'
  ),
  2,
  'ict_administrator with the view permission and an active module sees own-tenant ledger rows'
);

set local "request.jwt.claim.sub" = 'c1000000-0000-0000-0000-000000000004';

select is(
  (
    select count(*)::integer from public.broadcast_credit_ledger
    where tenant_id = 'c2000000-0000-0000-0000-000000000002'
  ),
  0,
  'A role without broadcast_credits.view (teacher) sees no ledger rows'
);

set local "request.jwt.claim.sub" = 'c1000000-0000-0000-0000-000000000006';

select is(
  (
    select count(*)::integer from public.broadcast_credit_ledger
    where tenant_id = 'c2000000-0000-0000-0000-000000000004'
  ),
  0,
  'A school_administrator with the permission but an inactive module sees no ledger rows for their own tenant'
);

set local "request.jwt.claim.sub" = 'c1000000-0000-0000-0000-000000000005';

select is(
  (
    select count(*)::integer from public.broadcast_credit_ledger
    where tenant_id = 'c2000000-0000-0000-0000-000000000002'
  ),
  0,
  'A school_administrator of a different tenant cannot see another tenant''s ledger rows'
);

-- ---------------------------------------------------------------------------
-- Phase 4: direct table writes are not permitted; only the RPC can write.
-- ---------------------------------------------------------------------------

select ok(
  has_table_privilege('authenticated', 'public.broadcast_credit_ledger', 'select')
  and not has_table_privilege('authenticated', 'public.broadcast_credit_ledger', 'insert,update,delete,truncate,references,trigger'),
  'authenticated role can read the ledger but cannot write to it directly'
);

reset role;

select * from finish();

rollback;
