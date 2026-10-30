begin;

select plan(20);

select has_function(
  'public', 'set_broadcast_credit_balance',
  array['uuid', 'text', 'uuid', 'numeric', 'text'],
  'set_broadcast_credit_balance function exists'
);

select ok(
  has_function_privilege('authenticated', 'public.set_broadcast_credit_balance(uuid,text,uuid,numeric,text)', 'EXECUTE'),
  'authenticated can call set_broadcast_credit_balance'
);
select ok(
  not has_function_privilege('anon', 'public.set_broadcast_credit_balance(uuid,text,uuid,numeric,text)', 'EXECUTE'),
  'anon cannot call set_broadcast_credit_balance'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('d1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'platform-adjust@example.test', '', now(), now(), now(), '{}', '{}'),
  ('d1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'school-admin-adjust@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('d2000000-0000-0000-0000-000000000001', 'adjust-platform', 'Adjust Platform', 'platform', 'active'),
  ('d2000000-0000-0000-0000-000000000002', 'adjust-school-a', 'Adjust School A', 'school', 'active');

insert into public.user_profiles (id, auth_user_id, email, display_name, status) values
  ('d3000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000001', 'platform-adjust@example.test', 'Platform Adjust', 'active'),
  ('d3000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000002', 'school-admin-adjust@example.test', 'School Admin Adjust', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'd2000000-0000-0000-0000-000000000001', 'd3000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'platform_super_admin';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'd2000000-0000-0000-0000-000000000002', 'd3000000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

set local role authenticated;
set local "request.jwt.claim.sub" = 'd1000000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- Fresh call: 0 -> 300 (a positive adjustment, same shape as a grant would
-- produce, but recorded as entry_type='adjustment', not 'grant').
-- ---------------------------------------------------------------------------

create temporary table adjust_result_1 as
select * from public.set_broadcast_credit_balance(
  'd2000000-0000-0000-0000-000000000002', 'adjust-school-a', 'd4000000-0000-0000-0000-000000000001',
  300, 'Initial top-up via balance adjustment'
);

select is((select new_balance from adjust_result_1), 300::numeric, 'first adjustment sets balance to 300');
select is((select delta from adjust_result_1), 300::numeric, 'first adjustment computes a +300 delta from a 0 starting balance');
select is((select previous_balance from adjust_result_1), 0::numeric, 'first adjustment reports the correct previous balance');
select is(
  (select entry_type from public.broadcast_credit_ledger where id = (select ledger_entry_id from adjust_result_1)),
  'adjustment',
  'the ledger row is recorded as entry_type=adjustment, not grant'
);
select is(
  (select public.broadcast_credit_ledger_balance('d2000000-0000-0000-0000-000000000002')),
  300::numeric,
  'broadcast_credit_ledger_balance reflects the adjustment'
);

-- ---------------------------------------------------------------------------
-- Fresh call: 300 -> 120 (a negative adjustment - the whole point of this
-- feature: taking credits back without the operator typing a negative
-- number themselves).
-- ---------------------------------------------------------------------------

create temporary table adjust_result_2 as
select * from public.set_broadcast_credit_balance(
  'd2000000-0000-0000-0000-000000000002', 'adjust-school-a', 'd4000000-0000-0000-0000-000000000002',
  120, 'Correcting an over-grant'
);

select is((select new_balance from adjust_result_2), 120::numeric, 'second adjustment sets balance down to 120');
select is((select delta from adjust_result_2), -180::numeric, 'second adjustment computes a -180 delta');
select is(
  (select amount from public.broadcast_credit_ledger where id = (select ledger_entry_id from adjust_result_2)),
  -180::numeric,
  'the negative delta is stored as a negative amount on the adjustment row'
);

-- ---------------------------------------------------------------------------
-- No-op: setting the balance to what it already is writes no row.
-- ---------------------------------------------------------------------------

create temporary table adjust_result_noop as
select * from public.set_broadcast_credit_balance(
  'd2000000-0000-0000-0000-000000000002', 'adjust-school-a', 'd4000000-0000-0000-0000-000000000003',
  120, null
);

select is((select ledger_entry_id from adjust_result_noop), null::uuid, 'a no-op adjustment (already at the target balance) writes no ledger row');
select is(
  (select count(*)::integer from public.broadcast_credit_ledger where tenant_id = 'd2000000-0000-0000-0000-000000000002' and entry_type = 'adjustment'),
  2,
  'exactly 2 real adjustment rows exist - the no-op did not add a third'
);

-- ---------------------------------------------------------------------------
-- Idempotent replay: same key, same note.
-- ---------------------------------------------------------------------------

create temporary table adjust_result_2_replay as
select * from public.set_broadcast_credit_balance(
  'd2000000-0000-0000-0000-000000000002', 'adjust-school-a', 'd4000000-0000-0000-0000-000000000002',
  120, 'Correcting an over-grant'
);

select is(
  (select ledger_entry_id from adjust_result_2_replay),
  (select ledger_entry_id from adjust_result_2),
  'replaying the same idempotency key returns the original adjustment row'
);
select is(
  (select count(*)::integer from public.broadcast_credit_ledger where tenant_id = 'd2000000-0000-0000-0000-000000000002' and entry_type = 'adjustment'),
  2,
  'the replay did not insert a second adjustment row'
);

select throws_ok(
  $$
    select * from public.set_broadcast_credit_balance(
      'd2000000-0000-0000-0000-000000000002', 'adjust-school-a', 'd4000000-0000-0000-0000-000000000002',
      120, 'A different note entirely'
    )
  $$,
  'BROADCAST_CREDITS_ADJUST_IDEMPOTENCY_KEY_REUSED',
  'reusing an idempotency key with a different note is rejected'
);

select throws_ok(
  $$
    select * from public.set_broadcast_credit_balance(
      'd2000000-0000-0000-0000-000000000002', 'adjust-school-a', 'd4000000-0000-0000-0000-000000000004',
      -5, null
    )
  $$,
  'BROADCAST_CREDITS_ADJUST_INVALID_BALANCE',
  'a negative target balance is rejected'
);

select throws_ok(
  $$
    select * from public.set_broadcast_credit_balance(
      'd2000000-0000-0000-0000-000000000002', 'adjust-school-a', 'd4000000-0000-0000-0000-000000000005',
      50.5, null
    )
  $$,
  'BROADCAST_CREDITS_ADJUST_INVALID_BALANCE',
  'a non-whole-number target balance is rejected'
);

set local "request.jwt.claim.sub" = 'd1000000-0000-0000-0000-000000000002';

select throws_ok(
  $$
    select * from public.set_broadcast_credit_balance(
      'd2000000-0000-0000-0000-000000000002', 'adjust-school-a', 'd4000000-0000-0000-0000-000000000006',
      50, null
    )
  $$,
  'BROADCAST_CREDITS_ADJUST_FORBIDDEN',
  'a school administrator (not an Platform super admin) cannot adjust the balance'
);

reset role;

-- A direct insert bypassing the RPC still can't write a zero-amount
-- adjustment row - the constraint is the real guarantee, not just the
-- RPC's own no-op skip.
select throws_ok(
  $$
    insert into public.broadcast_credit_ledger (tenant_id, entry_type, amount, idempotency_key)
    values ('d2000000-0000-0000-0000-000000000002', 'adjustment', 0, gen_random_uuid())
  $$,
  'new row for relation "broadcast_credit_ledger" violates check constraint "broadcast_credit_ledger_adjustment_amount_bounded"',
  'a zero-amount adjustment row is rejected at the constraint level, not just by the RPC''s own no-op skip'
);

select * from finish();

rollback;
