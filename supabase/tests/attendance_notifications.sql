-- S17-6 (Epic 13, Story 13.6): Attendance notifications.
--
-- Fixtures: one tenant (attendance + examinations... no, attendance only -
-- module active), two academic levels (JSS1/JSS2), one department
-- (Sciences, JSS1-only), a subject. Six profiles: an unrestricted School
-- Administrator (the actor who records attendance - also proves the
-- self-exclusion fix, since an unrestricted scope would otherwise match
-- the staff recipient branch), a JSS1-scoped Teacher (in-scope staff,
-- should be notified), a JSS2-scoped HOD (out of scope, but notified
-- anyway via the role-slug branch), a JSS2-scoped Teacher (out of scope
-- AND not admin/hod - should NOT be notified), a guardian WITH an
-- activated account, and a 'student' role member (used only for the
-- settings-RPC permission-gating test, holds no attendance.record.manage
-- at all). One student (JSS1/Sciences), linked to two guardians - one
-- with an account (reachable), one without (silently skipped, matching
-- record_payment's own established precedent).

begin;

select plan(24);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('ef100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ef-admin@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ef100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ef-teacher-jss1@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ef100000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ef-hod-jss2@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ef100000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ef-teacher-jss2@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ef100000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ef-guardian@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ef100000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ef-student-role@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('ef200000-0000-0000-0000-000000000001', 'ef-school', 'EF School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select 'ef200000-0000-0000-0000-000000000001'::uuid, m.id, 'active'
from public.modules m
where m.slug = 'attendance';

insert into public.user_profiles (id, auth_user_id, email, first_name, last_name, display_name, status) values
  ('ef300000-0000-0000-0000-000000000001', 'ef100000-0000-0000-0000-000000000001', 'ef-admin@example.test', 'Ef', 'Admin', 'Ef Admin', 'active'),
  ('ef300000-0000-0000-0000-000000000002', 'ef100000-0000-0000-0000-000000000002', 'ef-teacher-jss1@example.test', 'Ef', 'TeacherJ1', 'Ef TeacherJ1', 'active'),
  ('ef300000-0000-0000-0000-000000000003', 'ef100000-0000-0000-0000-000000000003', 'ef-hod-jss2@example.test', 'Ef', 'HodJ2', 'Ef HodJ2', 'active'),
  ('ef300000-0000-0000-0000-000000000004', 'ef100000-0000-0000-0000-000000000004', 'ef-teacher-jss2@example.test', 'Ef', 'TeacherJ2', 'Ef TeacherJ2', 'active'),
  ('ef300000-0000-0000-0000-000000000005', 'ef100000-0000-0000-0000-000000000005', 'ef-guardian@example.test', 'Ef', 'Guardian', 'Ef Guardian', 'active'),
  ('ef300000-0000-0000-0000-000000000006', 'ef100000-0000-0000-0000-000000000006', 'ef-student-role@example.test', 'Ef', 'StudentRole', 'Ef StudentRole', 'active');

insert into public.academic_levels (id, tenant_id, name, sequence) values
  ('ef400000-0000-0000-0000-000000000001', 'ef200000-0000-0000-0000-000000000001', 'EF JSS1', 1),
  ('ef400000-0000-0000-0000-000000000002', 'ef200000-0000-0000-0000-000000000001', 'EF JSS2', 2);

insert into public.departments (id, tenant_id, name) values
  ('ef500000-0000-0000-0000-000000000001', 'ef200000-0000-0000-0000-000000000001', 'EF Sciences');

insert into public.subjects (id, tenant_id, name, department_id) values
  ('ef600000-0000-0000-0000-000000000001', 'ef200000-0000-0000-0000-000000000001', 'EF Mathematics', 'ef500000-0000-0000-0000-000000000001');

insert into public.students (id, tenant_id, first_name, last_name, academic_level_id, department_id, status) values
  ('ef700000-0000-0000-0000-000000000001', 'ef200000-0000-0000-0000-000000000001', 'Ada', 'Ef1', 'ef400000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001', 'active');

insert into public.guardians (id, tenant_id, first_name, last_name, email, status) values
  ('ef800000-0000-0000-0000-000000000001', 'ef200000-0000-0000-0000-000000000001', 'Guardian', 'WithAccount', 'ef-guardian-with@example.test', 'active'),
  ('ef800000-0000-0000-0000-000000000002', 'ef200000-0000-0000-0000-000000000001', 'Guardian', 'NoAccount', 'ef-guardian-without@example.test', 'active');

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, scope)
select 'ef400000-0000-0000-0000-000000000011'::uuid, 'ef200000-0000-0000-0000-000000000001'::uuid, 'ef300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'ef400000-0000-0000-0000-000000000012'::uuid, 'ef200000-0000-0000-0000-000000000001'::uuid, 'ef300000-0000-0000-0000-000000000002'::uuid, rt.id, 'active',
  jsonb_build_object('academicLevelIds', jsonb_build_array('ef400000-0000-0000-0000-000000000001'))
from public.role_templates rt where rt.slug = 'teacher'
union all
select 'ef400000-0000-0000-0000-000000000013'::uuid, 'ef200000-0000-0000-0000-000000000001'::uuid, 'ef300000-0000-0000-0000-000000000003'::uuid, rt.id, 'active',
  jsonb_build_object('academicLevelIds', jsonb_build_array('ef400000-0000-0000-0000-000000000002'))
from public.role_templates rt where rt.slug = 'hod'
union all
select 'ef400000-0000-0000-0000-000000000014'::uuid, 'ef200000-0000-0000-0000-000000000001'::uuid, 'ef300000-0000-0000-0000-000000000004'::uuid, rt.id, 'active',
  jsonb_build_object('academicLevelIds', jsonb_build_array('ef400000-0000-0000-0000-000000000002'))
from public.role_templates rt where rt.slug = 'teacher'
union all
select 'ef400000-0000-0000-0000-000000000015'::uuid, 'ef200000-0000-0000-0000-000000000001'::uuid, 'ef300000-0000-0000-0000-000000000005'::uuid, rt.id, 'active', '{}'::jsonb
from public.role_templates rt where rt.slug = 'parent_guardian'
union all
select 'ef400000-0000-0000-0000-000000000016'::uuid, 'ef200000-0000-0000-0000-000000000001'::uuid, 'ef300000-0000-0000-0000-000000000006'::uuid, rt.id, 'active', '{}'::jsonb
from public.role_templates rt where rt.slug = 'student';

insert into public.guardian_accounts (tenant_id, guardian_id, user_profile_id, membership_id) values
  ('ef200000-0000-0000-0000-000000000001', 'ef800000-0000-0000-0000-000000000001', 'ef300000-0000-0000-0000-000000000005', 'ef400000-0000-0000-0000-000000000015');

insert into public.student_guardians (tenant_id, student_id, guardian_id, relationship_label) values
  ('ef200000-0000-0000-0000-000000000001', 'ef700000-0000-0000-0000-000000000001', 'ef800000-0000-0000-0000-000000000001', 'Parent'),
  ('ef200000-0000-0000-0000-000000000001', 'ef700000-0000-0000-0000-000000000001', 'ef800000-0000-0000-0000-000000000002', 'Parent');

-- ---------------------------------------------------------------------------
-- record_attendance: first absence - "marked absent" notification fan-out.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000001';

select lives_ok(
  $$select public.record_attendance(
    'ef200000-0000-0000-0000-000000000001', 'ef-school', 'ef600000-0000-0000-0000-000000000001',
    'ef400000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001', '2026-09-10'::date,
    '[{"studentId": "ef700000-0000-0000-0000-000000000001", "status": "absent"}]'::jsonb
  )$$,
  'record_attendance accepts an absent entry without error'
);

reset role;

select is(
  (select count(*)::int from public.notifications where tenant_id = 'ef200000-0000-0000-0000-000000000001' and category = 'attendance' and title = 'Student marked absent'),
  3,
  'exactly 3 "marked absent" notifications created: the guardian-with-account, the JSS1-scoped teacher, and the JSS2-scoped HOD'
);
select is(
  (select count(*)::int from public.notifications where recipient_profile_id = 'ef300000-0000-0000-0000-000000000005' and title = 'Student marked absent'),
  1,
  'the guardian WITH an account is notified'
);
select is(
  (select count(*)::int from public.notifications where recipient_profile_id = 'ef300000-0000-0000-0000-000000000002' and title = 'Student marked absent'),
  1,
  'the JSS1-scoped (in-scope) teacher is notified'
);
select is(
  (select count(*)::int from public.notifications where recipient_profile_id = 'ef300000-0000-0000-0000-000000000003' and title = 'Student marked absent'),
  1,
  'the JSS2-scoped HOD is notified anyway, via the role-slug branch, despite being out of scope'
);
select is(
  (select count(*)::int from public.notifications where recipient_profile_id = 'ef300000-0000-0000-0000-000000000004' and title = 'Student marked absent'),
  0,
  'the JSS2-scoped teacher (out of scope, not admin/hod) is NOT notified'
);
select is(
  (select count(*)::int from public.notifications where recipient_profile_id = 'ef300000-0000-0000-0000-000000000001' and title = 'Student marked absent'),
  0,
  'the acting admin is NOT notified about their own action (self-exclusion fix)'
);
select is(
  (select count(*)::int from public.guardians g where g.id = 'ef800000-0000-0000-0000-000000000002' and not exists (
    select 1 from public.notifications n join public.guardian_accounts ga on ga.user_profile_id = n.recipient_profile_id
    where ga.guardian_id = g.id
  )),
  1,
  'the guardian with NO account is silently skipped, not an error'
);

-- ---------------------------------------------------------------------------
-- Idempotence (Scope Decision 5): re-saving the SAME absent status does
-- not re-notify; a correction away and back DOES notify again.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000001';

select public.record_attendance(
  'ef200000-0000-0000-0000-000000000001', 'ef-school', 'ef600000-0000-0000-0000-000000000001',
  'ef400000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001', '2026-09-10'::date,
  '[{"studentId": "ef700000-0000-0000-0000-000000000001", "status": "absent"}]'::jsonb
);

reset role;

select is(
  (select count(*)::int from public.notifications where tenant_id = 'ef200000-0000-0000-0000-000000000001' and category = 'attendance' and title = 'Student marked absent'),
  3,
  're-saving the same student as absent again does not create duplicate notifications'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000001';

select public.record_attendance(
  'ef200000-0000-0000-0000-000000000001', 'ef-school', 'ef600000-0000-0000-0000-000000000001',
  'ef400000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001', '2026-09-10'::date,
  '[{"studentId": "ef700000-0000-0000-0000-000000000001", "status": "present"}]'::jsonb
);

reset role;

select is(
  (select count(*)::int from public.notifications where tenant_id = 'ef200000-0000-0000-0000-000000000001' and category = 'attendance' and title = 'Student marked absent'),
  3,
  'correcting the student to present creates no new absence notification'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000001';

select public.record_attendance(
  'ef200000-0000-0000-0000-000000000001', 'ef-school', 'ef600000-0000-0000-0000-000000000001',
  'ef400000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001', '2026-09-10'::date,
  '[{"studentId": "ef700000-0000-0000-0000-000000000001", "status": "absent"}]'::jsonb
);

reset role;

select is(
  (select count(*)::int from public.notifications where tenant_id = 'ef200000-0000-0000-0000-000000000001' and category = 'attendance' and title = 'Student marked absent'),
  6,
  'a correction BACK to absent (a genuine new transition) notifies again - 3 more, 6 total'
);

-- A student marked present/late on a DIFFERENT session never creates an
-- absence notification at all.
insert into public.attendance_sessions (
  id, tenant_id, subject_id, academic_level_id, department_id, session_date, created_by_profile_id
) values (
  'ef900000-0000-0000-0000-000000000099', 'ef200000-0000-0000-0000-000000000001',
  'ef600000-0000-0000-0000-000000000001', 'ef400000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001',
  '2026-09-11'::date, 'ef300000-0000-0000-0000-000000000001'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000001';

select public.record_attendance(
  'ef200000-0000-0000-0000-000000000001', 'ef-school', 'ef600000-0000-0000-0000-000000000001',
  'ef400000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001', '2026-09-11'::date,
  '[{"studentId": "ef700000-0000-0000-0000-000000000001", "status": "late"}]'::jsonb
);

reset role;

select is(
  (select count(*)::int from public.notifications where tenant_id = 'ef200000-0000-0000-0000-000000000001' and category = 'attendance' and title = 'Student marked absent'),
  6,
  'marking the student late (not absent) creates no new absence notification'
);

-- ---------------------------------------------------------------------------
-- Code review fix: self-exclusion must also apply to the GUARDIAN branch,
-- not just the staff branch - link the acting admin as a guardian of the
-- same student, then confirm they still receive nothing despite now
-- matching both the guardian AND the (self-excluded) staff branch.
-- ---------------------------------------------------------------------------

insert into public.guardians (id, tenant_id, first_name, last_name, email, status) values
  ('ef800000-0000-0000-0000-000000000003', 'ef200000-0000-0000-0000-000000000001', 'Admin', 'AsGuardian', 'ef-admin@example.test', 'active');

insert into public.guardian_accounts (tenant_id, guardian_id, user_profile_id, membership_id) values
  ('ef200000-0000-0000-0000-000000000001', 'ef800000-0000-0000-0000-000000000003', 'ef300000-0000-0000-0000-000000000001', 'ef400000-0000-0000-0000-000000000011');

insert into public.student_guardians (tenant_id, student_id, guardian_id, relationship_label) values
  ('ef200000-0000-0000-0000-000000000001', 'ef700000-0000-0000-0000-000000000001', 'ef800000-0000-0000-0000-000000000003', 'Parent');

insert into public.attendance_sessions (
  id, tenant_id, subject_id, academic_level_id, department_id, session_date, created_by_profile_id
) values (
  'ef900000-0000-0000-0000-000000000095', 'ef200000-0000-0000-0000-000000000001',
  'ef600000-0000-0000-0000-000000000001', 'ef400000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001',
  '2026-09-15'::date, 'ef300000-0000-0000-0000-000000000001'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000001';

select public.record_attendance(
  'ef200000-0000-0000-0000-000000000001', 'ef-school', 'ef600000-0000-0000-0000-000000000001',
  'ef400000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001', '2026-09-15'::date,
  '[{"studentId": "ef700000-0000-0000-0000-000000000001", "status": "absent"}]'::jsonb
);

reset role;

select is(
  (select count(*)::int from public.notifications where tenant_id = 'ef200000-0000-0000-0000-000000000001' and category = 'attendance' and recipient_profile_id = 'ef300000-0000-0000-0000-000000000001'),
  0,
  'the acting admin - now ALSO a linked guardian of the same student - still receives nothing via either branch (guardian self-exclusion fix)'
);

-- ---------------------------------------------------------------------------
-- Threshold crossing (AC2, Scope Decision 7): set a low threshold, confirm
-- it fires exactly once, at the exact crossing point.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000001';

select public.set_attendance_notification_settings(
  'ef200000-0000-0000-0000-000000000001', 'ef-school', 3, 30
);

reset role;

-- The student has exactly 1 absent ROW so far (2026-09-10's session was
-- toggled absent/present/absent, but the unique (session, student)
-- constraint means all those toggles are the SAME row, not three). A
-- second absence on a NEW date (09-12) brings the real count to 2 - still
-- below the threshold of 3, so no threshold notification yet.
insert into public.attendance_sessions (
  id, tenant_id, subject_id, academic_level_id, department_id, session_date, created_by_profile_id
) values (
  'ef900000-0000-0000-0000-000000000098', 'ef200000-0000-0000-0000-000000000001',
  'ef600000-0000-0000-0000-000000000001', 'ef400000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001',
  '2026-09-12'::date, 'ef300000-0000-0000-0000-000000000001'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000001';

select public.record_attendance(
  'ef200000-0000-0000-0000-000000000001', 'ef-school', 'ef600000-0000-0000-0000-000000000001',
  'ef400000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001', '2026-09-12'::date,
  '[{"studentId": "ef700000-0000-0000-0000-000000000001", "status": "absent"}]'::jsonb
);

reset role;

select is(
  (select count(*)::int from public.notifications where tenant_id = 'ef200000-0000-0000-0000-000000000001' and category = 'attendance' and title = 'Attendance pattern alert'),
  0,
  'the second distinct absence (count=2) is still below the threshold of 3 - no threshold notification yet'
);

-- A THIRD distinct absence (09-13) brings the real count to 3 - this is
-- the exact moment the threshold notification should fire.
insert into public.attendance_sessions (
  id, tenant_id, subject_id, academic_level_id, department_id, session_date, created_by_profile_id
) values (
  'ef900000-0000-0000-0000-000000000097', 'ef200000-0000-0000-0000-000000000001',
  'ef600000-0000-0000-0000-000000000001', 'ef400000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001',
  '2026-09-13'::date, 'ef300000-0000-0000-0000-000000000001'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000001';

select public.record_attendance(
  'ef200000-0000-0000-0000-000000000001', 'ef-school', 'ef600000-0000-0000-0000-000000000001',
  'ef400000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001', '2026-09-13'::date,
  '[{"studentId": "ef700000-0000-0000-0000-000000000001", "status": "absent"}]'::jsonb
);

reset role;

select is(
  (select count(*)::int from public.notifications where tenant_id = 'ef200000-0000-0000-0000-000000000001' and category = 'attendance' and title = 'Attendance pattern alert'),
  3,
  'the threshold notification fires exactly once (one per non-self-excluded recipient: guardian + JSS1 teacher + JSS2 HOD) at the exact moment the count reaches 3'
);

-- A FOURTH distinct absence (past the threshold) must NOT fire a second
-- round of threshold notifications.
insert into public.attendance_sessions (
  id, tenant_id, subject_id, academic_level_id, department_id, session_date, created_by_profile_id
) values (
  'ef900000-0000-0000-0000-000000000096', 'ef200000-0000-0000-0000-000000000001',
  'ef600000-0000-0000-0000-000000000001', 'ef400000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001',
  '2026-09-14'::date, 'ef300000-0000-0000-0000-000000000001'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000001';

select public.record_attendance(
  'ef200000-0000-0000-0000-000000000001', 'ef-school', 'ef600000-0000-0000-0000-000000000001',
  'ef400000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001', '2026-09-14'::date,
  '[{"studentId": "ef700000-0000-0000-0000-000000000001", "status": "absent"}]'::jsonb
);

reset role;

select is(
  (select count(*)::int from public.notifications where tenant_id = 'ef200000-0000-0000-0000-000000000001' and category = 'attendance' and title = 'Attendance pattern alert'),
  3,
  'a FOURTH distinct absence past the threshold does not fire a second round of threshold notifications'
);

-- ---------------------------------------------------------------------------
-- get_attendance_notification_settings / set_attendance_notification_settings
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000001';

create temporary table ef_settings_after_set as
select * from public.get_attendance_notification_settings('ef200000-0000-0000-0000-000000000001', 'ef-school');

reset role;

select is(
  (select absence_threshold_count from ef_settings_after_set),
  3,
  'get_attendance_notification_settings returns the configured count after set_attendance_notification_settings'
);
select is(
  (select absence_threshold_window_days from ef_settings_after_set),
  30,
  'get_attendance_notification_settings returns the configured window after set_attendance_notification_settings'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select public.set_attendance_notification_settings('ef200000-0000-0000-0000-000000000001', 'ef-school', 0, 30)$$,
  'ATTENDANCE_NOTIFICATION_INVALID_THRESHOLD',
  'a zero/non-positive absence count is rejected'
);
select throws_ok(
  $$select public.set_attendance_notification_settings('ef200000-0000-0000-0000-000000000001', 'ef-school', 3, 0)$$,
  'ATTENDANCE_NOTIFICATION_INVALID_WINDOW',
  'a zero/non-positive window is rejected'
);

reset role;

-- A tenant with no settings row at all gets the hardcoded defaults - the
-- SAME admin profile, a second membership on a second tenant (a real
-- profile can belong to multiple tenants).
insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('ef200000-0000-0000-0000-000000000002', 'ef-school-nosettings', 'EF School No Settings', 'school', 'active');
insert into public.tenant_modules (tenant_id, module_id, status)
select 'ef200000-0000-0000-0000-000000000002'::uuid, m.id, 'active'
from public.modules m where m.slug = 'attendance';
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ef200000-0000-0000-0000-000000000002'::uuid, 'ef300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator';

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000001';

create temporary table ef_settings_default as
select * from public.get_attendance_notification_settings('ef200000-0000-0000-0000-000000000002', 'ef-school-nosettings');

reset role;

select is(
  (select absence_threshold_count from ef_settings_default),
  3,
  'a tenant with no settings row gets the hardcoded default count (3)'
);
select is(
  (select absence_threshold_window_days from ef_settings_default),
  30,
  'a tenant with no settings row gets the hardcoded default window (30)'
);

-- ---------------------------------------------------------------------------
-- Permission gating: a 'student' role member holds no attendance.record.manage.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000006';

select throws_ok(
  $$select public.get_attendance_notification_settings('ef200000-0000-0000-0000-000000000001', 'ef-school')$$,
  'ATTENDANCE_FORBIDDEN',
  'a profile with no attendance.record.manage is forbidden from get_attendance_notification_settings'
);
select throws_ok(
  $$select public.set_attendance_notification_settings('ef200000-0000-0000-0000-000000000001', 'ef-school', 5, 60)$$,
  'ATTENDANCE_FORBIDDEN',
  'a profile with no attendance.record.manage is forbidden from set_attendance_notification_settings'
);

reset role;

select * from finish();
rollback;
