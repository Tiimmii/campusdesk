begin;

select plan(45);

-- ---------------------------------------------------------------------------
-- Catalog: the 'records' module de-placeholdered, permissions seeded.
-- ---------------------------------------------------------------------------
select ok(
  (select not is_future_domain from public.modules where slug = 'records'),
  'the records module is no longer a future/placeholder domain'
);

select ok(
  exists (select 1 from public.permissions where code = 'records.student.read'),
  'records.student.read permission is seeded'
);
select ok(
  exists (select 1 from public.permissions where code = 'records.student.manage'),
  'records.student.manage permission is seeded'
);
select ok(
  exists (
    select 1
    from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'hod'
      and p.code = 'records.student.read'
      and rtp.granted = true
  ),
  'the hod role template is granted records.student.read'
);

-- ---------------------------------------------------------------------------
-- Grants: all three RPCs are authenticated-only, never public/anon.
-- ---------------------------------------------------------------------------
select ok(
  has_function_privilege('authenticated', 'public.create_student_record(uuid,text,jsonb)', 'EXECUTE'),
  'authenticated can create student records'
);
select ok(
  not has_function_privilege('public', 'public.create_student_record(uuid,text,jsonb)', 'EXECUTE'),
  'public cannot create student records'
);
select ok(
  not has_function_privilege('anon', 'public.create_student_record(uuid,text,jsonb)', 'EXECUTE'),
  'anon cannot create student records'
);
select ok(
  has_function_privilege('authenticated', 'public.update_student_record(uuid,text,uuid,jsonb)', 'EXECUTE'),
  'authenticated can update student records'
);
select ok(
  has_function_privilege('authenticated', 'public.archive_student_record(uuid,text,uuid)', 'EXECUTE'),
  'authenticated can archive student records'
);
select ok(
  not has_table_privilege('authenticated', 'public.students', 'INSERT'),
  'authenticated has no direct insert on students - writes must go through the RPC'
);
select ok(
  not has_table_privilege('authenticated', 'public.students', 'UPDATE'),
  'authenticated has no direct update on students - writes must go through the RPC'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('71000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'student-admin@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('71000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'student-teacher-scoped@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('71000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'student-teacher-nomanage@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('71000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'student-other-tenant-admin@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('71000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'student-ict-scoped@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('71000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'student-hod-scoped@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('72000000-0000-0000-0000-000000000001', 'student-records-school', 'Student Records School', 'school', 'active'),
  ('72000000-0000-0000-0000-000000000002', 'student-records-other-school', 'Student Records Other School', 'school', 'active'),
  ('72000000-0000-0000-0000-000000000003', 'student-records-suspended-school', 'Student Records Suspended School', 'school', 'suspended');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id in (
    '72000000-0000-0000-0000-000000000001',
    '72000000-0000-0000-0000-000000000002'
  )
  and m.slug = 'records';

insert into public.academic_levels (id, tenant_id, name, sequence, status)
values
  ('74000000-0000-0000-0000-000000000001', '72000000-0000-0000-0000-000000000001', 'JSS 1', 1, 'active'),
  ('74000000-0000-0000-0000-000000000002', '72000000-0000-0000-0000-000000000001', 'JSS 2', 2, 'active'),
  ('74000000-0000-0000-0000-000000000003', '72000000-0000-0000-0000-000000000001', 'Archived Level', 3, 'archived'),
  ('74000000-0000-0000-0000-000000000004', '72000000-0000-0000-0000-000000000002', 'Other Tenant Level', 1, 'active');

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('73000000-0000-0000-0000-000000000001', '71000000-0000-0000-0000-000000000001', 'student-admin@example.test', 'Student Admin', 'active'),
  ('73000000-0000-0000-0000-000000000002', '71000000-0000-0000-0000-000000000002', 'student-teacher-scoped@example.test', 'Scoped Teacher', 'active'),
  ('73000000-0000-0000-0000-000000000003', '71000000-0000-0000-0000-000000000003', 'student-teacher-nomanage@example.test', 'No Manage Teacher', 'active'),
  ('73000000-0000-0000-0000-000000000004', '71000000-0000-0000-0000-000000000004', 'student-other-tenant-admin@example.test', 'Other Tenant Admin', 'active'),
  ('73000000-0000-0000-0000-000000000005', '71000000-0000-0000-0000-000000000005', 'student-ict-scoped@example.test', 'Scoped ICT Admin', 'active'),
  ('73000000-0000-0000-0000-000000000006', '71000000-0000-0000-0000-000000000006', 'student-hod-scoped@example.test', 'Scoped HOD', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '72000000-0000-0000-0000-000000000001', '73000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

-- Teacher scoped to JSS 1 only.
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select '72000000-0000-0000-0000-000000000001', '73000000-0000-0000-0000-000000000002', rt.id, 'active', '{"academicLevelIds": ["74000000-0000-0000-0000-000000000001"]}'::jsonb
from public.role_templates rt where rt.slug = 'teacher';

-- Teacher with the default empty scope: should not become unrestricted.
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '72000000-0000-0000-0000-000000000001', '73000000-0000-0000-0000-000000000003', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '72000000-0000-0000-0000-000000000002', '73000000-0000-0000-0000-000000000004', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

-- ICT admin (has records.student.manage, unlike teacher) scoped to JSS 1 only.
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select '72000000-0000-0000-0000-000000000001', '73000000-0000-0000-0000-000000000005', rt.id, 'active', '{"academicLevelIds": ["74000000-0000-0000-0000-000000000001"]}'::jsonb
from public.role_templates rt where rt.slug = 'ict_administrator';

-- HOD scoped to JSS 1 only - same read-only shape as teacher, distinct role template.
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select '72000000-0000-0000-0000-000000000001', '73000000-0000-0000-0000-000000000006', rt.id, 'active', '{"academicLevelIds": ["74000000-0000-0000-0000-000000000001"]}'::jsonb
from public.role_templates rt where rt.slug = 'hod';

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Unauthenticated caller.
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ select * from public.create_student_record('72000000-0000-0000-0000-000000000001', 'student-records-school', '{"first_name":"X","last_name":"Y"}'::jsonb) $$,
  'P0001',
  'STUDENT_RECORD_PROFILE_REQUIRED',
  'an unauthenticated caller is rejected'
);

set local "request.jwt.claim.sub" = '71000000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- Valid creation, atomic audit, and duplicate admission_number handling.
-- ---------------------------------------------------------------------------
select isnt(
  (
    select id
    from public.create_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      '{"first_name":"Ada","last_name":"Lovelace","admission_number":"S001","academic_level_id":"74000000-0000-0000-0000-000000000002"}'::jsonb
    )
  ),
  null,
  'School Administrator creates a student record through the RPC'
);

select is(
  (select count(*)::integer from public.students where tenant_id = '72000000-0000-0000-0000-000000000001' and admission_number = 'S001'),
  1,
  'the created student is persisted and readable under RLS'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where action = 'records.student.created'
      and entity_type = 'student'
      and tenant_id = '72000000-0000-0000-0000-000000000001'
      and outcome = 'success'
  ),
  1,
  'creation writes exactly one atomic audit event'
);

select throws_ok(
  $$
    select id from public.create_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      '{"first_name":"Duplicate","last_name":"Admission","admission_number":"S001"}'::jsonb
    )
  $$,
  'P0001',
  'STUDENT_RECORD_DUPLICATE_ADMISSION_NUMBER',
  'a duplicate admission_number within the same tenant is rejected'
);

select throws_ok(
  $$
    select id from public.create_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      '{"first_name":"Cross","last_name":"Placement","academic_level_id":"74000000-0000-0000-0000-000000000004"}'::jsonb
    )
  $$,
  'P0001',
  'STUDENT_RECORD_INVALID_PLACEMENT',
  'a student cannot be placed into another tenant''s academic level'
);

select throws_ok(
  $$
    select id from public.create_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      '{"first_name":"Archived","last_name":"Placement","academic_level_id":"74000000-0000-0000-0000-000000000003"}'::jsonb
    )
  $$,
  'P0001',
  'STUDENT_RECORD_INVALID_PLACEMENT',
  'a student cannot be placed into an archived academic level'
);

select throws_ok(
  $$
    select id from public.create_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      '{"first_name":"   ","last_name":"Invalid"}'::jsonb
    )
  $$,
  'P0001',
  'STUDENT_RECORD_INVALID_PAYLOAD',
  'blank direct-RPC names are rejected'
);

select throws_ok(
  $$
    select id from public.create_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      '{"first_name":"Invalid","last_name":"Uuid","academic_level_id":"not-a-uuid"}'::jsonb
    )
  $$,
  'P0001',
  'STUDENT_RECORD_INVALID_PAYLOAD',
  'invalid direct-RPC UUID payloads are rejected before scope checks'
);

-- ---------------------------------------------------------------------------
-- Update and archive round-trip.
-- ---------------------------------------------------------------------------
select id as student_id from public.students
where tenant_id = '72000000-0000-0000-0000-000000000001' and admission_number = 'S001' \gset

select isnt(
  (
    select id from public.update_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      :'student_id',
      '{"first_name":"Augusta","last_name":"Lovelace","admission_number":"S001","academic_level_id":"74000000-0000-0000-0000-000000000002","status":"active"}'::jsonb
    )
  ),
  null,
  'the student record is updated through the RPC'
);

select is(
  (select first_name from public.students where id = :'student_id'),
  'Augusta',
  'the update is persisted'
);

select is(
  (
    select count(*)::integer from public.audit_events
    where action = 'records.student.updated' and entity_id = :'student_id'::uuid
  ),
  1,
  'update writes exactly one atomic audit event'
);

select isnt(
  (
    select id from public.update_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      :'student_id',
      '{"first_name":"Augusta","last_name":"Lovelace","admission_number":"S001","academic_level_id":"74000000-0000-0000-0000-000000000002","status":"inactive"}'::jsonb
    )
  ),
  null,
  'a non-archive status change is updated through the RPC'
);

select is(
  (
    select count(*)::integer from public.audit_events
    where action = 'records.student.status_changed' and entity_id = :'student_id'::uuid
  ),
  1,
  'non-archive status changes use the status_changed audit action'
);

select isnt(
  (
    select id from public.archive_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      :'student_id'
    )
  ),
  null,
  'the student record is archived through the RPC'
);

select is(
  (select status from public.students where id = :'student_id'),
  'archived',
  'archiving is persisted'
);

select throws_ok(
  format(
    $$ select id from public.archive_student_record('72000000-0000-0000-0000-000000000001', 'student-records-school', %L) $$,
    :'student_id'
  ),
  'P0001',
  'STUDENT_RECORD_ALREADY_ARCHIVED',
  'archiving an already-archived record is rejected'
);

select throws_ok(
  format(
    $$ select id from public.update_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      %L,
      '{"first_name":"Restored","last_name":"Student","status":"active"}'::jsonb
    ) $$,
    :'student_id'
  ),
  'P0001',
  'STUDENT_RECORD_ALREADY_ARCHIVED',
  'an archived student cannot be restored through the general update RPC'
);

select throws_ok(
  $$
    select id from public.update_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      '99999999-9999-9999-9999-999999999999',
      '{"first_name":"Ghost","last_name":"Student"}'::jsonb
    )
  $$,
  'P0001',
  'STUDENT_RECORD_NOT_FOUND',
  'updating a record that does not exist for this tenant is rejected'
);

-- ---------------------------------------------------------------------------
-- Tenant status guards.
-- ---------------------------------------------------------------------------
select throws_ok(
  $$
    select id from public.create_student_record(
      '72000000-0000-0000-0000-000000000003',
      'student-records-suspended-school',
      '{"first_name":"Blocked","last_name":"Student"}'::jsonb
    )
  $$,
  'P0001',
  'STUDENT_RECORD_TENANT_SUSPENDED',
  'a suspended tenant blocks student record creation'
);

-- ---------------------------------------------------------------------------
-- Module activation is enforced at the database boundary, not only the page.
-- ---------------------------------------------------------------------------
-- tenant_modules only has a SELECT RLS policy for authenticated members
-- (module activation is platform-owned) - reset to the unrestricted
-- role to toggle it, matching the pattern used below for the wildcard-scope
-- membership update.
reset role;

update public.tenant_modules tm
set status = 'inactive'
from public.modules m
where tm.module_id = m.id
  and tm.tenant_id = '72000000-0000-0000-0000-000000000001'
  and m.slug = 'records';

set local role authenticated;
set local "request.jwt.claim.sub" = '71000000-0000-0000-0000-000000000001';

select throws_ok(
  $$
    select id from public.create_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      '{"first_name":"Disabled","last_name":"Module"}'::jsonb
    )
  $$,
  'P0001',
  'STUDENT_RECORD_MODULE_DISABLED',
  'a disabled records module blocks direct RPC student writes'
);

select is(
  (select count(*)::integer from public.students where tenant_id = '72000000-0000-0000-0000-000000000001'),
  0,
  'a disabled records module blocks direct RLS student reads'
);

reset role;

update public.tenant_modules tm
set status = 'active'
from public.modules m
where tm.module_id = m.id
  and tm.tenant_id = '72000000-0000-0000-0000-000000000001'
  and m.slug = 'records';

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Permission boundary: a teacher has records.student.read but not .manage.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = '71000000-0000-0000-0000-000000000002';

select throws_ok(
  $$
    select id from public.create_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      '{"first_name":"NoManage","last_name":"Attempt"}'::jsonb
    )
  $$,
  'P0001',
  'STUDENT_RECORD_FORBIDDEN',
  'a teacher without records.student.manage cannot create a student record'
);

-- ---------------------------------------------------------------------------
-- Cross-tenant isolation.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = '71000000-0000-0000-0000-000000000004';

select throws_ok(
  $$
    select id from public.create_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      '{"first_name":"CrossTenant","last_name":"Attempt"}'::jsonb
    )
  $$,
  'P0001',
  'STUDENT_RECORD_FORBIDDEN',
  'an administrator from another tenant cannot create a student record in this tenant'
);

select is(
  (select count(*)::integer from public.students where tenant_id = '72000000-0000-0000-0000-000000000001'),
  0,
  'an administrator from another tenant cannot read this tenant''s student records (RLS tenant isolation)'
);

-- ---------------------------------------------------------------------------
-- Scope boundary: the single most important proof in this file.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = '71000000-0000-0000-0000-000000000001';

select id as jss1_student from public.create_student_record(
  '72000000-0000-0000-0000-000000000001',
  'student-records-school',
  '{"first_name":"In","last_name":"ScopeJSS1","academic_level_id":"74000000-0000-0000-0000-000000000001"}'::jsonb
) \gset

select id as jss2_student from public.create_student_record(
  '72000000-0000-0000-0000-000000000001',
  'student-records-school',
  '{"first_name":"Out","last_name":"ScopeJSS2","academic_level_id":"74000000-0000-0000-0000-000000000002"}'::jsonb
) \gset

-- Unrestricted school_administrator sees every student in the tenant.
select is(
  (select count(*)::integer from public.students where tenant_id = '72000000-0000-0000-0000-000000000001' and last_name in ('ScopeJSS1', 'ScopeJSS2')),
  2,
  'an unrestricted school_administrator sees students across all academic levels'
);

-- Teacher scoped to JSS 1 sees only the JSS 1 student, not the JSS 2 one.
set local "request.jwt.claim.sub" = '71000000-0000-0000-0000-000000000002';

select is(
  (select last_name from public.students where id = :'jss1_student'::uuid),
  'ScopeJSS1',
  'a teacher scoped to JSS 1 can see the in-scope student'
);

select is(
  (select count(*)::integer from public.students where id = :'jss2_student'::uuid),
  0,
  'a teacher scoped to JSS 1 cannot see the out-of-scope JSS 2 student (RLS scope boundary)'
);

-- HOD (distinct role template from teacher, same read-only + scope shape)
-- scoped to JSS 1 sees only the JSS 1 student, not the JSS 2 one.
set local "request.jwt.claim.sub" = '71000000-0000-0000-0000-000000000006';

select is(
  (select last_name from public.students where id = :'jss1_student'::uuid),
  'ScopeJSS1',
  'an HOD scoped to JSS 1 can see the in-scope student'
);

select is(
  (select count(*)::integer from public.students where id = :'jss2_student'::uuid),
  0,
  'an HOD scoped to JSS 1 cannot see the out-of-scope JSS 2 student (RLS scope boundary)'
);

-- A teacher/HOD with default empty scope should not become unrestricted; an
-- explicit wildcard scope is the only unrestricted read escape hatch for
-- scoped-read roles.
set local "request.jwt.claim.sub" = '71000000-0000-0000-0000-000000000003';

select is(
  (select count(*)::integer from public.students where tenant_id = '72000000-0000-0000-0000-000000000001' and last_name in ('ScopeJSS1', 'ScopeJSS2')),
  0,
  'a teacher with empty/default scope does not see every student'
);

reset role;

update public.memberships
set scope = '"*"'::jsonb
where tenant_id = '72000000-0000-0000-0000-000000000001'
  and user_profile_id = '73000000-0000-0000-0000-000000000003';

set local role authenticated;
set local "request.jwt.claim.sub" = '71000000-0000-0000-0000-000000000003';

select is(
  (select count(*)::integer from public.students where tenant_id = '72000000-0000-0000-0000-000000000001' and last_name in ('ScopeJSS1', 'ScopeJSS2')),
  2,
  'an explicit wildcard scope allows a scoped-read role to see every student'
);

-- Write-path scope enforcement: a scoped ICT admin (has .manage) cannot
-- create a student outside their own scope, even though they hold the
-- permission - a definer function bypasses RLS, so scope must be re-checked
-- inside the RPC itself, independent of the read-path RLS proof above.
set local "request.jwt.claim.sub" = '71000000-0000-0000-0000-000000000005';

select throws_ok(
  $$
    select id from public.create_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      '{"first_name":"Write","last_name":"OutOfScope","academic_level_id":"74000000-0000-0000-0000-000000000002"}'::jsonb
    )
  $$,
  'P0001',
  'STUDENT_RECORD_SCOPE_DENIED',
  'a scoped ICT administrator with records.student.manage cannot create a student outside their assigned scope'
);

select isnt(
  (
    select id from public.create_student_record(
      '72000000-0000-0000-0000-000000000001',
      'student-records-school',
      '{"first_name":"Write","last_name":"InScope","academic_level_id":"74000000-0000-0000-0000-000000000001"}'::jsonb
    )
  ),
  null,
  'the same scoped ICT administrator can create a student inside their assigned scope'
);

reset role;

select * from finish();

rollback;
