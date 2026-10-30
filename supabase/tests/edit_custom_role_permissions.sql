-- S16-3 (Epic 12, Story 12.3): Edit a custom role's permissions with dual
-- sign-off.
--
-- Fixtures: Tenant A (2 School Administrators admin_a1/admin_a2, module
-- active) with a real, fixture-inserted custom role to edit. Tenant B
-- (1 School Administrator, module active) with its own custom role, used
-- only for the cross-tenant CUSTOM_ROLE_TARGET_NOT_FOUND check.

begin;

select plan(14);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('da100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ecp-admin-a1@example.test', '', now(), now(), now(), '{}', '{}'),
  ('da100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ecp-admin-a2@example.test', '', now(), now(), now(), '{}', '{}'),
  ('da100000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ecp-admin-b1@example.test', '', now(), now(), now(), '{}', '{}'),
  ('da100000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ecp-staff-a3@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('da200000-0000-0000-0000-000000000001', 'ecp-school-a', 'ECP School A', 'school', 'active'),
  ('da200000-0000-0000-0000-000000000002', 'ecp-school-b', 'ECP School B', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t, public.modules m
where t.id in ('da200000-0000-0000-0000-000000000001', 'da200000-0000-0000-0000-000000000002')
  and m.slug = 'custom_role_templates';

insert into public.user_profiles (id, auth_user_id, email, display_name, status) values
  ('da300000-0000-0000-0000-000000000001', 'da100000-0000-0000-0000-000000000001', 'ecp-admin-a1@example.test', 'ECP Admin A1', 'active'),
  ('da300000-0000-0000-0000-000000000002', 'da100000-0000-0000-0000-000000000002', 'ecp-admin-a2@example.test', 'ECP Admin A2', 'active'),
  ('da300000-0000-0000-0000-000000000003', 'da100000-0000-0000-0000-000000000003', 'ecp-admin-b1@example.test', 'ECP Admin B1', 'active'),
  ('da300000-0000-0000-0000-000000000004', 'da100000-0000-0000-0000-000000000004', 'ecp-staff-a3@example.test', 'ECP Staff A3', 'active');

-- Real, fixture-inserted custom roles (Story 12.1/12.2 never materialize
-- one outside pgTAP - this stands in for "an already-approved custom role").
insert into public.role_templates (id, slug, display_name, template_scope, is_system_template, is_assignable, tenant_id)
values
  ('da400000-0000-0000-0000-000000000001', 'ecp_editable_role', 'ECP Editable Role', 'tenant', false, true, 'da200000-0000-0000-0000-000000000001'),
  ('da400000-0000-0000-0000-000000000002', 'ecp_other_tenant_role', 'ECP Other Tenant Role', 'tenant', false, true, 'da200000-0000-0000-0000-000000000002'),
  ('da400000-0000-0000-0000-000000000003', 'ecp_soft_deleted_role', 'ECP Soft-Deleted Role', 'tenant', false, false, 'da200000-0000-0000-0000-000000000001'),
  ('da400000-0000-0000-0000-000000000004', 'ecp_idempotency_role', 'ECP Idempotency Role', 'tenant', false, true, 'da200000-0000-0000-0000-000000000001');

insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select 'da400000-0000-0000-0000-000000000001'::uuid, p.id, true, false
from public.permissions p where p.code = 'records.student.read';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'da200000-0000-0000-0000-000000000001'::uuid, 'da300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'da200000-0000-0000-0000-000000000001'::uuid, 'da300000-0000-0000-0000-000000000002'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'da200000-0000-0000-0000-000000000002'::uuid, 'da300000-0000-0000-0000-000000000003'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
-- A staff member actively assigned the editable role - AC1's "current
-- assignees are unaffected while pending" check.
select 'da200000-0000-0000-0000-000000000001'::uuid, 'da300000-0000-0000-0000-000000000004'::uuid,
  'da400000-0000-0000-0000-000000000001'::uuid, 'active';

-- ---------------------------------------------------------------------------
-- CUSTOM_ROLE_TARGET_NOT_FOUND: system template, another tenant's role,
-- and a nonexistent id are all rejected at PROPOSE time (Scope Decision #2).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'da100000-0000-0000-0000-000000000001';

select throws_ok(
  format(
    $$select public.propose_role_template_change('da200000-0000-0000-0000-000000000001', 'ecp-school-a', 'edit', %L, '{"permissionCodes":["records.guardian.read"]}'::jsonb, gen_random_uuid())$$,
    (select id from public.role_templates where slug = 'school_administrator')
  ),
  'CUSTOM_ROLE_TARGET_NOT_FOUND',
  'proposing an edit against a SYSTEM template (tenant_id is null) is rejected at propose time'
);

select throws_ok(
  $$select public.propose_role_template_change('da200000-0000-0000-0000-000000000001', 'ecp-school-a', 'edit', 'da400000-0000-0000-0000-000000000002', '{"permissionCodes":["records.guardian.read"]}'::jsonb, gen_random_uuid())$$,
  'CUSTOM_ROLE_TARGET_NOT_FOUND',
  'proposing an edit against ANOTHER TENANT''s custom role is rejected at propose time'
);

select throws_ok(
  $$select public.propose_role_template_change('da200000-0000-0000-0000-000000000001', 'ecp-school-a', 'edit', gen_random_uuid(), '{"permissionCodes":["records.guardian.read"]}'::jsonb, gen_random_uuid())$$,
  'CUSTOM_ROLE_TARGET_NOT_FOUND',
  'proposing an edit against a NONEXISTENT role id is rejected at propose time'
);

-- The target-exists check applies to BOTH edit and delete (000163's own
-- `if p_action in ('edit', 'delete')` guard), and rejects an already
-- soft-deleted role (is_assignable = false) too - not just a live role
-- owned by someone else.

select throws_ok(
  $$select public.propose_role_template_change('da200000-0000-0000-0000-000000000001', 'ecp-school-a', 'delete', gen_random_uuid(), '{}'::jsonb, gen_random_uuid())$$,
  'CUSTOM_ROLE_TARGET_NOT_FOUND',
  'proposing a DELETE against a nonexistent role id is rejected at propose time too, not just edit'
);

select throws_ok(
  $$select public.propose_role_template_change('da200000-0000-0000-0000-000000000001', 'ecp-school-a', 'edit', 'da400000-0000-0000-0000-000000000003', '{"permissionCodes":["records.guardian.read"]}'::jsonb, gen_random_uuid())$$,
  'CUSTOM_ROLE_TARGET_NOT_FOUND',
  'proposing an edit against an already SOFT-DELETED role (is_assignable = false) is rejected at propose time'
);

reset role;

-- ---------------------------------------------------------------------------
-- Code review fix: idempotency replay must short-circuit BEFORE the
-- target-exists check, so a legitimate retry of an already-succeeded
-- proposal isn't rejected just because the target's state moved on since
-- the original call.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'da100000-0000-0000-0000-000000000001';

create temporary table ecp_idem_key as select gen_random_uuid() as key;

create temporary table ecp_idem_first_call as
select * from public.propose_role_template_change(
  'da200000-0000-0000-0000-000000000001', 'ecp-school-a', 'edit', 'da400000-0000-0000-0000-000000000004',
  '{"permissionCodes":["records.guardian.read"]}'::jsonb, (select key from ecp_idem_key)
);

reset role;

select is(
  (select status from ecp_idem_first_call), 'pending',
  'the original proposal against the idempotency-test role succeeds'
);

-- Simulate the target becoming ineligible after the original call (e.g. a
-- concurrent approved 'delete') but before the client's retry arrives.
update public.role_templates set is_assignable = false
where id = 'da400000-0000-0000-0000-000000000004';

set local role authenticated;
set local "request.jwt.claim.sub" = 'da100000-0000-0000-0000-000000000001';

create temporary table ecp_idem_retry as
select * from public.propose_role_template_change(
  'da200000-0000-0000-0000-000000000001', 'ecp-school-a', 'edit', 'da400000-0000-0000-0000-000000000004',
  '{"permissionCodes":["records.guardian.read"]}'::jsonb, (select key from ecp_idem_key)
);

reset role;

select is(
  (select approval_request_id from ecp_idem_retry),
  (select approval_request_id from ecp_idem_first_call),
  'a same-key retry after the target became ineligible still returns the ORIGINAL pending row, not CUSTOM_ROLE_TARGET_NOT_FOUND - idempotency replay short-circuits before the target-exists check'
);

-- ---------------------------------------------------------------------------
-- AC1: proposing an edit does not touch the live role's permissions, and a
-- currently-assigned staff member's effective permission is unaffected
-- while the edit is merely pending.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'da100000-0000-0000-0000-000000000001';

create temporary table ecp_propose_edit as
select * from public.propose_role_template_change(
  'da200000-0000-0000-0000-000000000001', 'ecp-school-a', 'edit', 'da400000-0000-0000-0000-000000000001',
  '{"permissionCodes":["records.guardian.read"]}'::jsonb, gen_random_uuid()
);

reset role;

select is(
  (select status from ecp_propose_edit), 'pending',
  'a valid edit proposal against the tenant''s own custom role succeeds'
);

select is(
  (
    select count(*)::integer from public.role_template_permissions
    where role_template_id = 'da400000-0000-0000-0000-000000000001'
      and granted = true
  ),
  1,
  'the live role still has exactly its ORIGINAL permission - proposing an edit touched nothing (AC1)'
);

select is(
  (
    select p.code from public.role_template_permissions rtp
    join public.permissions p on p.id = rtp.permission_id
    where rtp.role_template_id = 'da400000-0000-0000-0000-000000000001'
  ),
  'records.student.read',
  'the live permission is still the ORIGINAL code, not the proposed one - AC1''s "current assignees are unaffected"'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'da100000-0000-0000-0000-000000000004';

select is(
  (select public.has_tenant_permission('da200000-0000-0000-0000-000000000001', 'records.student.read')),
  true,
  'the assigned staff member (holding the editable role) still has the ORIGINAL permission while the edit is pending (AC1)'
);
select is(
  (select public.has_tenant_permission('da200000-0000-0000-0000-000000000001', 'records.guardian.read')),
  false,
  'the assigned staff member does NOT yet have the PROPOSED permission - it has not been applied (AC1)'
);

reset role;

-- ---------------------------------------------------------------------------
-- AC2: an approved edit atomically replaces the live permission set (the
-- resolve-side RPC itself is already fully covered by Story 12.2's own
-- suite - this is a light confirmation that the whole propose-through-
-- approve flow this story adds actually connects end to end).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'da100000-0000-0000-0000-000000000002';

select public.resolve_role_template_change(
  'da200000-0000-0000-0000-000000000001', 'ecp-school-a',
  (select approval_request_id from ecp_propose_edit), 'approve', gen_random_uuid()
);

reset role;

select is(
  (
    select p.code from public.role_template_permissions rtp
    join public.permissions p on p.id = rtp.permission_id
    where rtp.role_template_id = 'da400000-0000-0000-0000-000000000001'
  ),
  'records.guardian.read',
  'once approved, the live role''s permission is atomically replaced with the proposed one (AC2)'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'da100000-0000-0000-0000-000000000004';

select is(
  (select public.has_tenant_permission('da200000-0000-0000-0000-000000000001', 'records.guardian.read')),
  true,
  'the assigned staff member now has the newly-approved permission (AC2)'
);

reset role;

select * from finish();

rollback;
