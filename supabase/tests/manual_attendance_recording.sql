-- S17-1 (Epic 13, Story 13.1): Manual attendance recording.
--
-- Fixtures: one tenant (attendance module active), two academic levels
-- (JSS1/JSS2, to exercise scope restriction and roster rejection), one
-- department, a subject, a School Administrator (unrestricted scope) and
-- two Teachers - one unrestricted, one scoped to JSS1 only (to prove
-- has_attendance_scope actually restricts, not just accepts everything).
-- Three students: two in JSS1 (the session's own roster), one in JSS2
-- (used only to prove a student outside the roster is rejected).
--
-- "Module/permission seeding is self-sufficient on a fresh reset"
-- (Scope Decision 9) is NOT re-tested here as a pgTAP assertion - that
-- property is about migration-vs-seed ORDERING on a from-scratch
-- `supabase db reset`, which pgTAP (running inside an already-migrated,
-- already-seeded database, in a transaction rolled back at the end)
-- cannot meaningfully re-simulate. It was verified directly via a clean
-- `supabase db reset` during implementation. What IS tested here is the
-- resulting state: the module/permissions/grants actually exist and are
-- complete.

begin;

select plan(19);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('df100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mar-admin@example.test', '', now(), now(), now(), '{}', '{}'),
  ('df100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mar-teacher-unrestricted@example.test', '', now(), now(), now(), '{}', '{}'),
  ('df100000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mar-teacher-jss1-only@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('df200000-0000-0000-0000-000000000001', 'mar-school', 'MAR School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t, public.modules m
where t.id = 'df200000-0000-0000-0000-000000000001'
  and m.slug = 'attendance';

insert into public.user_profiles (id, auth_user_id, email, first_name, last_name, display_name, status) values
  ('df300000-0000-0000-0000-000000000001', 'df100000-0000-0000-0000-000000000001', 'mar-admin@example.test', 'Mar', 'Admin', 'Mar Admin', 'active'),
  ('df300000-0000-0000-0000-000000000002', 'df100000-0000-0000-0000-000000000002', 'mar-teacher-unrestricted@example.test', 'Mar', 'TeacherU', 'Mar TeacherU', 'active'),
  ('df300000-0000-0000-0000-000000000003', 'df100000-0000-0000-0000-000000000003', 'mar-teacher-jss1-only@example.test', 'Mar', 'TeacherJ1', 'Mar TeacherJ1', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'df200000-0000-0000-0000-000000000001'::uuid, 'df300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'df200000-0000-0000-0000-000000000001'::uuid, 'df300000-0000-0000-0000-000000000002'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'teacher';

insert into public.academic_levels (id, tenant_id, name, sequence) values
  ('df400000-0000-0000-0000-000000000001', 'df200000-0000-0000-0000-000000000001', 'MAR JSS1', 1),
  ('df400000-0000-0000-0000-000000000002', 'df200000-0000-0000-0000-000000000001', 'MAR JSS2', 2);

insert into public.departments (id, tenant_id, name) values
  ('df500000-0000-0000-0000-000000000001', 'df200000-0000-0000-0000-000000000001', 'MAR Sciences');

insert into public.subjects (id, tenant_id, name, department_id) values
  ('df600000-0000-0000-0000-000000000001', 'df200000-0000-0000-0000-000000000001', 'MAR Mathematics', 'df500000-0000-0000-0000-000000000001');

-- The JSS1-only teacher, scoped via academicLevelIds (matches
-- has_assessment_scope's own membership.scope shape exactly).
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'df200000-0000-0000-0000-000000000001'::uuid, 'df300000-0000-0000-0000-000000000003'::uuid, rt.id, 'active',
  jsonb_build_object('academicLevelIds', jsonb_build_array('df400000-0000-0000-0000-000000000001'))
from public.role_templates rt where rt.slug = 'teacher';

insert into public.students (id, tenant_id, first_name, last_name, academic_level_id, department_id, status) values
  ('df700000-0000-0000-0000-000000000001', 'df200000-0000-0000-0000-000000000001', 'Ada', 'JSS1A', 'df400000-0000-0000-0000-000000000001', null, 'active'),
  ('df700000-0000-0000-0000-000000000002', 'df200000-0000-0000-0000-000000000001', 'Bola', 'JSS1B', 'df400000-0000-0000-0000-000000000001', null, 'active'),
  ('df700000-0000-0000-0000-000000000003', 'df200000-0000-0000-0000-000000000001', 'Chi', 'JSS2A', 'df400000-0000-0000-0000-000000000002', null, 'active');

-- ---------------------------------------------------------------------------
-- Module/permission catalog is complete (proxy for Scope Decision 9 - the
-- actual ordering property was verified via a clean `supabase db reset`
-- during implementation, see this file's own header comment).
-- ---------------------------------------------------------------------------

select is(
  (select count(*)::integer from public.modules where slug = 'attendance'),
  1,
  'the attendance module row exists'
);

select is(
  (select count(*)::integer from public.permissions where code in ('attendance.record.read', 'attendance.record.manage')),
  2,
  'both attendance permission codes exist'
);

select is(
  (
    select count(*)::integer from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug in ('school_administrator', 'ict_administrator', 'hod', 'teacher')
      and p.code in ('attendance.record.read', 'attendance.record.manage')
      and rtp.granted = true
  ),
  8,
  'all 4 default roles hold both attendance permission codes (2 codes x 4 roles)'
);

-- ---------------------------------------------------------------------------
-- has_attendance_scope: unrestricted passes for any level; JSS1-only teacher
-- passes for JSS1, fails for JSS2.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'df100000-0000-0000-0000-000000000003';

select is(
  (select public.has_attendance_scope('df200000-0000-0000-0000-000000000001', 'df400000-0000-0000-0000-000000000001', null)),
  true,
  'the JSS1-only teacher has attendance scope for JSS1'
);

select is(
  (select public.has_attendance_scope('df200000-0000-0000-0000-000000000001', 'df400000-0000-0000-0000-000000000002', null)),
  false,
  'the JSS1-only teacher does NOT have attendance scope for JSS2'
);

reset role;

-- Code review fix: the wildcard/unrestricted branch was previously only
-- exercised indirectly (via record_attendance succeeding), not asserted
-- directly - Subtask 4.1 explicitly calls for "scoped-vs-wildcard".
set local role authenticated;
set local "request.jwt.claim.sub" = 'df100000-0000-0000-0000-000000000002';

select is(
  (select public.has_attendance_scope('df200000-0000-0000-0000-000000000001', 'df400000-0000-0000-0000-000000000001', null)),
  true,
  'the unrestricted (wildcard-scoped) teacher has attendance scope for JSS1'
);

select is(
  (select public.has_attendance_scope('df200000-0000-0000-0000-000000000001', 'df400000-0000-0000-0000-000000000002', null)),
  true,
  'the unrestricted (wildcard-scoped) teacher ALSO has attendance scope for JSS2 - true unrestricted access, not accidentally narrowed'
);

reset role;

-- ---------------------------------------------------------------------------
-- record_attendance: first call creates a session + records (AC1).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'df100000-0000-0000-0000-000000000002';

create temporary table mar_first_call as
select * from public.record_attendance(
  'df200000-0000-0000-0000-000000000001', 'mar-school',
  'df600000-0000-0000-0000-000000000001', 'df400000-0000-0000-0000-000000000001', null,
  '2026-09-24'::date,
  '[{"studentId":"df700000-0000-0000-0000-000000000001","status":"present"},{"studentId":"df700000-0000-0000-0000-000000000002","status":"absent"}]'::jsonb
);

reset role;

select is(
  (select recorded_count from mar_first_call),
  2,
  'the first call records exactly 2 entries'
);

select is(
  (select count(*)::integer from public.attendance_sessions where tenant_id = 'df200000-0000-0000-0000-000000000001'),
  1,
  'exactly one attendance_sessions row was created'
);

select is(
  (
    select status from public.attendance_records
    where attendance_session_id = (select attendance_session_id from mar_first_call)
      and student_id = 'df700000-0000-0000-0000-000000000001'
  ),
  'present',
  'the first student is recorded present'
);

-- ---------------------------------------------------------------------------
-- Second call, SAME slot: no second session, existing records updated not
-- duplicated (AC2).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'df100000-0000-0000-0000-000000000002';

create temporary table mar_second_call as
select * from public.record_attendance(
  'df200000-0000-0000-0000-000000000001', 'mar-school',
  'df600000-0000-0000-0000-000000000001', 'df400000-0000-0000-0000-000000000001', null,
  '2026-09-24'::date,
  '[{"studentId":"df700000-0000-0000-0000-000000000001","status":"late"}]'::jsonb
);

reset role;

select is(
  (select attendance_session_id from mar_second_call),
  (select attendance_session_id from mar_first_call),
  'a second call for the SAME subject/level/date resolves to the SAME session, not a new one'
);

select is(
  (select count(*)::integer from public.attendance_sessions where tenant_id = 'df200000-0000-0000-0000-000000000001'),
  1,
  'still exactly one attendance_sessions row after the second call'
);

select is(
  (
    select status from public.attendance_records
    where attendance_session_id = (select attendance_session_id from mar_first_call)
      and student_id = 'df700000-0000-0000-0000-000000000001'
  ),
  'late',
  'the correction updates the EXISTING record rather than inserting a duplicate (AC2)'
);

-- ---------------------------------------------------------------------------
-- Roster/scope rejections.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'df100000-0000-0000-0000-000000000002';

select throws_ok(
  $$select public.record_attendance('df200000-0000-0000-0000-000000000001', 'mar-school', 'df600000-0000-0000-0000-000000000001', 'df400000-0000-0000-0000-000000000001', null, '2026-09-24'::date, '[{"studentId":"df700000-0000-0000-0000-000000000003","status":"present"}]'::jsonb)$$,
  'ATTENDANCE_STUDENT_NOT_IN_ROSTER',
  'a student from a DIFFERENT academic level (JSS2) is rejected from a JSS1 session'
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'df100000-0000-0000-0000-000000000003';

select throws_ok(
  $$select public.record_attendance('df200000-0000-0000-0000-000000000001', 'mar-school', 'df600000-0000-0000-0000-000000000001', 'df400000-0000-0000-0000-000000000002', null, '2026-09-24'::date, '[{"studentId":"df700000-0000-0000-0000-000000000003","status":"present"}]'::jsonb)$$,
  'ATTENDANCE_FORBIDDEN',
  'a Teacher scoped to JSS1 only is rejected from recording a JSS2 session'
);

reset role;

-- ---------------------------------------------------------------------------
-- Code review fix: a future session_date is rejected outright.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'df100000-0000-0000-0000-000000000002';

select throws_ok(
  $$select public.record_attendance('df200000-0000-0000-0000-000000000001', 'mar-school', 'df600000-0000-0000-0000-000000000001', 'df400000-0000-0000-0000-000000000001', null, '2099-01-01'::date, '[{"studentId":"df700000-0000-0000-0000-000000000001","status":"present"}]'::jsonb)$$,
  'ATTENDANCE_SESSION_DATE_IN_FUTURE',
  'a session_date in the future is rejected'
);

reset role;

-- ---------------------------------------------------------------------------
-- Code review fix: a duplicate studentId within p_entries is deduped, not
-- double-counted - uses a fresh date so it doesn't interact with the
-- correction/duplicate-session assertions above.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'df100000-0000-0000-0000-000000000002';

create temporary table mar_dedup_call as
select * from public.record_attendance(
  'df200000-0000-0000-0000-000000000001', 'mar-school',
  'df600000-0000-0000-0000-000000000001', 'df400000-0000-0000-0000-000000000001', null,
  '2026-09-23'::date,
  '[{"studentId":"df700000-0000-0000-0000-000000000001","status":"absent"},{"studentId":"df700000-0000-0000-0000-000000000001","status":"present"}]'::jsonb
);

reset role;

select is(
  (select recorded_count from mar_dedup_call),
  1,
  'a duplicate studentId within one call is deduped - recorded_count reflects 1 distinct student, not 2 entries'
);

select is(
  (
    select status from public.attendance_records
    where attendance_session_id = (select attendance_session_id from mar_dedup_call)
      and student_id = 'df700000-0000-0000-0000-000000000001'
  ),
  'present',
  'the LAST entry for a duplicated studentId wins, matching the upsert''s own last-value-wins semantics'
);

-- ---------------------------------------------------------------------------
-- Exactly one audit_events row per successful call, not one per student.
-- ---------------------------------------------------------------------------

select is(
  (
    select count(*)::integer from public.audit_events
    where tenant_id = 'df200000-0000-0000-0000-000000000001'
      and action = 'attendance.recorded'
  ),
  3,
  'exactly 3 audit_events rows exist - one per successful record_attendance CALL (2 slot calls + 1 dedup-test call), not one per student, and none for the rejected future-date attempt'
);

select * from finish();

rollback;
