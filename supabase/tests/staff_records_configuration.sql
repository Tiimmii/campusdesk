begin;

select plan(36);

-- ---------------------------------------------------------------------------
-- Catalog: permissions seeded.
-- ---------------------------------------------------------------------------
select ok(
  exists (select 1 from public.permissions where code = 'records.staff.read'),
  'records.staff.read permission is seeded'
);
select ok(
  exists (select 1 from public.permissions where code = 'records.staff.manage'),
  'records.staff.manage permission is seeded'
);

-- ---------------------------------------------------------------------------
-- Grants: staff RPCs and update_membership_assignment are authenticated-only.
-- ---------------------------------------------------------------------------
select ok(
  has_function_privilege('authenticated', 'public.create_staff_record(uuid,text,uuid,jsonb)', 'EXECUTE'),
  'authenticated can create staff records'
);
select ok(
  has_function_privilege('authenticated', 'public.update_staff_record(uuid,text,uuid,jsonb)', 'EXECUTE'),
  'authenticated can update staff records'
);
select ok(
  has_function_privilege('authenticated', 'public.archive_staff_record(uuid,text,uuid)', 'EXECUTE'),
  'authenticated can archive staff records'
);
select ok(
  has_function_privilege('authenticated', 'public.update_membership_assignment(uuid,text,uuid,uuid,jsonb)', 'EXECUTE'),
  'authenticated can update membership assignments'
);
select ok(
  not has_function_privilege('public', 'public.create_staff_record(uuid,text,uuid,jsonb)', 'EXECUTE'),
  'public cannot create staff records'
);
select ok(
  not has_function_privilege('anon', 'public.update_membership_assignment(uuid,text,uuid,uuid,jsonb)', 'EXECUTE'),
  'anon cannot update membership assignments'
);
select ok(
  not has_table_privilege('authenticated', 'public.staff', 'INSERT')
  and not has_table_privilege('authenticated', 'public.staff', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.staff', 'DELETE'),
  'authenticated has no direct insert/update/delete on staff - writes must go through the RPC'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('95000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'staff-admin@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('95000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'staff-teacher@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('95000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'staff-ict@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('95000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'staff-other-tenant-admin@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('95000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'staff-parent@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('95000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'staff-suspended-member@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('96000000-0000-0000-0000-000000000001', 'staff-records-school', 'Staff Records School', 'school', 'active'),
  ('96000000-0000-0000-0000-000000000002', 'staff-records-other-school', 'Staff Records Other School', 'school', 'active'),
  ('96000000-0000-0000-0000-000000000003', 'staff-records-suspended-school', 'Staff Records Suspended School', 'school', 'suspended');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id in (
    '96000000-0000-0000-0000-000000000001',
    '96000000-0000-0000-0000-000000000002'
  )
  and m.slug = 'records';

insert into public.academic_levels (id, tenant_id, name, sequence, status)
values ('98000000-0000-0000-0000-000000000001', '96000000-0000-0000-0000-000000000001', 'JSS 1', 1, 'active');

insert into public.departments (id, tenant_id, name, status)
values ('98000000-0000-0000-0000-000000000002', '96000000-0000-0000-0000-000000000001', 'Mathematics', 'active');

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('97000000-0000-0000-0000-000000000001', '95000000-0000-0000-0000-000000000001', 'staff-admin@example.test', 'Staff Admin', 'active'),
  ('97000000-0000-0000-0000-000000000002', '95000000-0000-0000-0000-000000000002', 'staff-teacher@example.test', 'Staff Teacher', 'active'),
  ('97000000-0000-0000-0000-000000000003', '95000000-0000-0000-0000-000000000003', 'staff-ict@example.test', 'Staff ICT', 'active'),
  ('97000000-0000-0000-0000-000000000004', '95000000-0000-0000-0000-000000000004', 'staff-other-tenant-admin@example.test', 'Other Tenant Admin', 'active'),
  ('97000000-0000-0000-0000-000000000005', '95000000-0000-0000-0000-000000000005', 'staff-parent@example.test', 'Staff Parent', 'active'),
  ('97000000-0000-0000-0000-000000000006', '95000000-0000-0000-0000-000000000006', 'staff-suspended-member@example.test', 'Staff Suspended Member', 'active');

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select '99000000-0000-0000-0000-000000000001', '96000000-0000-0000-0000-000000000001', '97000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select '99000000-0000-0000-0000-000000000002', '96000000-0000-0000-0000-000000000001', '97000000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select '99000000-0000-0000-0000-000000000003', '96000000-0000-0000-0000-000000000001', '97000000-0000-0000-0000-000000000003', rt.id, 'active'
from public.role_templates rt where rt.slug = 'ict_administrator';

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select '99000000-0000-0000-0000-000000000004', '96000000-0000-0000-0000-000000000002', '97000000-0000-0000-0000-000000000004', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select '99000000-0000-0000-0000-000000000005', '96000000-0000-0000-0000-000000000001', '97000000-0000-0000-0000-000000000005', rt.id, 'active'
from public.role_templates rt where rt.slug = 'parent_guardian';

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select '99000000-0000-0000-0000-000000000006', '96000000-0000-0000-0000-000000000001', '97000000-0000-0000-0000-000000000006', rt.id, 'suspended'
from public.role_templates rt where rt.slug = 'teacher';

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Unauthenticated caller.
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ select * from public.create_staff_record('96000000-0000-0000-0000-000000000001', 'staff-records-school', '99000000-0000-0000-0000-000000000002'::uuid, '{"job_title":"X"}'::jsonb) $$,
  'P0001',
  'STAFF_RECORD_PROFILE_REQUIRED',
  'an unauthenticated caller is rejected'
);

set local "request.jwt.claim.sub" = '95000000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- Create, atomic audit, duplicate rejection, not-a-staff-membership rejection.
-- ---------------------------------------------------------------------------
select id as teacher_staff_id from public.create_staff_record(
  '96000000-0000-0000-0000-000000000001', 'staff-records-school',
  '99000000-0000-0000-0000-000000000002'::uuid,
  '{"job_title":"Math Teacher","department_id":"98000000-0000-0000-0000-000000000002","hire_date":"2024-01-15"}'::jsonb
) \gset

select is(
  (
    select count(*)::integer from public.audit_events
    where entity_type = 'staff' and entity_id = :'teacher_staff_id'::uuid
      and action = 'records.staff.created'
  ),
  1,
  'staff record creation writes exactly one atomic audit event'
);

select throws_ok(
  $$
    select id from public.create_staff_record(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99000000-0000-0000-0000-000000000002'::uuid, '{"job_title":"Duplicate"}'::jsonb
    )
  $$,
  'P0001',
  'STAFF_RECORD_ALREADY_EXISTS',
  'a second staff employment record for the same membership is rejected'
);

select throws_ok(
  $$
    select id from public.create_staff_record(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99000000-0000-0000-0000-000000000005'::uuid, '{"job_title":"Not staff"}'::jsonb
    )
  $$,
  'P0001',
  'STAFF_RECORD_MEMBERSHIP_NOT_STAFF',
  'a parent_guardian role membership cannot have a staff employment record'
);

-- ---------------------------------------------------------------------------
-- Update / archive round-trip.
-- ---------------------------------------------------------------------------
select isnt(
  (
    select id from public.update_staff_record(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      :'teacher_staff_id'::uuid,
      '{"job_title":"Senior Math Teacher","employment_status":"active"}'::jsonb
    )
  ),
  null,
  'updating a staff record succeeds'
);

select is(
  (
    select count(*)::integer from public.audit_events
    where entity_type = 'staff' and entity_id = :'teacher_staff_id'::uuid
      and action = 'records.staff.updated'
  ),
  1,
  'staff record update writes exactly one atomic audit event'
);

select isnt(
  (
    select id from public.archive_staff_record(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school', :'teacher_staff_id'::uuid
    )
  ),
  null,
  'archiving (terminating) a staff record succeeds'
);

select is(
  (
    select count(*)::integer from public.audit_events
    where entity_type = 'staff' and entity_id = :'teacher_staff_id'::uuid
      and action = 'records.staff.status_changed'
  ),
  1,
  'staff record archive writes exactly one atomic audit event'
);

select throws_ok(
  $$
    select id from public.archive_staff_record(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      (select id from public.staff where tenant_id = '96000000-0000-0000-0000-000000000001')
    )
  $$,
  'P0001',
  'STAFF_RECORD_ALREADY_ARCHIVED',
  'archiving an already-terminated staff record is rejected'
);

select throws_ok(
  $$
    select id from public.update_staff_record(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99900000-0000-0000-0000-000000000099'::uuid, '{"job_title":"Missing"}'::jsonb
    )
  $$,
  'P0001',
  'STAFF_RECORD_NOT_FOUND',
  'updating a non-existent staff record is rejected'
);

-- ---------------------------------------------------------------------------
-- Suspended tenant.
-- ---------------------------------------------------------------------------
select throws_ok(
  $$
    select id from public.create_staff_record(
      '96000000-0000-0000-0000-000000000003', 'staff-records-suspended-school',
      '99000000-0000-0000-0000-000000000002'::uuid, '{"job_title":"Blocked"}'::jsonb
    )
  $$,
  'P0001',
  'STAFF_RECORD_TENANT_SUSPENDED',
  'a suspended tenant blocks staff record creation'
);

-- ---------------------------------------------------------------------------
-- Permission boundary: teacher has records.student.read/records.guardian.read
-- but no records.staff.* or membership.* permission at all (unlike
-- ict_administrator, which IS granted records.staff.manage/membership.manage
-- by default - unlocked, not denied - see the seed catalog's `locked` column;
-- teacher is the correct "genuinely denied" actor for this boundary).
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = '95000000-0000-0000-0000-000000000002';

select throws_ok(
  $$
    select id from public.create_staff_record(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99000000-0000-0000-0000-000000000003'::uuid, '{"job_title":"NoManage"}'::jsonb
    )
  $$,
  'P0001',
  'STAFF_RECORD_FORBIDDEN',
  'an actor without records.staff.manage cannot create a staff record'
);

select throws_ok(
  $$
    select id from public.update_membership_assignment(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99000000-0000-0000-0000-000000000003'::uuid,
      (select id from public.role_templates where slug = 'teacher'),
      '{}'::jsonb
    )
  $$,
  'P0001',
  'MEMBERSHIP_ASSIGNMENT_FORBIDDEN',
  'an actor without membership.manage cannot reassign role/scope'
);

-- ---------------------------------------------------------------------------
-- Cross-tenant isolation.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = '95000000-0000-0000-0000-000000000004';

select throws_ok(
  $$
    select id from public.create_staff_record(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99000000-0000-0000-0000-000000000003'::uuid, '{"job_title":"CrossTenant"}'::jsonb
    )
  $$,
  'P0001',
  'STAFF_RECORD_FORBIDDEN',
  'an administrator from another tenant cannot create this tenant''s staff records'
);

select is(
  (select count(*)::integer from public.staff where tenant_id = '96000000-0000-0000-0000-000000000001'),
  0,
  'an administrator from another tenant cannot read this tenant''s staff records (RLS tenant isolation)'
);

select throws_ok(
  $$
    select id from public.update_membership_assignment(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99000000-0000-0000-0000-000000000002'::uuid,
      (select id from public.role_templates where slug = 'teacher'),
      '{}'::jsonb
    )
  $$,
  'P0001',
  'MEMBERSHIP_ASSIGNMENT_FORBIDDEN',
  'an administrator from another tenant cannot reassign this tenant''s memberships'
);

-- ---------------------------------------------------------------------------
-- update_membership_assignment: happy path, self-lockout, invalid role/scope.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = '95000000-0000-0000-0000-000000000001';

select isnt(
  (
    select id from public.update_membership_assignment(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99000000-0000-0000-0000-000000000002'::uuid,
      (select id from public.role_templates where slug = 'teacher'),
      '{"academicLevelIds": ["98000000-0000-0000-0000-000000000001"]}'::jsonb
    )
  ),
  null,
  'an unrestricted administrator can reassign role and scope for an existing staff membership'
);

select is(
  (
    select count(*)::integer from public.audit_events
    where entity_type = 'membership'
      and entity_id = '99000000-0000-0000-0000-000000000002'::uuid
      and action = 'membership.updated'
  ),
  1,
  'membership assignment writes exactly one atomic audit event'
);

-- AC2 proof: the reassigned scope is immediately visible to a query gated
-- by has_student_scope for that same membership - no separate invalidation
-- step exists or is needed.
select id as jss1_student from public.create_student_record(
  '96000000-0000-0000-0000-000000000001', 'staff-records-school',
  '{"first_name":"In","last_name":"Scope","academic_level_id":"98000000-0000-0000-0000-000000000001"}'::jsonb
) \gset

set local "request.jwt.claim.sub" = '95000000-0000-0000-0000-000000000002';

select is(
  (select count(*)::integer from public.students where id = :'jss1_student'::uuid),
  1,
  'the reassigned scope is immediately enforced - the teacher can now see the JSS1 student with no separate invalidation step (AC2 proof)'
);

set local "request.jwt.claim.sub" = '95000000-0000-0000-0000-000000000001';

select throws_ok(
  $$
    select id from public.update_membership_assignment(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99000000-0000-0000-0000-000000000001'::uuid,
      (select id from public.role_templates where slug = 'school_administrator'),
      '{}'::jsonb
    )
  $$,
  'P0001',
  'MEMBERSHIP_ASSIGNMENT_SELF_FORBIDDEN',
  'an actor cannot reassign their own membership'
);

select throws_ok(
  $$
    select id from public.update_membership_assignment(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99000000-0000-0000-0000-000000000002'::uuid,
      (select id from public.role_templates where slug = 'parent_guardian'),
      '{}'::jsonb
    )
  $$,
  'P0001',
  'MEMBERSHIP_ASSIGNMENT_INVALID_ROLE',
  'assigning the parent_guardian role template through staff management is rejected'
);

select throws_ok(
  $$
    select id from public.update_membership_assignment(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99000000-0000-0000-0000-000000000002'::uuid,
      (select id from public.role_templates where slug = 'platform_super_admin'),
      '{}'::jsonb
    )
  $$,
  'P0001',
  'MEMBERSHIP_ASSIGNMENT_INVALID_ROLE',
  'assigning a platform-scoped role template to a school membership is rejected'
);

select throws_ok(
  $$
    select id from public.update_membership_assignment(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99000000-0000-0000-0000-000000000002'::uuid,
      (select id from public.role_templates where slug = 'teacher'),
      '{"unknownKey": ["x"]}'::jsonb
    )
  $$,
  'P0001',
  'MEMBERSHIP_ASSIGNMENT_INVALID_SCOPE',
  'an unrecognized scope key is rejected'
);

select throws_ok(
  $$
    select id from public.update_membership_assignment(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99000000-0000-0000-0000-000000000002'::uuid,
      (select id from public.role_templates where slug = 'teacher'),
      '{"academicLevelIds": ["00000000-0000-0000-0000-000000000000"]}'::jsonb
    )
  $$,
  'P0001',
  'MEMBERSHIP_ASSIGNMENT_INVALID_SCOPE',
  'an academic level id outside the tenant is rejected'
);

select throws_ok(
  $$
    select id from public.update_membership_assignment(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99000000-0000-0000-0000-000000000002'::uuid,
      (select id from public.role_templates where slug = 'teacher'),
      '{"academicLevelIds": []}'::jsonb
    )
  $$,
  'P0001',
  'MEMBERSHIP_ASSIGNMENT_INVALID_SCOPE',
  'an explicit empty academicLevelIds array is rejected - has_student_scope treats present-but-empty as fully restricted, not unrestricted; callers must omit the key entirely'
);

select throws_ok(
  $$
    select id from public.update_membership_assignment(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99000000-0000-0000-0000-000000000006'::uuid,
      (select id from public.role_templates where slug = 'teacher'),
      '{}'::jsonb
    )
  $$,
  'P0001',
  'MEMBERSHIP_ASSIGNMENT_TARGET_NOT_ACTIVE',
  'reassigning a suspended membership is rejected'
);

-- membership.manage is platform-tier, not module-gated.
update public.tenant_modules tm
set status = 'inactive'
from public.modules m
where tm.module_id = m.id
  and tm.tenant_id = '96000000-0000-0000-0000-000000000001'
  and m.slug = 'records';

select isnt(
  (
    select id from public.update_membership_assignment(
      '96000000-0000-0000-0000-000000000001', 'staff-records-school',
      '99000000-0000-0000-0000-000000000002'::uuid,
      (select id from public.role_templates where slug = 'teacher'),
      '{}'::jsonb
    )
  ),
  null,
  'update_membership_assignment keeps working even when the records module is disabled (platform-tier, not module-gated)'
);

reset role;

select * from finish();

rollback;
