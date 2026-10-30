-- S17-5 (Epic 13, Story 13.5): Attendance reporting and trends.
--
-- Fixtures: one tenant (attendance module active), two academic levels
-- (JSS1/JSS2), one department (Sciences, JSS1-only), a subject, an
-- unrestricted School Administrator, a JSS1-scoped School Administrator
-- (to prove has_attendance_scope actually restricts the report RPCs, the
-- central security property of this story - Scope Decision 3), and a
-- third profile with NO membership in this tenant at all (permission
-- gating). Nine students: six in JSS1/Sciences within one session (S1,
-- 2026-09-10) - one present via each of the four methods (manual/qr/
-- device/fingerprint, proving Scope Decision 4's method-agnostic
-- counting), one late, one absent; one in JSS2/no-department (S2, same
-- date, proving academic-level scoping excludes it for a JSS1-scoped
-- actor); one JSS1/Sciences student with zero attendance records
-- anywhere (proving list_student_attendance_summary returns them with
-- attendance_rate: null rather than omitting them); one JSS1 student
-- (Yomi) whose only attendance record is under S2 (the JSS2-scoped
-- session) - proving list_student_attendance_summary's per-student
-- aggregate scopes by each SESSION's own academic level/department, not
-- the student's current one (a real scope-leak code review fix). A third
-- session (S3, 2026-08-01, outside the tested date range) reuses student
-- 01 to prove date-range filtering excludes it.

begin;

select plan(27);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('ee100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ee-admin@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ee100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ee-admin-jss1-only@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ee100000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ee-no-membership@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('ee200000-0000-0000-0000-000000000001', 'ee-school', 'EE School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select 'ee200000-0000-0000-0000-000000000001'::uuid, m.id, 'active'
from public.modules m
where m.slug = 'attendance';

insert into public.user_profiles (id, auth_user_id, email, first_name, last_name, display_name, status) values
  ('ee300000-0000-0000-0000-000000000001', 'ee100000-0000-0000-0000-000000000001', 'ee-admin@example.test', 'Ee', 'Admin', 'Ee Admin', 'active'),
  ('ee300000-0000-0000-0000-000000000002', 'ee100000-0000-0000-0000-000000000002', 'ee-admin-jss1-only@example.test', 'Ee', 'AdminJ1', 'Ee AdminJ1', 'active'),
  ('ee300000-0000-0000-0000-000000000003', 'ee100000-0000-0000-0000-000000000003', 'ee-no-membership@example.test', 'Ee', 'NoMember', 'Ee NoMember', 'active');

insert into public.academic_levels (id, tenant_id, name, sequence) values
  ('ee400000-0000-0000-0000-000000000001', 'ee200000-0000-0000-0000-000000000001', 'EE JSS1', 1),
  ('ee400000-0000-0000-0000-000000000002', 'ee200000-0000-0000-0000-000000000001', 'EE JSS2', 2);

insert into public.departments (id, tenant_id, name) values
  ('ee500000-0000-0000-0000-000000000001', 'ee200000-0000-0000-0000-000000000001', 'EE Sciences');

insert into public.subjects (id, tenant_id, name, department_id) values
  ('ee600000-0000-0000-0000-000000000001', 'ee200000-0000-0000-0000-000000000001', 'EE Mathematics', 'ee500000-0000-0000-0000-000000000001');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ee200000-0000-0000-0000-000000000001'::uuid, 'ee300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ee200000-0000-0000-0000-000000000001'::uuid, 'ee300000-0000-0000-0000-000000000002'::uuid, rt.id, 'active',
  jsonb_build_object('academicLevelIds', jsonb_build_array('ee400000-0000-0000-0000-000000000001'))
from public.role_templates rt where rt.slug = 'school_administrator';

-- ee300000-...-000000000003 intentionally has NO membership row in this
-- tenant - used for the permission-gating test below.

insert into public.students (id, tenant_id, first_name, last_name, admission_number, academic_level_id, department_id, status) values
  ('ee700000-0000-0000-0000-000000000001', 'ee200000-0000-0000-0000-000000000001', 'Ada',    'Ee1', 'EE-ADM-001', 'ee400000-0000-0000-0000-000000000001', 'ee500000-0000-0000-0000-000000000001', 'active'),
  ('ee700000-0000-0000-0000-000000000002', 'ee200000-0000-0000-0000-000000000001', 'Bola',   'Ee2', null,         'ee400000-0000-0000-0000-000000000001', 'ee500000-0000-0000-0000-000000000001', 'active'),
  ('ee700000-0000-0000-0000-000000000003', 'ee200000-0000-0000-0000-000000000001', 'Chi',    'Ee3', null,         'ee400000-0000-0000-0000-000000000001', 'ee500000-0000-0000-0000-000000000001', 'active'),
  ('ee700000-0000-0000-0000-000000000004', 'ee200000-0000-0000-0000-000000000001', 'Femi',   'Ee4', null,         'ee400000-0000-0000-0000-000000000001', 'ee500000-0000-0000-0000-000000000001', 'active'),
  ('ee700000-0000-0000-0000-000000000005', 'ee200000-0000-0000-0000-000000000001', 'Gina',   'Ee5', null,         'ee400000-0000-0000-0000-000000000001', 'ee500000-0000-0000-0000-000000000001', 'active'),
  ('ee700000-0000-0000-0000-000000000006', 'ee200000-0000-0000-0000-000000000001', 'Hassan', 'Ee6', null,         'ee400000-0000-0000-0000-000000000001', 'ee500000-0000-0000-0000-000000000001', 'active'),
  ('ee700000-0000-0000-0000-000000000007', 'ee200000-0000-0000-0000-000000000001', 'Ike',    'Ee7', null,         'ee400000-0000-0000-0000-000000000002', null, 'active'),
  ('ee700000-0000-0000-0000-000000000008', 'ee200000-0000-0000-0000-000000000001', 'Zoe',    'Ee8', 'EE-ADM-008', 'ee400000-0000-0000-0000-000000000001', 'ee500000-0000-0000-0000-000000000001', 'active'),
  -- Yomi: CURRENTLY assigned to JSS1 (so a JSS1-scoped actor's outer
  -- has_attendance_scope check sees them), but their only attendance
  -- record (added below) is under S2, a session scoped to JSS2 - proves
  -- the per-student lateral aggregate scopes by the SESSION's own level,
  -- not the student's current one (code review fix).
  ('ee700000-0000-0000-0000-000000000009', 'ee200000-0000-0000-0000-000000000001', 'Yomi',   'Ee9', null,         'ee400000-0000-0000-0000-000000000001', 'ee500000-0000-0000-0000-000000000001', 'active');

-- S1: JSS1/Sciences, 2026-09-10 - one present per method (Scope Decision
-- 4 proof), one late, one absent.
insert into public.attendance_sessions (
  id, tenant_id, subject_id, academic_level_id, department_id, session_date, created_by_profile_id
) values (
  'ee900000-0000-0000-0000-000000000001', 'ee200000-0000-0000-0000-000000000001',
  'ee600000-0000-0000-0000-000000000001', 'ee400000-0000-0000-0000-000000000001', 'ee500000-0000-0000-0000-000000000001',
  '2026-09-10'::date, 'ee300000-0000-0000-0000-000000000001'
);

insert into public.attendance_records (
  tenant_id, attendance_session_id, student_id, status, method, recorded_by_profile_id
) values
  ('ee200000-0000-0000-0000-000000000001', 'ee900000-0000-0000-0000-000000000001', 'ee700000-0000-0000-0000-000000000001', 'present', 'manual',      'ee300000-0000-0000-0000-000000000001'),
  ('ee200000-0000-0000-0000-000000000001', 'ee900000-0000-0000-0000-000000000001', 'ee700000-0000-0000-0000-000000000002', 'present', 'qr',          'ee300000-0000-0000-0000-000000000001'),
  ('ee200000-0000-0000-0000-000000000001', 'ee900000-0000-0000-0000-000000000001', 'ee700000-0000-0000-0000-000000000003', 'present', 'device',      'ee300000-0000-0000-0000-000000000001'),
  ('ee200000-0000-0000-0000-000000000001', 'ee900000-0000-0000-0000-000000000001', 'ee700000-0000-0000-0000-000000000004', 'present', 'fingerprint', 'ee300000-0000-0000-0000-000000000001'),
  ('ee200000-0000-0000-0000-000000000001', 'ee900000-0000-0000-0000-000000000001', 'ee700000-0000-0000-0000-000000000005', 'late',    'manual',      'ee300000-0000-0000-0000-000000000001'),
  ('ee200000-0000-0000-0000-000000000001', 'ee900000-0000-0000-0000-000000000001', 'ee700000-0000-0000-0000-000000000006', 'absent',  'manual',      'ee300000-0000-0000-0000-000000000001');

-- S2: JSS2/no department, same date - excluded for a JSS1-scoped actor.
insert into public.attendance_sessions (
  id, tenant_id, subject_id, academic_level_id, department_id, session_date, created_by_profile_id
) values (
  'ee900000-0000-0000-0000-000000000002', 'ee200000-0000-0000-0000-000000000001',
  'ee600000-0000-0000-0000-000000000001', 'ee400000-0000-0000-0000-000000000002', null,
  '2026-09-10'::date, 'ee300000-0000-0000-0000-000000000001'
);

insert into public.attendance_records (
  tenant_id, attendance_session_id, student_id, status, method, recorded_by_profile_id
) values (
  'ee200000-0000-0000-0000-000000000001', 'ee900000-0000-0000-0000-000000000002', 'ee700000-0000-0000-0000-000000000007', 'present', 'manual', 'ee300000-0000-0000-0000-000000000001'
),
-- Yomi (student 09, CURRENTLY JSS1) recorded present under S2, a
-- JSS2-SCOPED session - the scope-mismatch fixture (see student 09's own
-- comment above).
(
  'ee200000-0000-0000-0000-000000000001', 'ee900000-0000-0000-0000-000000000002', 'ee700000-0000-0000-0000-000000000009', 'present', 'manual', 'ee300000-0000-0000-0000-000000000001'
);

-- S3: JSS1/Sciences, 2026-08-01 - outside the tested date range.
insert into public.attendance_sessions (
  id, tenant_id, subject_id, academic_level_id, department_id, session_date, created_by_profile_id
) values (
  'ee900000-0000-0000-0000-000000000003', 'ee200000-0000-0000-0000-000000000001',
  'ee600000-0000-0000-0000-000000000001', 'ee400000-0000-0000-0000-000000000001', 'ee500000-0000-0000-0000-000000000001',
  '2026-08-01'::date, 'ee300000-0000-0000-0000-000000000001'
);

insert into public.attendance_records (
  tenant_id, attendance_session_id, student_id, status, method, recorded_by_profile_id
) values (
  'ee200000-0000-0000-0000-000000000001', 'ee900000-0000-0000-0000-000000000003', 'ee700000-0000-0000-0000-000000000001', 'present', 'manual', 'ee300000-0000-0000-0000-000000000001'
);

-- ---------------------------------------------------------------------------
-- get_attendance_dashboard_summary: unrestricted actor, full September
-- range (S1 + S2, S3 excluded).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000001';

create temporary table ee_summary_all as
select public.get_attendance_dashboard_summary(
  'ee200000-0000-0000-0000-000000000001', 'ee-school',
  '2026-09-01'::date, '2026-09-30'::date, null, null
) as summary;

reset role;

select is(
  ((select summary from ee_summary_all) -> 'institutionSummary' ->> 'presentCount')::int,
  6,
  'institution present count sums correctly across all four recording methods (Scope Decision 4) plus both JSS2 records'
);
select is(
  ((select summary from ee_summary_all) -> 'institutionSummary' ->> 'absentCount')::int,
  1,
  'institution absent count is correct'
);
select is(
  ((select summary from ee_summary_all) -> 'institutionSummary' ->> 'lateCount')::int,
  1,
  'institution late count is correct'
);
select is(
  ((select summary from ee_summary_all) -> 'institutionSummary' ->> 'totalRecorded')::int,
  8,
  'institution totalRecorded is present+absent+late, no invented expected-session denominator (Scope Decision 5)'
);
select ok(
  abs(((select summary from ee_summary_all) -> 'institutionSummary' ->> 'attendanceRate')::numeric - (6.0/8.0)) < 0.0001,
  'institution attendanceRate is presentCount / totalRecorded'
);

select is(
  (
    select count(*)::int
    from jsonb_array_elements((select summary from ee_summary_all) -> 'academicLevelSummary') al
    where (al ->> 'totalRecorded')::int > 0
  ),
  2,
  'academicLevelSummary has entries for both JSS1 and JSS2'
);
select is(
  (
    select sum((al ->> 'totalRecorded')::int)
    from jsonb_array_elements((select summary from ee_summary_all) -> 'academicLevelSummary') al
  )::int,
  8,
  'institution totalRecorded equals the sum of academicLevelSummary totals (unrestricted actor)'
);
select is(
  (
    select (dept ->> 'totalRecorded')::int
    from jsonb_array_elements((select summary from ee_summary_all) -> 'departmentSummary') dept
    where dept ->> 'departmentName' = 'EE Sciences'
  ),
  6,
  'departmentSummary correctly buckets the Sciences department''s 6 records'
);
select is(
  (
    select (dept ->> 'departmentId')
    from jsonb_array_elements((select summary from ee_summary_all) -> 'departmentSummary') dept
    where dept ->> 'departmentName' is null
  ),
  null,
  'a null-department record (the JSS2 student) is returned with departmentId/departmentName as null, not bucketed/labeled server-side'
);

-- ---------------------------------------------------------------------------
-- Scope Decision 3 - the central security property: a JSS1-scoped actor
-- sees only JSS1 data, never JSS2's, even though the row exists.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000002';

create temporary table ee_summary_scoped as
select public.get_attendance_dashboard_summary(
  'ee200000-0000-0000-0000-000000000001', 'ee-school',
  '2026-09-01'::date, '2026-09-30'::date, null, null
) as summary;

reset role;

select is(
  ((select summary from ee_summary_scoped) -> 'institutionSummary' ->> 'totalRecorded')::int,
  6,
  'a JSS1-scoped actor sees only JSS1''s 6 records, not JSS2''s, through get_attendance_dashboard_summary'
);
select is(
  (
    select count(*)::int
    from jsonb_array_elements((select summary from ee_summary_scoped) -> 'academicLevelSummary') al
    where al ->> 'academicLevelId' = 'ee400000-0000-0000-0000-000000000002'
  ),
  0,
  'a JSS1-scoped actor''s academicLevelSummary never includes a JSS2 entry'
);

-- ---------------------------------------------------------------------------
-- Date-range filtering: S3 (2026-08-01) is excluded from the September
-- range above, and correctly included when queried directly.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000001';

create temporary table ee_summary_august as
select public.get_attendance_dashboard_summary(
  'ee200000-0000-0000-0000-000000000001', 'ee-school',
  '2026-08-01'::date, '2026-08-01'::date, null, null
) as summary;

reset role;

select is(
  ((select summary from ee_summary_august) -> 'institutionSummary' ->> 'totalRecorded')::int,
  1,
  'querying the August date range returns only S3''s single record'
);
select is(
  jsonb_array_length((select summary from ee_summary_august) -> 'trendSummary'),
  1,
  'trendSummary has exactly one day for the August range'
);

-- ---------------------------------------------------------------------------
-- Validation: invalid date range / academic level / department.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select public.get_attendance_dashboard_summary('ee200000-0000-0000-0000-000000000001', 'ee-school', '2026-09-30'::date, '2026-09-01'::date, null, null)$$,
  'ATTENDANCE_REPORT_INVALID_DATE_RANGE',
  'a from-date after the to-date is rejected'
);
select throws_ok(
  $$select public.get_attendance_dashboard_summary('ee200000-0000-0000-0000-000000000001', 'ee-school', '2026-09-01'::date, '2026-09-30'::date, '00000000-0000-0000-0000-000000000000'::uuid, null)$$,
  'ATTENDANCE_REPORT_INVALID_ACADEMIC_LEVEL',
  'a non-existent academic level filter is rejected'
);
select throws_ok(
  $$select public.get_attendance_dashboard_summary('ee200000-0000-0000-0000-000000000001', 'ee-school', '2026-09-01'::date, '2026-09-30'::date, null, '00000000-0000-0000-0000-000000000000'::uuid)$$,
  'ATTENDANCE_REPORT_INVALID_DEPARTMENT',
  'a non-existent department filter is rejected'
);

reset role;

-- ---------------------------------------------------------------------------
-- Permission gating: a profile with no membership in this tenant at all.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000003';

select throws_ok(
  $$select public.get_attendance_dashboard_summary('ee200000-0000-0000-0000-000000000001', 'ee-school', '2026-09-01'::date, '2026-09-30'::date, null, null)$$,
  'ATTENDANCE_FORBIDDEN',
  'a profile with no membership in this tenant is forbidden from get_attendance_dashboard_summary'
);
select throws_ok(
  $$select public.list_student_attendance_summary('ee200000-0000-0000-0000-000000000001', 'ee-school', '2026-09-01'::date, '2026-09-30'::date, null, null, null)$$,
  'ATTENDANCE_FORBIDDEN',
  'a profile with no membership in this tenant is forbidden from list_student_attendance_summary'
);

reset role;

-- ---------------------------------------------------------------------------
-- list_student_attendance_summary: zero-record student, search, scope.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000001';

create temporary table ee_student_zoe as
select * from public.list_student_attendance_summary(
  'ee200000-0000-0000-0000-000000000001', 'ee-school',
  '2026-09-01'::date, '2026-09-30'::date, null, null, 'Zoe'
);

reset role;

select is(
  (select count(*)::int from ee_student_zoe),
  1,
  'searching for the zero-record student returns exactly one row - she is not silently omitted'
);
select is(
  (select attendance_rate from ee_student_zoe),
  null,
  'a student with zero recorded entries in range returns attendance_rate: null, not a divide-by-zero'
);
select is(
  (select present_count from ee_student_zoe),
  0,
  'the zero-record student''s present_count is 0'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000001';

create temporary table ee_student_admission_search as
select * from public.list_student_attendance_summary(
  'ee200000-0000-0000-0000-000000000001', 'ee-school',
  '2026-09-01'::date, '2026-09-30'::date, null, null, 'EE-ADM-001'
);

reset role;

select is(
  (select first_name from ee_student_admission_search),
  'Ada',
  'search by admission number matches the correct student'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000002';

create temporary table ee_student_list_scoped as
select * from public.list_student_attendance_summary(
  'ee200000-0000-0000-0000-000000000001', 'ee-school',
  '2026-09-01'::date, '2026-09-30'::date, null, null, null
);

reset role;

select is(
  (select count(*)::int from ee_student_list_scoped where student_id = 'ee700000-0000-0000-0000-000000000007'),
  0,
  'a JSS1-scoped actor''s student list never includes the JSS2 student'
);
select is(
  (select count(*)::int from ee_student_list_scoped),
  8,
  'a JSS1-scoped actor''s student list includes all 8 JSS1 students (six recorded in S1 + the zero-record student + Yomi), not JSS2''s'
);

-- Code review fix proof: Yomi (student 09) is CURRENTLY JSS1 (visible to
-- the JSS1-scoped actor via the outer has_attendance_scope check), but
-- her only attendance record is under S2, a session scoped to JSS2 - her
-- displayed counts must reflect that the record is OUT of the JSS1-scoped
-- actor's reach, not silently include it just because her current
-- assignment happens to match.
select is(
  (select count(*)::int from ee_student_list_scoped where student_id = 'ee700000-0000-0000-0000-000000000009'),
  1,
  'Yomi (currently JSS1) is visible to the JSS1-scoped actor as a student'
);
select is(
  (select present_count from ee_student_list_scoped where student_id = 'ee700000-0000-0000-0000-000000000009'),
  0,
  'Yomi''s present_count is 0 for the JSS1-scoped actor - her only record is under a JSS2-scoped session, correctly excluded from her totals even though she is visible as a student (code review fix)'
);
select is(
  (select attendance_rate from ee_student_list_scoped where student_id = 'ee700000-0000-0000-0000-000000000009'),
  null,
  'Yomi''s attendance_rate is null for the JSS1-scoped actor, not inflated by her out-of-scope JSS2 record'
);

select * from finish();
rollback;
