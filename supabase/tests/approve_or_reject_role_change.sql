-- S16-2 (Epic 12, Story 12.2): Approve or reject a pending role change.
--
-- Fixtures: Tenant A (2 School Administrators admin_a1/admin_a2 + 1 ICT
-- Administrator ict_a3) and Tenant B (2 School Administrators admin_b1/
-- admin_b2), both with the custom_role_templates module active. Tenant A/B
-- both approve an identically-named "Exam Coordinator" proposal - the
-- regression test for this story's own reason for existing (Scope Decision
-- #3: role_templates.slug was globally unique before this story's migration
-- split it into per-system/per-tenant partial indexes).

begin;

select plan(30);

-- ---------------------------------------------------------------------------
-- Structural
-- ---------------------------------------------------------------------------

select has_function(
  'public', 'resolve_role_template_change',
  array['uuid', 'text', 'uuid', 'text', 'uuid'],
  'resolve_role_template_change RPC exists'
);

select ok(
  not has_function_privilege('anon', 'public.resolve_role_template_change(uuid,text,uuid,text,uuid)', 'EXECUTE'),
  'anon cannot execute resolve_role_template_change'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('d9f00000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'aorc-admin-a1@example.test', '', now(), now(), now(), '{}', '{}'),
  ('d9f00000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'aorc-admin-a2@example.test', '', now(), now(), now(), '{}', '{}'),
  ('d9f00000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'aorc-ict-a3@example.test', '', now(), now(), now(), '{}', '{}'),
  ('d9f00000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'aorc-admin-b1@example.test', '', now(), now(), now(), '{}', '{}'),
  ('d9f00000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'aorc-admin-b2@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('d9f10000-0000-0000-0000-000000000001', 'aorc-school-a', 'AORC School A', 'school', 'active'),
  ('d9f10000-0000-0000-0000-000000000002', 'aorc-school-b', 'AORC School B', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t, public.modules m
where t.id in ('d9f10000-0000-0000-0000-000000000001', 'd9f10000-0000-0000-0000-000000000002')
  and m.slug = 'custom_role_templates';

insert into public.user_profiles (id, auth_user_id, email, display_name, status) values
  ('d9f20000-0000-0000-0000-000000000001', 'd9f00000-0000-0000-0000-000000000001', 'aorc-admin-a1@example.test', 'AORC Admin A1', 'active'),
  ('d9f20000-0000-0000-0000-000000000002', 'd9f00000-0000-0000-0000-000000000002', 'aorc-admin-a2@example.test', 'AORC Admin A2', 'active'),
  ('d9f20000-0000-0000-0000-000000000003', 'd9f00000-0000-0000-0000-000000000003', 'aorc-ict-a3@example.test', 'AORC ICT A3', 'active'),
  ('d9f20000-0000-0000-0000-000000000004', 'd9f00000-0000-0000-0000-000000000004', 'aorc-admin-b1@example.test', 'AORC Admin B1', 'active'),
  ('d9f20000-0000-0000-0000-000000000005', 'd9f00000-0000-0000-0000-000000000005', 'aorc-admin-b2@example.test', 'AORC Admin B2', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'd9f10000-0000-0000-0000-000000000001'::uuid, 'd9f20000-0000-0000-0000-000000000001'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'd9f10000-0000-0000-0000-000000000001'::uuid, 'd9f20000-0000-0000-0000-000000000002'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'd9f10000-0000-0000-0000-000000000001'::uuid, 'd9f20000-0000-0000-0000-000000000003'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'ict_administrator'
union all
select 'd9f10000-0000-0000-0000-000000000002'::uuid, 'd9f20000-0000-0000-0000-000000000004'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'd9f10000-0000-0000-0000-000000000002'::uuid, 'd9f20000-0000-0000-0000-000000000005'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

-- ---------------------------------------------------------------------------
-- Flow 1 (AC1, Scope Decision #3): cross-tenant slug uniqueness. Tenant A
-- and Tenant B both propose+approve an identically-named "Exam Coordinator"
-- role - both must succeed with the SAME slug, in different tenants.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000001';

create temporary table aorc_propose_a1 as
select * from public.propose_role_template_change(
  'd9f10000-0000-0000-0000-000000000001', 'aorc-school-a', 'create', null,
  '{"name":"Exam Coordinator","permissionCodes":["records.student.read"],"clonedFromRoleId":null}'::jsonb,
  gen_random_uuid()
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000004';

create temporary table aorc_propose_b1 as
select * from public.propose_role_template_change(
  'd9f10000-0000-0000-0000-000000000002', 'aorc-school-b', 'create', null,
  '{"name":"Exam Coordinator","permissionCodes":["records.student.read"],"clonedFromRoleId":null}'::jsonb,
  gen_random_uuid()
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000002';

create temporary table aorc_resolve_a1 as
select * from public.resolve_role_template_change(
  'd9f10000-0000-0000-0000-000000000001', 'aorc-school-a',
  (select approval_request_id from aorc_propose_a1), 'approve', gen_random_uuid()
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000005';

create temporary table aorc_resolve_b1 as
select * from public.resolve_role_template_change(
  'd9f10000-0000-0000-0000-000000000002', 'aorc-school-b',
  (select approval_request_id from aorc_propose_b1), 'approve', gen_random_uuid()
);

reset role;

select is(
  (select status from aorc_resolve_a1), 'approved',
  'Tenant A''s "Exam Coordinator" proposal approves successfully'
);
select is(
  (select status from aorc_resolve_b1), 'approved',
  'Tenant B''s identically-named "Exam Coordinator" proposal ALSO approves successfully - no cross-tenant slug collision (Scope Decision #3)'
);
select is(
  (select slug from public.role_templates where id = (select role_template_id from aorc_resolve_a1)), 'exam_coordinator',
  'Tenant A''s new role got the plain slug'
);
select is(
  (select slug from public.role_templates where id = (select role_template_id from aorc_resolve_b1)), 'exam_coordinator',
  'Tenant B''s new role got the SAME plain slug - proves per-tenant, not global, uniqueness'
);
select is(
  (
    select count(*)::integer from public.role_template_permissions
    where role_template_id = (select role_template_id from aorc_resolve_a1)
      and granted = true
  ),
  1,
  'the materialized role has exactly the proposed permission granted'
);

-- ---------------------------------------------------------------------------
-- Flow 2: same-tenant slug collision gets a numeric suffix, not an error.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000001';

create temporary table aorc_propose_a2 as
select * from public.propose_role_template_change(
  'd9f10000-0000-0000-0000-000000000001', 'aorc-school-a', 'create', null,
  '{"name":"Exam  Coordinator!!","permissionCodes":["records.student.read"],"clonedFromRoleId":null}'::jsonb,
  gen_random_uuid()
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000002';

create temporary table aorc_resolve_a2 as
select * from public.resolve_role_template_change(
  'd9f10000-0000-0000-0000-000000000001', 'aorc-school-a',
  (select approval_request_id from aorc_propose_a2), 'approve', gen_random_uuid()
);

reset role;

select is(
  (select slug from public.role_templates where id = (select role_template_id from aorc_resolve_a2)), 'exam_coordinator_2',
  'a same-tenant slug collision after normalization gets a numeric suffix'
);

-- ---------------------------------------------------------------------------
-- Flow 3 (AC2): self-approval is blocked server-side, then a non-proposer
-- successfully approves the same request.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000001';

create temporary table aorc_propose_a3 as
select * from public.propose_role_template_change(
  'd9f10000-0000-0000-0000-000000000001', 'aorc-school-a', 'create', null,
  '{"name":"Self Approval Test","permissionCodes":["records.student.read"],"clonedFromRoleId":null}'::jsonb,
  gen_random_uuid()
);

select throws_ok(
  format(
    $$select public.resolve_role_template_change('d9f10000-0000-0000-0000-000000000001', 'aorc-school-a', %L, 'approve', gen_random_uuid())$$,
    (select approval_request_id from aorc_propose_a3)
  ),
  'CUSTOM_ROLE_SELF_APPROVAL_BLOCKED',
  'the proposer cannot approve their own request, even holding custom_role.manage (AC2)'
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000002';

create temporary table aorc_resolve_a3 as
select * from public.resolve_role_template_change(
  'd9f10000-0000-0000-0000-000000000001', 'aorc-school-a',
  (select approval_request_id from aorc_propose_a3), 'approve', gen_random_uuid()
);

reset role;

select is(
  (select status from aorc_resolve_a3), 'approved',
  'a non-proposer School Administrator can approve the same request'
);

-- ---------------------------------------------------------------------------
-- Flow 4 (AC3): rejection.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000001';

create temporary table aorc_propose_a4 as
select * from public.propose_role_template_change(
  'd9f10000-0000-0000-0000-000000000001', 'aorc-school-a', 'create', null,
  '{"name":"Reject Test","permissionCodes":["records.student.read"],"clonedFromRoleId":null}'::jsonb,
  gen_random_uuid()
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000002';

create temporary table aorc_resolve_a4 as
select * from public.resolve_role_template_change(
  'd9f10000-0000-0000-0000-000000000001', 'aorc-school-a',
  (select approval_request_id from aorc_propose_a4), 'reject', 'd9f40000-0000-0000-0000-000000000001'
);

reset role;

select is(
  (select status from aorc_resolve_a4), 'rejected',
  'a non-proposer School Administrator can reject a pending request (AC3)'
);
select is(
  (select role_template_id from aorc_resolve_a4), null::uuid,
  'a rejected request returns a null role_template_id - nothing was created'
);
select is(
  (
    select count(*)::integer from public.role_templates
    where slug like 'reject_test%'
  ),
  0,
  'rejecting a create proposal never creates a role_templates row (AC3)'
);

-- ---------------------------------------------------------------------------
-- Already-resolved / idempotency-replay behavior.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000002';

select throws_ok(
  format(
    $$select public.resolve_role_template_change('d9f10000-0000-0000-0000-000000000001', 'aorc-school-a', %L, 'approve', gen_random_uuid())$$,
    (select approval_request_id from aorc_propose_a4)
  ),
  'CUSTOM_ROLE_APPROVAL_NOT_PENDING',
  'resolving an already-resolved request with a NEW idempotency key is rejected'
);

create temporary table aorc_resolve_a4_replay as
select * from public.resolve_role_template_change(
  'd9f10000-0000-0000-0000-000000000001', 'aorc-school-a',
  (select approval_request_id from aorc_propose_a4), 'reject', 'd9f40000-0000-0000-0000-000000000001'
);

reset role;

select is(
  (select status from aorc_resolve_a4_replay), 'rejected',
  'replaying the exact same idempotency key against an already-resolved request returns the same outcome, not an error'
);

select throws_ok(
  $$select public.resolve_role_template_change('d9f10000-0000-0000-0000-000000000001', 'aorc-school-a', gen_random_uuid(), 'approve', gen_random_uuid())$$,
  'CUSTOM_ROLE_APPROVAL_NOT_FOUND',
  'resolving a bogus/nonexistent approval_request_id is rejected'
);

-- ---------------------------------------------------------------------------
-- Permission gate: an ict_administrator cannot resolve any request.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000003';

select throws_ok(
  $$select public.resolve_role_template_change('d9f10000-0000-0000-0000-000000000001', 'aorc-school-a', gen_random_uuid(), 'approve', gen_random_uuid())$$,
  'CUSTOM_ROLE_FORBIDDEN',
  'an ict_administrator (module active, no custom_role.manage) cannot resolve a request'
);

reset role;

-- ---------------------------------------------------------------------------
-- AC1/AC4-adjacent: audit trail records both administrators, and
-- notifications reach only the proposer, on both outcomes.
-- ---------------------------------------------------------------------------

select is(
  (
    select count(*)::integer from public.audit_events
    where action = 'role_template.change_approved'
      and entity_id = (select approval_request_id from aorc_propose_a1)
      and (data->>'proposed_by')::uuid = 'd9f20000-0000-0000-0000-000000000001'
      and (data->>'resolved_by')::uuid = 'd9f20000-0000-0000-0000-000000000002'
  ),
  1,
  'the approval audit event records both the proposer and the resolver (AC1)'
);

select is(
  (
    select count(*)::integer from public.notifications
    where category = 'role_approval'
      and related_entity_id = (select approval_request_id from aorc_propose_a1)
      and recipient_profile_id = 'd9f20000-0000-0000-0000-000000000001'
      and title = 'Your custom role proposal was approved'
  ),
  1,
  'the proposer is notified their proposal was approved'
);
-- admin_a2 already has ONE notification for this entity_id from propose
-- time (they're the "other active School Administrator" Story 12.1's own
-- propose_role_template_change notifies) - the precise check for "the
-- resolver isn't notified of their own resolution" filters by the
-- resolve-specific title, not a bare count, so it isn't confused by that
-- pre-existing propose-time row.
select is(
  (
    select count(*)::integer from public.notifications
    where category = 'role_approval'
      and related_entity_id = (select approval_request_id from aorc_propose_a1)
      and recipient_profile_id = 'd9f20000-0000-0000-0000-000000000002'
      and title = 'Your custom role proposal was approved'
  ),
  0,
  'the resolving admin is not notified of their own resolution'
);

select is(
  (
    select count(*)::integer from public.notifications
    where category = 'role_approval'
      and related_entity_id = (select approval_request_id from aorc_propose_a4)
      and recipient_profile_id = 'd9f20000-0000-0000-0000-000000000001'
      and title = 'Your custom role proposal was rejected'
  ),
  1,
  'the proposer is notified their proposal was rejected'
);

-- ---------------------------------------------------------------------------
-- 'edit'/'delete' action-dispatch branches exist and are reachable via a
-- directly-inserted fixture row (no UI/propose path exists for them yet -
-- Stories 12.3/12.4).
-- ---------------------------------------------------------------------------

insert into public.approval_requests (id, tenant_id, entity_type, entity_id, action, proposed_state, proposed_by, idempotency_key)
values (
  'd9f50000-0000-0000-0000-000000000001', 'd9f10000-0000-0000-0000-000000000001', 'role_template',
  (select role_template_id from aorc_resolve_a1), 'edit',
  '{"permissionCodes":["records.guardian.read"]}'::jsonb,
  'd9f20000-0000-0000-0000-000000000001', gen_random_uuid()
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000002';

create temporary table aorc_resolve_edit as
select * from public.resolve_role_template_change(
  'd9f10000-0000-0000-0000-000000000001', 'aorc-school-a',
  'd9f50000-0000-0000-0000-000000000001', 'approve', gen_random_uuid()
);

reset role;

select is(
  (
    select count(*)::integer from public.role_template_permissions
    where role_template_id = (select role_template_id from aorc_resolve_a1)
      and granted = true
  ),
  1,
  'an approved edit replaces the live role''s permission set with the proposed one'
);
select is(
  (
    select p.code from public.role_template_permissions rtp
    join public.permissions p on p.id = rtp.permission_id
    where rtp.role_template_id = (select role_template_id from aorc_resolve_a1)
  ),
  'records.guardian.read',
  'the edited role now carries the newly-proposed permission, not the original one'
);

insert into public.approval_requests (id, tenant_id, entity_type, entity_id, action, proposed_state, proposed_by, idempotency_key)
values (
  'd9f50000-0000-0000-0000-000000000002', 'd9f10000-0000-0000-0000-000000000001', 'role_template',
  (select role_template_id from aorc_resolve_a2), 'delete',
  '{}'::jsonb,
  'd9f20000-0000-0000-0000-000000000001', gen_random_uuid()
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000002';

select public.resolve_role_template_change(
  'd9f10000-0000-0000-0000-000000000001', 'aorc-school-a',
  'd9f50000-0000-0000-0000-000000000002', 'approve', gen_random_uuid()
);

reset role;

select is(
  (select is_assignable from public.role_templates where id = (select role_template_id from aorc_resolve_a2)),
  false,
  'an approved delete soft-deletes the role (is_assignable = false)'
);

-- ---------------------------------------------------------------------------
-- Code review fixes: entity_id backfill, decision-mismatch replay rejection,
-- duplicate-code dedup, and edit/delete tenant-scoping.
-- ---------------------------------------------------------------------------

select is(
  (select entity_id from public.approval_requests where id = (select approval_request_id from aorc_propose_a1)),
  (select role_template_id from aorc_resolve_a1),
  'an approved create backfills approval_requests.entity_id with the new role''s id'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000001';

create temporary table aorc_propose_a5 as
select * from public.propose_role_template_change(
  'd9f10000-0000-0000-0000-000000000001', 'aorc-school-a', 'create', null,
  '{"name":"Decision Mismatch Test","permissionCodes":["records.student.read"],"clonedFromRoleId":null}'::jsonb,
  gen_random_uuid()
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000002';

select * from public.resolve_role_template_change(
  'd9f10000-0000-0000-0000-000000000001', 'aorc-school-a',
  (select approval_request_id from aorc_propose_a5), 'approve', 'd9f40000-0000-0000-0000-000000000002'
);

select throws_ok(
  format(
    $$select public.resolve_role_template_change('d9f10000-0000-0000-0000-000000000001', 'aorc-school-a', %L, 'reject', 'd9f40000-0000-0000-0000-000000000002')$$,
    (select approval_request_id from aorc_propose_a5)
  ),
  'CUSTOM_ROLE_IDEMPOTENCY_KEY_REUSED',
  'replaying an approve''s idempotency key against a reject decision is rejected, not silently returned as the stale approved outcome'
);

reset role;

-- Duplicate code in the same proposal - propose_role_template_change only
-- validates each code EXISTS, not that the array is duplicate-free.
set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000001';

create temporary table aorc_propose_a6 as
select * from public.propose_role_template_change(
  'd9f10000-0000-0000-0000-000000000001', 'aorc-school-a', 'create', null,
  '{"name":"Duplicate Code Test","permissionCodes":["records.student.read","records.student.read"],"clonedFromRoleId":null}'::jsonb,
  gen_random_uuid()
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000002';

create temporary table aorc_resolve_a6 as
select * from public.resolve_role_template_change(
  'd9f10000-0000-0000-0000-000000000001', 'aorc-school-a',
  (select approval_request_id from aorc_propose_a6), 'approve', gen_random_uuid()
);

reset role;

select is(
  (select status from aorc_resolve_a6), 'approved',
  'a proposal with a duplicate permission code approves without error, not a raw unique_violation crash'
);
select is(
  (
    select count(*)::integer from public.role_template_permissions
    where role_template_id = (select role_template_id from aorc_resolve_a6)
  ),
  1,
  'the duplicate code contributes exactly one role_template_permissions row, not two'
);

-- edit/delete tenant-scoping: a hand-crafted approval targeting a SYSTEM
-- template (tenant_id is null) must be rejected, not silently mutate it.
insert into public.approval_requests (id, tenant_id, entity_type, entity_id, action, proposed_state, proposed_by, idempotency_key)
select 'd9f50000-0000-0000-0000-000000000003', 'd9f10000-0000-0000-0000-000000000001', 'role_template',
  rt.id, 'delete', '{}'::jsonb, 'd9f20000-0000-0000-0000-000000000001', gen_random_uuid()
from public.role_templates rt where rt.slug = 'school_administrator';

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9f00000-0000-0000-0000-000000000002';

select throws_ok(
  $$select public.resolve_role_template_change('d9f10000-0000-0000-0000-000000000001', 'aorc-school-a', 'd9f50000-0000-0000-0000-000000000003', 'approve', gen_random_uuid())$$,
  'CUSTOM_ROLE_APPROVAL_TARGET_NOT_FOUND',
  'approving a delete that targets a system template (tenant_id is null) is rejected, not silently applied'
);

reset role;

select is(
  (select is_assignable from public.role_templates where slug = 'school_administrator'),
  true,
  'the system school_administrator template was left completely untouched'
);

select * from finish();

rollback;
