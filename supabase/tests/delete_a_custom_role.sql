-- S16-4 (Epic 12, Story 12.4): Delete a custom role.
--
-- Fixtures: one tenant, 2 School Administrators (admin1 proposes, admin2
-- resolves - self-approval is blocked, matching every prior story's own
-- fixture shape), 1 staff member. Three real, fixture-inserted custom
-- roles: one WITH an active assignee (the active-assignee-guard's primary
-- target), one WITHOUT any assignee (AC1's direct-approval path), and one
-- WITH an assignee used only for the reject-regardless-of-assignees check.

begin;

select plan(12);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('db100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dcr-admin1@example.test', '', now(), now(), now(), '{}', '{}'),
  ('db100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dcr-admin2@example.test', '', now(), now(), now(), '{}', '{}'),
  ('db100000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dcr-staff@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('db200000-0000-0000-0000-000000000001', 'dcr-school', 'DCR School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t, public.modules m
where t.id = 'db200000-0000-0000-0000-000000000001'
  and m.slug = 'custom_role_templates';

insert into public.user_profiles (id, auth_user_id, email, display_name, status) values
  ('db300000-0000-0000-0000-000000000001', 'db100000-0000-0000-0000-000000000001', 'dcr-admin1@example.test', 'DCR Admin 1', 'active'),
  ('db300000-0000-0000-0000-000000000002', 'db100000-0000-0000-0000-000000000002', 'dcr-admin2@example.test', 'DCR Admin 2', 'active'),
  ('db300000-0000-0000-0000-000000000003', 'db100000-0000-0000-0000-000000000003', 'dcr-staff@example.test', 'DCR Staff', 'active');

-- Real, fixture-inserted custom roles (mirrors edit_custom_role_permissions.sql's
-- own established pattern - these tests exercise a shared RPC, not something
-- any prior story's suite ever materializes outside pgTAP).
insert into public.role_templates (id, slug, display_name, template_scope, is_system_template, is_assignable, tenant_id)
values
  ('db400000-0000-0000-0000-000000000001', 'dcr_role_with_assignee', 'DCR Role With Assignee', 'tenant', false, true, 'db200000-0000-0000-0000-000000000001'),
  ('db400000-0000-0000-0000-000000000002', 'dcr_role_no_assignee', 'DCR Role No Assignee', 'tenant', false, true, 'db200000-0000-0000-0000-000000000001'),
  ('db400000-0000-0000-0000-000000000003', 'dcr_role_for_reject', 'DCR Role For Reject', 'tenant', false, true, 'db200000-0000-0000-0000-000000000001');

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select gen_random_uuid(), 'db200000-0000-0000-0000-000000000001'::uuid, 'db300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select gen_random_uuid(), 'db200000-0000-0000-0000-000000000001'::uuid, 'db300000-0000-0000-0000-000000000002'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
-- The staff member's assignment to the "with assignee" and "for reject"
-- roles (the ones this suite's guard/reject checks target).
select gen_random_uuid(), 'db200000-0000-0000-0000-000000000001'::uuid, 'db300000-0000-0000-0000-000000000003'::uuid,
  'db400000-0000-0000-0000-000000000001'::uuid, 'active';

-- ---------------------------------------------------------------------------
-- Ordering regression check (caught in code review): the tenant/system-
-- template ownership check must run BEFORE the active-assignee guard, not
-- after - a system template (e.g. school_administrator) has its own real
-- admin memberships, which would otherwise trip the assignee guard with
-- the WRONG error before ownership is ever checked. propose_role_template_
-- change already blocks proposing a delete against a system template at
-- PROPOSE time (Story 12.3), so this hand-crafts the approval_requests row
-- directly to exercise the RESOLVE-side check in isolation, mirroring
-- approve_or_reject_role_change.sql's own identical-shape test.
-- ---------------------------------------------------------------------------

insert into public.approval_requests (id, tenant_id, entity_type, entity_id, action, proposed_state, proposed_by, idempotency_key)
select 'db500000-0000-0000-0000-000000000001', 'db200000-0000-0000-0000-000000000001', 'role_template',
  rt.id, 'delete', '{}'::jsonb, 'db300000-0000-0000-0000-000000000001', gen_random_uuid()
from public.role_templates rt where rt.slug = 'school_administrator';

set local role authenticated;
set local "request.jwt.claim.sub" = 'db100000-0000-0000-0000-000000000002';

select throws_ok(
  $$select public.resolve_role_template_change('db200000-0000-0000-0000-000000000001', 'dcr-school', 'db500000-0000-0000-0000-000000000001', 'approve', gen_random_uuid())$$,
  'CUSTOM_ROLE_APPROVAL_TARGET_NOT_FOUND',
  'approving a delete against a SYSTEM template is rejected as target-not-found, NOT as active-assignees - even though the system template has its own real admin memberships in this tenant'
);

reset role;

-- ---------------------------------------------------------------------------
-- AC2: a deletion CAN be proposed even while the role has active assignees.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'db100000-0000-0000-0000-000000000001';

create temporary table dcr_propose_with_assignee as
select * from public.propose_role_template_change(
  'db200000-0000-0000-0000-000000000001', 'dcr-school', 'delete', 'db400000-0000-0000-0000-000000000001',
  '{}'::jsonb, gen_random_uuid()
);

reset role;

select is(
  (select status from dcr_propose_with_assignee), 'pending',
  'a deletion CAN be proposed against a role that still has an active assignee (AC2)'
);

-- ---------------------------------------------------------------------------
-- Task 2: list_pending_role_approval_requests returns a live
-- active_assignee_count for this proposal.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'db100000-0000-0000-0000-000000000002';

create temporary table dcr_pending_list as
select * from public.list_pending_role_approval_requests(
  'db200000-0000-0000-0000-000000000001', 'dcr-school'
);

reset role;

select is(
  (
    select active_assignee_count from dcr_pending_list
    where id = (select approval_request_id from dcr_propose_with_assignee)
  ),
  1,
  'list_pending_role_approval_requests reports active_assignee_count = 1 for the pending delete proposal'
);

-- ---------------------------------------------------------------------------
-- Task 1: approving is BLOCKED while the active assignee remains - the role
-- stays untouched, the request stays pending.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'db100000-0000-0000-0000-000000000002';

select throws_ok(
  format(
    $$select public.resolve_role_template_change('db200000-0000-0000-0000-000000000001', 'dcr-school', %L, 'approve', gen_random_uuid())$$,
    (select approval_request_id from dcr_propose_with_assignee)
  ),
  'CUSTOM_ROLE_DELETE_HAS_ACTIVE_ASSIGNEES',
  'approving a delete proposal is blocked while the target role still has an active assignee (AC2)'
);

reset role;

select is(
  (select is_assignable from public.role_templates where id = 'db400000-0000-0000-0000-000000000001'),
  true,
  'the role stays is_assignable = true - the blocked approval attempt touched nothing'
);

select is(
  (select status from public.approval_requests where id = (select approval_request_id from dcr_propose_with_assignee)),
  'pending',
  'the approval request stays pending after the blocked attempt - not silently marked resolved'
);

-- ---------------------------------------------------------------------------
-- Reassign the staff member off the role, then retry - now it succeeds
-- (AC1's "no active assignments" case, reached via reassignment).
-- ---------------------------------------------------------------------------

update public.memberships
set status = 'revoked'
where user_profile_id = 'db300000-0000-0000-0000-000000000003'
  and role_template_id = 'db400000-0000-0000-0000-000000000001';

set local role authenticated;
set local "request.jwt.claim.sub" = 'db100000-0000-0000-0000-000000000002';

create temporary table dcr_resolve_after_reassign as
select * from public.resolve_role_template_change(
  'db200000-0000-0000-0000-000000000001', 'dcr-school',
  (select approval_request_id from dcr_propose_with_assignee), 'approve', gen_random_uuid()
);

reset role;

select is(
  (select status from dcr_resolve_after_reassign), 'approved',
  'once the staff member is reassigned (no more active assignees), the same delete proposal can be approved'
);

select is(
  (select is_assignable from public.role_templates where id = 'db400000-0000-0000-0000-000000000001'),
  false,
  'the role is soft-deleted (is_assignable = false) once approved with zero active assignees'
);

-- ---------------------------------------------------------------------------
-- AC1: a role with NO active assignees can be proposed and approved in one
-- straight line, no guard ever triggers.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'db100000-0000-0000-0000-000000000001';

create temporary table dcr_propose_no_assignee as
select * from public.propose_role_template_change(
  'db200000-0000-0000-0000-000000000001', 'dcr-school', 'delete', 'db400000-0000-0000-0000-000000000002',
  '{}'::jsonb, gen_random_uuid()
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'db100000-0000-0000-0000-000000000002';

create temporary table dcr_resolve_no_assignee as
select * from public.resolve_role_template_change(
  'db200000-0000-0000-0000-000000000001', 'dcr-school',
  (select approval_request_id from dcr_propose_no_assignee), 'approve', gen_random_uuid()
);

reset role;

select is(
  (select status from dcr_resolve_no_assignee), 'approved',
  'a role with zero active assignees is deleted and approved in one pass (AC1)'
);

select is(
  (select is_assignable from public.role_templates where id = 'db400000-0000-0000-0000-000000000002'),
  false,
  'that role is now soft-deleted'
);

-- ---------------------------------------------------------------------------
-- Rejecting a delete proposal is never blocked by the assignee guard, and
-- never touches the role, regardless of how many staff are assigned.
-- ---------------------------------------------------------------------------

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
values (gen_random_uuid(), 'db200000-0000-0000-0000-000000000001', 'db300000-0000-0000-0000-000000000003', 'db400000-0000-0000-0000-000000000003', 'active');

set local role authenticated;
set local "request.jwt.claim.sub" = 'db100000-0000-0000-0000-000000000001';

create temporary table dcr_propose_for_reject as
select * from public.propose_role_template_change(
  'db200000-0000-0000-0000-000000000001', 'dcr-school', 'delete', 'db400000-0000-0000-0000-000000000003',
  '{}'::jsonb, gen_random_uuid()
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'db100000-0000-0000-0000-000000000002';

create temporary table dcr_reject_with_assignee as
select * from public.resolve_role_template_change(
  'db200000-0000-0000-0000-000000000001', 'dcr-school',
  (select approval_request_id from dcr_propose_for_reject), 'reject', gen_random_uuid()
);

reset role;

select is(
  (select status from dcr_reject_with_assignee), 'rejected',
  'rejecting a delete proposal succeeds regardless of active assignees - the guard only applies to approve'
);

select is(
  (select is_assignable from public.role_templates where id = 'db400000-0000-0000-0000-000000000003'),
  true,
  'the rejected role stays untouched and live'
);

select * from finish();

rollback;
