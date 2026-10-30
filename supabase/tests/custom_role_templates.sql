-- S16-1 (Epic 12, Story 12.1): Create a custom role (from scratch or clone).
--
-- This story only ever produces a PENDING approval_requests row - it never
-- materializes a live role_templates row (that's Story 12.2). Fixtures:
-- Tenant A has the module active and 2 School Administrators (the success
-- path, plus an ict_administrator to prove the permission gate). Tenant B
-- has the module active but only 1 School Administrator (AC2). Tenant C has
-- the module inactive (module gate).

begin;

select plan(27);

-- ---------------------------------------------------------------------------
-- Structural
-- ---------------------------------------------------------------------------

select has_function(
  'public', 'propose_role_template_change',
  array['uuid', 'text', 'text', 'uuid', 'jsonb', 'uuid'],
  'propose_role_template_change RPC exists'
);
select has_function(
  'public', 'list_pending_role_approval_requests',
  array['uuid', 'text'],
  'list_pending_role_approval_requests RPC exists'
);
select has_function(
  'public', 'count_active_school_administrators',
  array['uuid', 'text'],
  'count_active_school_administrators RPC exists'
);

select ok(
  not has_function_privilege('anon', 'public.propose_role_template_change(uuid,text,text,uuid,jsonb,uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.list_pending_role_approval_requests(uuid,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.count_active_school_administrators(uuid,text)', 'EXECUTE'),
  'anon cannot execute any of the three RPCs'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('d9e00000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'crt-admin1@example.test', '', now(), now(), now(), '{}', '{}'),
  ('d9e00000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'crt-admin2@example.test', '', now(), now(), now(), '{}', '{}'),
  ('d9e00000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'crt-ict1@example.test', '', now(), now(), now(), '{}', '{}'),
  ('d9e00000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'crt-adminb@example.test', '', now(), now(), now(), '{}', '{}'),
  ('d9e00000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'crt-adminc1@example.test', '', now(), now(), now(), '{}', '{}'),
  ('d9e00000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'crt-adminc2@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('d9e10000-0000-0000-0000-000000000001', 'crt-school-a', 'CRT School A', 'school', 'active'),
  ('d9e10000-0000-0000-0000-000000000002', 'crt-school-b', 'CRT School B', 'school', 'active'),
  ('d9e10000-0000-0000-0000-000000000003', 'crt-school-c', 'CRT School C', 'school', 'active');

-- Tenant A and B: module active. Tenant C: module deliberately NOT
-- activated (module gate).
insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t, public.modules m
where t.id in ('d9e10000-0000-0000-0000-000000000001', 'd9e10000-0000-0000-0000-000000000002')
  and m.slug = 'custom_role_templates';

insert into public.user_profiles (id, auth_user_id, email, display_name, status) values
  ('d9e20000-0000-0000-0000-000000000001', 'd9e00000-0000-0000-0000-000000000001', 'crt-admin1@example.test', 'CRT Admin One', 'active'),
  ('d9e20000-0000-0000-0000-000000000002', 'd9e00000-0000-0000-0000-000000000002', 'crt-admin2@example.test', 'CRT Admin Two', 'active'),
  ('d9e20000-0000-0000-0000-000000000003', 'd9e00000-0000-0000-0000-000000000003', 'crt-ict1@example.test', 'CRT ICT One', 'active'),
  ('d9e20000-0000-0000-0000-000000000004', 'd9e00000-0000-0000-0000-000000000004', 'crt-adminb@example.test', 'CRT Admin B', 'active'),
  ('d9e20000-0000-0000-0000-000000000005', 'd9e00000-0000-0000-0000-000000000005', 'crt-adminc1@example.test', 'CRT Admin C1', 'active'),
  ('d9e20000-0000-0000-0000-000000000006', 'd9e00000-0000-0000-0000-000000000006', 'crt-adminc2@example.test', 'CRT Admin C2', 'active');

-- Tenant A: 2 School Administrators + 1 ICT Administrator (module active).
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'd9e10000-0000-0000-0000-000000000001'::uuid, 'd9e20000-0000-0000-0000-000000000001'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'd9e10000-0000-0000-0000-000000000001'::uuid, 'd9e20000-0000-0000-0000-000000000002'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'd9e10000-0000-0000-0000-000000000001'::uuid, 'd9e20000-0000-0000-0000-000000000003'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'ict_administrator';

-- Tenant B: exactly 1 School Administrator (module active) - AC2.
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'd9e10000-0000-0000-0000-000000000002'::uuid, 'd9e20000-0000-0000-0000-000000000004'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

-- Tenant C: 2 School Administrators but the module is inactive.
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'd9e10000-0000-0000-0000-000000000003'::uuid, 'd9e20000-0000-0000-0000-000000000005'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'd9e10000-0000-0000-0000-000000000003'::uuid, 'd9e20000-0000-0000-0000-000000000006'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

-- ---------------------------------------------------------------------------
-- Module gate (tenant C, module inactive).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9e00000-0000-0000-0000-000000000005';

select throws_ok(
  $$select public.propose_role_template_change(
    'd9e10000-0000-0000-0000-000000000003', 'crt-school-c', 'create', null,
    '{"name":"Custom"}'::jsonb, gen_random_uuid()
  )$$,
  'CUSTOM_ROLE_MODULE_DISABLED',
  'a module-inactive tenant is rejected before anything else'
);

reset role;

-- ---------------------------------------------------------------------------
-- Permission gate (tenant A, ict_administrator - module active).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9e00000-0000-0000-0000-000000000003';

select throws_ok(
  $$select public.propose_role_template_change(
    'd9e10000-0000-0000-0000-000000000001', 'crt-school-a', 'create', null,
    '{"name":"Custom"}'::jsonb, gen_random_uuid()
  )$$,
  'CUSTOM_ROLE_FORBIDDEN',
  'an ict_administrator (module active, no custom_role.manage) is rejected'
);

reset role;

-- ---------------------------------------------------------------------------
-- AC2: single-School-Administrator tenant is blocked.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9e00000-0000-0000-0000-000000000004';

select throws_ok(
  $$select public.propose_role_template_change(
    'd9e10000-0000-0000-0000-000000000002', 'crt-school-b', 'create', null,
    '{"name":"Custom"}'::jsonb, gen_random_uuid()
  )$$,
  'CUSTOM_ROLE_INSUFFICIENT_ADMINS',
  'a school with only one School Administrator is blocked (AC2)'
);

reset role;

-- ---------------------------------------------------------------------------
-- AC1: a 2-admin tenant succeeds - exactly one pending approval_requests
-- row, no role_templates row.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9e00000-0000-0000-0000-000000000001';

create temporary table crt_propose_1 as
select * from public.propose_role_template_change(
  'd9e10000-0000-0000-0000-000000000001', 'crt-school-a', 'create', null,
  '{"name":"Exam Coordinator","permissionCodes":["records.student.read"],"clonedFromRoleId":null}'::jsonb,
  'd9e40000-0000-0000-0000-000000000001'
);

reset role;

select is(
  (select status from crt_propose_1),
  'pending',
  'a fresh proposal from a 2-admin tenant returns status = pending'
);

select is(
  (
    select count(*)::integer from public.approval_requests
    where tenant_id = 'd9e10000-0000-0000-0000-000000000001'
  ),
  1,
  'exactly one approval_requests row was created'
);

select is(
  (
    select status from public.approval_requests
    where id = (select approval_request_id from crt_propose_1)
  ),
  'pending',
  'the created row has status = pending'
);

select is(
  (
    select count(*)::integer from public.role_templates
    where tenant_id = 'd9e10000-0000-0000-0000-000000000001'
  ),
  0,
  'no role_templates row was created - this story only ever proposes (AC1)'
);

-- ---------------------------------------------------------------------------
-- Code review fixes: p_action IN ('edit','delete') entity_id validation
-- (previously untested - this RPC is explicitly built for Stories 12.3/12.4
-- to reuse for those actions), plus the payload-validation added during
-- review (blank name / unknown permission code rejected before insert).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9e00000-0000-0000-0000-000000000001';

select throws_ok(
  $$select public.propose_role_template_change(
    'd9e10000-0000-0000-0000-000000000001', 'crt-school-a', 'edit', null,
    '{"permissionCodes":["records.student.read"]}'::jsonb, gen_random_uuid()
  )$$,
  'CUSTOM_ROLE_INVALID_ACTION',
  'p_action = edit with a null entity_id is rejected - edit must reference an existing entity'
);

select throws_ok(
  $$select public.propose_role_template_change(
    'd9e10000-0000-0000-0000-000000000001', 'crt-school-a', 'delete', null,
    '{}'::jsonb, gen_random_uuid()
  )$$,
  'CUSTOM_ROLE_INVALID_ACTION',
  'p_action = delete with a null entity_id is rejected'
);

reset role;

-- S16-3 (Story 12.3) hardened propose_role_template_change to require a
-- real, tenant-owned, non-system role_templates row for edit/delete - a
-- direct fixture insert stands in for "an already-approved custom role"
-- (Story 12.1 itself never materializes one; that's Story 12.2's job).
-- role_templates has no direct-insert RLS policy (RPC-only by convention),
-- so this fixture insert must run outside `authenticated`.
insert into public.role_templates (id, slug, display_name, template_scope, is_system_template, is_assignable, tenant_id)
values (
  'd9e60000-0000-0000-0000-000000000001', 'crt_fixture_editable_role', 'CRT Fixture Editable Role', 'tenant',
  false, true, 'd9e10000-0000-0000-0000-000000000001'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9e00000-0000-0000-0000-000000000001';

create temporary table crt_propose_edit as
select * from public.propose_role_template_change(
  'd9e10000-0000-0000-0000-000000000001', 'crt-school-a', 'edit', 'd9e60000-0000-0000-0000-000000000001',
  '{"permissionCodes":["records.student.read"]}'::jsonb, gen_random_uuid()
);

select is(
  (select status from crt_propose_edit),
  'pending',
  'p_action = edit with a non-null entity_id succeeds - the generic RPC is genuinely reusable, not create-only'
);

select throws_ok(
  $$select public.propose_role_template_change(
    'd9e10000-0000-0000-0000-000000000001', 'crt-school-a', 'create', null,
    '{"name":"   "}'::jsonb, gen_random_uuid()
  )$$,
  'CUSTOM_ROLE_INVALID_NAME',
  'a blank/whitespace-only name is rejected before insert'
);

select throws_ok(
  $$select public.propose_role_template_change(
    'd9e10000-0000-0000-0000-000000000001', 'crt-school-a', 'create', null,
    '{"name":"Custom","permissionCodes":["not.a.real.permission"]}'::jsonb, gen_random_uuid()
  )$$,
  'CUSTOM_ROLE_UNKNOWN_PERMISSION_CODE',
  'a fabricated/unknown permission code is rejected before insert'
);

reset role;

-- ---------------------------------------------------------------------------
-- Idempotency-key replay.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9e00000-0000-0000-0000-000000000001';

create temporary table crt_propose_1_replay as
select * from public.propose_role_template_change(
  'd9e10000-0000-0000-0000-000000000001', 'crt-school-a', 'create', null,
  '{"name":"Exam Coordinator","permissionCodes":["records.student.read"],"clonedFromRoleId":null}'::jsonb,
  'd9e40000-0000-0000-0000-000000000001'
);

reset role;

select is(
  (select approval_request_id from crt_propose_1_replay),
  (select approval_request_id from crt_propose_1),
  'an exact-key replay with the identical payload returns the same row, not a new one'
);

select is(
  (
    select count(*)::integer from public.approval_requests
    where tenant_id = 'd9e10000-0000-0000-0000-000000000001'
  ),
  2,
  -- 2, not 1: the original 'create' proposal plus the 'edit' proposal from
  -- the edit/delete coverage block above - the replay itself added nothing.
  'the exact-key replay did not create a second row for the create proposal'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9e00000-0000-0000-0000-000000000001';

select throws_ok(
  $$select public.propose_role_template_change(
    'd9e10000-0000-0000-0000-000000000001', 'crt-school-a', 'create', null,
    '{"name":"Different Name"}'::jsonb, 'd9e40000-0000-0000-0000-000000000001'
  )$$,
  'CUSTOM_ROLE_IDEMPOTENCY_KEY_REUSED',
  'reusing the same key with a different proposed_state is rejected'
);

reset role;

-- ---------------------------------------------------------------------------
-- AC3/AC4: pending-list scoping + notifications (proposer excluded).
-- ---------------------------------------------------------------------------

select is(
  (
    select count(*)::integer from public.notifications
    where category = 'role_approval'
      and related_entity_id = (select approval_request_id from crt_propose_1)
      and recipient_profile_id = 'd9e20000-0000-0000-0000-000000000002'
  ),
  1,
  'the OTHER active School Administrator (admin2) was notified'
);

select is(
  (
    select count(*)::integer from public.notifications
    where category = 'role_approval'
      and related_entity_id = (select approval_request_id from crt_propose_1)
      and recipient_profile_id = 'd9e20000-0000-0000-0000-000000000001'
  ),
  0,
  'the proposer themself (admin1) was not notified'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9e00000-0000-0000-0000-000000000002';

select is(
  (
    select count(*)::integer from public.list_pending_role_approval_requests(
      'd9e10000-0000-0000-0000-000000000001', 'crt-school-a'
    )
  ),
  2,
  -- 2, not 1: the original 'create' proposal plus the 'edit' proposal from
  -- the edit/delete coverage block above.
  'list_pending_role_approval_requests returns both pending proposals for tenant A'
);

select is(
  (select public.count_active_school_administrators('d9e10000-0000-0000-0000-000000000001', 'crt-school-a')),
  2,
  'count_active_school_administrators reports 2 for tenant A (used to proactively gate the UI entry point)'
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9e00000-0000-0000-0000-000000000004';

select is(
  (
    select count(*)::integer from public.list_pending_role_approval_requests(
      'd9e10000-0000-0000-0000-000000000002', 'crt-school-b'
    )
  ),
  0,
  'a different tenant (B) sees zero pending proposals - tenant isolation'
);

reset role;

-- ---------------------------------------------------------------------------
-- RLS: the tightened role_templates_select_authenticated_catalog policy
-- (Scope Decision #4) - a tenant-owned custom row is invisible cross-tenant.
-- ---------------------------------------------------------------------------

insert into public.role_templates (id, slug, display_name, description, template_scope, is_system_template, is_assignable, tenant_id)
values (
  'd9e50000-0000-0000-0000-000000000001', 'crt_school_b_custom_role', 'School B Custom Role', 'Fixture-only row.',
  'tenant', false, false, 'd9e10000-0000-0000-0000-000000000002'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9e00000-0000-0000-0000-000000000001';

select is(
  (
    select count(*)::integer from public.role_templates
    where id = 'd9e50000-0000-0000-0000-000000000001'
  ),
  0,
  'a tenant A member cannot see tenant B''s custom role_templates row'
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9e00000-0000-0000-0000-000000000004';

select is(
  (
    select count(*)::integer from public.role_templates
    where id = 'd9e50000-0000-0000-0000-000000000001'
  ),
  1,
  'a tenant B member (its own custom role) can see it'
);

reset role;

select is(
  (
    select count(*)::integer from public.role_templates
    where tenant_id is null
  ) > 0,
  true,
  'system-shared role templates (tenant_id is null) remain visible - the RLS tightening did not touch them'
);

select * from finish();

rollback;
