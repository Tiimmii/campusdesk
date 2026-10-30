-- S16 post-launch fix (live user report, 2026-09-05): propose_role_template_
-- change must reject a second edit/delete proposal against a role that
-- already has one pending, regardless of which action the new one uses.
--
-- Fixtures: one tenant, 2 School Administrators (admin1 proposes, admin2
-- only exists to satisfy the CUSTOM_ROLE_INSUFFICIENT_ADMINS gate), 2 real
-- fixture-inserted custom roles - one used for the duplicate-guard checks,
-- one left untouched to prove the guard is scoped per-role, not tenant-wide.

begin;

select plan(8);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('dd100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bdp-admin1@example.test', '', now(), now(), now(), '{}', '{}'),
  ('dd100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bdp-admin2@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('dd200000-0000-0000-0000-000000000001', 'bdp-school', 'BDP School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t, public.modules m
where t.id = 'dd200000-0000-0000-0000-000000000001'
  and m.slug = 'custom_role_templates';

insert into public.user_profiles (id, auth_user_id, email, display_name, status) values
  ('dd300000-0000-0000-0000-000000000001', 'dd100000-0000-0000-0000-000000000001', 'bdp-admin1@example.test', 'BDP Admin 1', 'active'),
  ('dd300000-0000-0000-0000-000000000002', 'dd100000-0000-0000-0000-000000000002', 'bdp-admin2@example.test', 'BDP Admin 2', 'active');

insert into public.role_templates (id, slug, display_name, template_scope, is_system_template, is_assignable, tenant_id)
values
  ('dd400000-0000-0000-0000-000000000001', 'bdp_contested_role', 'BDP Contested Role', 'tenant', false, true, 'dd200000-0000-0000-0000-000000000001'),
  ('dd400000-0000-0000-0000-000000000002', 'bdp_untouched_role', 'BDP Untouched Role', 'tenant', false, true, 'dd200000-0000-0000-0000-000000000001'),
  ('dd400000-0000-0000-0000-000000000003', 'bdp_idem_role', 'BDP Idempotency Role', 'tenant', false, true, 'dd200000-0000-0000-0000-000000000001');

insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select 'dd400000-0000-0000-0000-000000000001'::uuid, p.id, true, false
from public.permissions p where p.code = 'records.student.read'
union all
select 'dd400000-0000-0000-0000-000000000002'::uuid, p.id, true, false
from public.permissions p where p.code = 'records.student.read'
union all
select 'dd400000-0000-0000-0000-000000000003'::uuid, p.id, true, false
from public.permissions p where p.code = 'records.student.read';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'dd200000-0000-0000-0000-000000000001'::uuid, 'dd300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'dd200000-0000-0000-0000-000000000001'::uuid, 'dd300000-0000-0000-0000-000000000002'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

-- ---------------------------------------------------------------------------
-- First proposal against the contested role succeeds and stays pending.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'dd100000-0000-0000-0000-000000000001';

create temporary table bdp_first_edit as
select * from public.propose_role_template_change(
  'dd200000-0000-0000-0000-000000000001', 'bdp-school', 'edit', 'dd400000-0000-0000-0000-000000000001',
  '{"permissionCodes":["records.guardian.read"]}'::jsonb, gen_random_uuid()
);

reset role;

select is(
  (select status from bdp_first_edit), 'pending',
  'the first edit proposal against the contested role succeeds and is pending'
);

-- ---------------------------------------------------------------------------
-- A second, DIFFERENT edit proposal against the SAME role is rejected while
-- the first is still pending.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'dd100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select public.propose_role_template_change('dd200000-0000-0000-0000-000000000001', 'bdp-school', 'edit', 'dd400000-0000-0000-0000-000000000001', '{"permissionCodes":["records.staff.read"]}'::jsonb, gen_random_uuid())$$,
  'CUSTOM_ROLE_HAS_PENDING_PROPOSAL',
  'a second, different edit proposal against a role that already has one pending is rejected'
);

-- A 'delete' proposal against the SAME role is rejected too - the guard
-- checks the target role, not the action, so an edit+delete combination
-- can't slip through either.

select throws_ok(
  $$select public.propose_role_template_change('dd200000-0000-0000-0000-000000000001', 'bdp-school', 'delete', 'dd400000-0000-0000-0000-000000000001', '{}'::jsonb, gen_random_uuid())$$,
  'CUSTOM_ROLE_HAS_PENDING_PROPOSAL',
  'a delete proposal against a role that already has a pending EDIT is rejected too - the guard is action-agnostic'
);

reset role;

select is(
  (select count(*)::integer from public.approval_requests where entity_id = 'dd400000-0000-0000-0000-000000000001'),
  1,
  'both rejected attempts left no new approval_requests row behind - only the original pending proposal exists'
);

-- ---------------------------------------------------------------------------
-- The guard is scoped per-role, not tenant-wide - a DIFFERENT role with no
-- pending proposal of its own is completely unaffected.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'dd100000-0000-0000-0000-000000000001';

create temporary table bdp_untouched_edit as
select * from public.propose_role_template_change(
  'dd200000-0000-0000-0000-000000000001', 'bdp-school', 'edit', 'dd400000-0000-0000-0000-000000000002',
  '{"permissionCodes":["records.guardian.read"]}'::jsonb, gen_random_uuid()
);

reset role;

select is(
  (select status from bdp_untouched_edit), 'pending',
  'a proposal against a DIFFERENT role with no pending proposal of its own succeeds - the guard is per-role, not tenant-wide'
);

-- ---------------------------------------------------------------------------
-- Sanity check: the untouched role now genuinely has a pending proposal of
-- its own too (the edit from the check above) - a THIRD-PARTY new proposal
-- against IT is rejected the same way, not just the original contested role.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'dd100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select public.propose_role_template_change('dd200000-0000-0000-0000-000000000001', 'bdp-school', 'delete', 'dd400000-0000-0000-0000-000000000002', '{}'::jsonb, gen_random_uuid())$$,
  'CUSTOM_ROLE_HAS_PENDING_PROPOSAL',
  'the previously-untouched role now has its own pending proposal (the edit above) - a new one against it is rejected too'
);

reset role;

-- ---------------------------------------------------------------------------
-- An exact same-key retry of a still-pending proposal is NOT blocked by the
-- new guard - idempotency replay short-circuits first. Uses a THIRD, fresh
-- role so the first call here has nothing already pending to collide with.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'dd100000-0000-0000-0000-000000000001';

create temporary table bdp_idem_key as select gen_random_uuid() as key;

create temporary table bdp_idem_first as
select * from public.propose_role_template_change(
  'dd200000-0000-0000-0000-000000000001', 'bdp-school', 'delete', 'dd400000-0000-0000-0000-000000000003',
  '{}'::jsonb, (select key from bdp_idem_key)
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'dd100000-0000-0000-0000-000000000001';

create temporary table bdp_idem_retry as
select * from public.propose_role_template_change(
  'dd200000-0000-0000-0000-000000000001', 'bdp-school', 'delete', 'dd400000-0000-0000-0000-000000000003',
  '{}'::jsonb, (select key from bdp_idem_key)
);

reset role;

select is(
  (select approval_request_id from bdp_idem_retry),
  (select approval_request_id from bdp_idem_first),
  'a same-key retry of a still-pending delete returns the ORIGINAL row, not CUSTOM_ROLE_HAS_PENDING_PROPOSAL - idempotency replay still short-circuits before the new guard'
);

-- ---------------------------------------------------------------------------
-- Once the original proposal is resolved (rejected), the role is free
-- again - the guard only blocks while status = 'pending'.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'dd100000-0000-0000-0000-000000000002';

select public.resolve_role_template_change(
  'dd200000-0000-0000-0000-000000000001', 'bdp-school',
  (select approval_request_id from bdp_first_edit), 'reject', gen_random_uuid()
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'dd100000-0000-0000-0000-000000000001';

create temporary table bdp_after_reject as
select * from public.propose_role_template_change(
  'dd200000-0000-0000-0000-000000000001', 'bdp-school', 'edit', 'dd400000-0000-0000-0000-000000000001',
  '{"permissionCodes":["records.staff.read"]}'::jsonb, gen_random_uuid()
);

reset role;

select is(
  (select status from bdp_after_reject), 'pending',
  'once the original proposal is resolved (rejected), a new proposal against the same role succeeds again'
);

select * from finish();

rollback;
