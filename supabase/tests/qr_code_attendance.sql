-- S17-2 (Epic 13, Story 13.2): QR code attendance.
--
-- Fixtures: one tenant (attendance + records modules active), two academic
-- levels (JSS1/JSS2, to exercise scope restriction and roster rejection),
-- one department, a subject, an unrestricted School Administrator, a
-- School Administrator membership scoped to JSS1 only (to prove
-- issue_or_rotate_student_qr_token's scope re-check actually restricts,
-- not just accepts everything), and a Teacher (holds records.student.read
-- but not .manage, to prove the permission gate rejects them outright).
-- Three students: two in JSS1, one in JSS2 (used to prove a scanned
-- student outside the session's roster is rejected).

begin;

select plan(27);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('ea100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ea-admin@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ea100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ea-admin-jss1-only@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ea100000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ea-teacher@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('ea200000-0000-0000-0000-000000000001', 'ea-school', 'DQ School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select 'ea200000-0000-0000-0000-000000000001'::uuid, m.id, 'active'
from public.modules m
where m.slug in ('attendance', 'records');

insert into public.user_profiles (id, auth_user_id, email, first_name, last_name, display_name, status) values
  ('ea300000-0000-0000-0000-000000000001', 'ea100000-0000-0000-0000-000000000001', 'ea-admin@example.test', 'Dq', 'Admin', 'Dq Admin', 'active'),
  ('ea300000-0000-0000-0000-000000000002', 'ea100000-0000-0000-0000-000000000002', 'ea-admin-jss1-only@example.test', 'Dq', 'AdminJ1', 'Dq AdminJ1', 'active'),
  ('ea300000-0000-0000-0000-000000000003', 'ea100000-0000-0000-0000-000000000003', 'ea-teacher@example.test', 'Dq', 'Teacher', 'Dq Teacher', 'active');

insert into public.academic_levels (id, tenant_id, name, sequence) values
  ('ea400000-0000-0000-0000-000000000001', 'ea200000-0000-0000-0000-000000000001', 'DQ JSS1', 1),
  ('ea400000-0000-0000-0000-000000000002', 'ea200000-0000-0000-0000-000000000001', 'DQ JSS2', 2);

insert into public.departments (id, tenant_id, name) values
  ('ea500000-0000-0000-0000-000000000001', 'ea200000-0000-0000-0000-000000000001', 'DQ Sciences');

insert into public.subjects (id, tenant_id, name, department_id) values
  ('ea600000-0000-0000-0000-000000000001', 'ea200000-0000-0000-0000-000000000001', 'DQ Mathematics', 'ea500000-0000-0000-0000-000000000001');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ea200000-0000-0000-0000-000000000001'::uuid, 'ea300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'ea200000-0000-0000-0000-000000000001'::uuid, 'ea300000-0000-0000-0000-000000000003'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'teacher';

-- A second School Administrator MEMBERSHIP scoped to JSS1 only (scope
-- lives on the membership, not the role - same trick 13.1's own fixture
-- uses for its JSS1-only teacher).
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ea200000-0000-0000-0000-000000000001'::uuid, 'ea300000-0000-0000-0000-000000000002'::uuid, rt.id, 'active',
  jsonb_build_object('academicLevelIds', jsonb_build_array('ea400000-0000-0000-0000-000000000001'))
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.students (id, tenant_id, first_name, last_name, academic_level_id, department_id, status) values
  ('ea700000-0000-0000-0000-000000000001', 'ea200000-0000-0000-0000-000000000001', 'Ada', 'JSS1A', 'ea400000-0000-0000-0000-000000000001', null, 'active'),
  ('ea700000-0000-0000-0000-000000000002', 'ea200000-0000-0000-0000-000000000001', 'Bola', 'JSS1B', 'ea400000-0000-0000-0000-000000000001', null, 'active'),
  ('ea700000-0000-0000-0000-000000000003', 'ea200000-0000-0000-0000-000000000001', 'Chi', 'JSS2A', 'ea400000-0000-0000-0000-000000000002', null, 'active'),
  -- Code review fix coverage: a non-active student (withdrawn), and two
  -- fresh active JSS1 students for the batch-issue RPC tests below.
  ('ea700000-0000-0000-0000-000000000004', 'ea200000-0000-0000-0000-000000000001', 'Femi', 'JSS1C', 'ea400000-0000-0000-0000-000000000001', null, 'active'),
  ('ea700000-0000-0000-0000-000000000005', 'ea200000-0000-0000-0000-000000000001', 'Ngozi', 'JSS1D', 'ea400000-0000-0000-0000-000000000001', null, 'active'),
  ('ea700000-0000-0000-0000-000000000006', 'ea200000-0000-0000-0000-000000000001', 'Tunde', 'WITHDRAWN', 'ea400000-0000-0000-0000-000000000001', null, 'withdrawn');

-- ---------------------------------------------------------------------------
-- qr_token partial unique index actually rejects a duplicate value.
-- ---------------------------------------------------------------------------

update public.students set qr_token = 'ea-pre-existing-token' where id = 'ea700000-0000-0000-0000-000000000003';

select throws_ok(
  $$update public.students set qr_token = 'ea-pre-existing-token' where id = 'ea700000-0000-0000-0000-000000000002'$$,
  '23505',
  null,
  'the partial unique index on students.qr_token rejects a duplicate value'
);

update public.students set qr_token = null where id = 'ea700000-0000-0000-0000-000000000003';

-- ---------------------------------------------------------------------------
-- issue_or_rotate_student_qr_token: issue, idempotent re-issue, forced
-- rotate actually changes the token, and permission/scope gating.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000001';

create temporary table ea_issue_call as
select * from public.issue_or_rotate_student_qr_token(
  'ea200000-0000-0000-0000-000000000001', 'ea-school', 'ea700000-0000-0000-0000-000000000001', false
);

reset role;

select isnt(
  (select qr_token from ea_issue_call),
  null,
  'issue_or_rotate_student_qr_token issues a non-null token on first call'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000001';

create temporary table ea_reissue_call as
select * from public.issue_or_rotate_student_qr_token(
  'ea200000-0000-0000-0000-000000000001', 'ea-school', 'ea700000-0000-0000-0000-000000000001', false
);

reset role;

select is(
  (select qr_token from ea_reissue_call),
  (select qr_token from ea_issue_call),
  'a second non-forced call returns the SAME token unchanged (idempotent "ensure issued")'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000001';

create temporary table ea_rotate_call as
select * from public.issue_or_rotate_student_qr_token(
  'ea200000-0000-0000-0000-000000000001', 'ea-school', 'ea700000-0000-0000-0000-000000000001', true
);

reset role;

select isnt(
  (select qr_token from ea_rotate_call),
  (select qr_token from ea_issue_call),
  'a forced rotate issues a genuinely NEW token, different from the old one (AC2)'
);

select is(
  (
    select count(*)::integer from public.audit_events
    where tenant_id = 'ea200000-0000-0000-0000-000000000001'
      and action = 'attendance.qr_token_rotated'
  ),
  1,
  'exactly one qr_token_rotated audit event exists - the forced rotate, not the two non-forced issue calls'
);

-- A Teacher holds records.student.read but not .manage - rejected outright.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000003';

select throws_ok(
  $$select public.issue_or_rotate_student_qr_token('ea200000-0000-0000-0000-000000000001', 'ea-school', 'ea700000-0000-0000-0000-000000000001', false)$$,
  'STUDENT_RECORD_FORBIDDEN',
  'a Teacher without records.student.manage is rejected outright'
);

reset role;

-- The JSS1-only School Administrator membership can issue for a JSS1
-- student but not a JSS2 one - has_student_scope re-check actually bites.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000002';

select lives_ok(
  $$select public.issue_or_rotate_student_qr_token('ea200000-0000-0000-0000-000000000001', 'ea-school', 'ea700000-0000-0000-0000-000000000001', false)$$,
  'the JSS1-scoped admin CAN issue a token for a JSS1 student'
);

select throws_ok(
  $$select public.issue_or_rotate_student_qr_token('ea200000-0000-0000-0000-000000000001', 'ea-school', 'ea700000-0000-0000-0000-000000000003', false)$$,
  'STUDENT_RECORD_SCOPE_DENIED',
  'the JSS1-scoped admin is rejected from issuing a token for a JSS2 student (out of scope)'
);

reset role;

-- ---------------------------------------------------------------------------
-- record_qr_attendance: happy path, idempotent re-scan, invalid token,
-- roster rejection.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000003';

create temporary table ea_scan_call as
select * from public.record_qr_attendance(
  'ea200000-0000-0000-0000-000000000001', 'ea-school',
  (select qr_token from ea_rotate_call),
  'ea600000-0000-0000-0000-000000000001', 'ea400000-0000-0000-0000-000000000001', null,
  '2026-09-25'::date
);

reset role;

select is(
  (select already_recorded from ea_scan_call),
  false,
  'the first scan is NOT already_recorded'
);

select is(
  (
    select status from public.attendance_records
    where attendance_session_id = (select attendance_session_id from ea_scan_call)
      and student_id = 'ea700000-0000-0000-0000-000000000001'
  ),
  'present',
  'the scanned student is recorded present via method=qr'
);

select is(
  (
    select method from public.attendance_records
    where attendance_session_id = (select attendance_session_id from ea_scan_call)
      and student_id = 'ea700000-0000-0000-0000-000000000001'
  ),
  'qr',
  'the widened method check constraint accepted ''qr'''
);

-- Re-scanning the SAME student for the SAME session is idempotent, not an
-- error and not a duplicate row (Scope Decision 10).
set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000003';

create temporary table ea_rescan_call as
select * from public.record_qr_attendance(
  'ea200000-0000-0000-0000-000000000001', 'ea-school',
  (select qr_token from ea_rotate_call),
  'ea600000-0000-0000-0000-000000000001', 'ea400000-0000-0000-0000-000000000001', null,
  '2026-09-25'::date
);

reset role;

select is(
  (select already_recorded from ea_rescan_call),
  true,
  're-scanning the same student for the same session reports already_recorded = true'
);

select is(
  (
    select count(*)::integer from public.attendance_records
    where attendance_session_id = (select attendance_session_id from ea_scan_call)
      and student_id = 'ea700000-0000-0000-0000-000000000001'
  ),
  1,
  'the re-scan does not create a duplicate attendance_records row'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000003';

select throws_ok(
  $$select public.record_qr_attendance('ea200000-0000-0000-0000-000000000001', 'ea-school', 'not-a-real-token', 'ea600000-0000-0000-0000-000000000001', 'ea400000-0000-0000-0000-000000000001', null, '2026-09-25'::date)$$,
  'ATTENDANCE_QR_TOKEN_INVALID',
  'an unrecognized token is rejected'
);

reset role;

-- Issue a token for the JSS2 student, then try scanning it into a JSS1
-- session - real student, real token, wrong roster.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000001';

create temporary table ea_jss2_issue as
select * from public.issue_or_rotate_student_qr_token(
  'ea200000-0000-0000-0000-000000000001', 'ea-school', 'ea700000-0000-0000-0000-000000000003', false
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000003';

select throws_ok(
  format(
    $$select public.record_qr_attendance('ea200000-0000-0000-0000-000000000001', 'ea-school', %L, 'ea600000-0000-0000-0000-000000000001', 'ea400000-0000-0000-0000-000000000001', null, '2026-09-25'::date)$$,
    (select qr_token from ea_jss2_issue)
  ),
  'ATTENDANCE_QR_STUDENT_NOT_IN_ROSTER',
  'a real token for a JSS2 student is rejected when scanned into a JSS1 session'
);

reset role;

-- ---------------------------------------------------------------------------
-- Code review fix coverage.
-- ---------------------------------------------------------------------------

-- issue_or_rotate_student_qr_token now blocks a non-active student -
-- resolved decision-needed finding: printing a card that can never scan
-- successfully is blocked at issuance rather than silently allowed.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select public.issue_or_rotate_student_qr_token('ea200000-0000-0000-0000-000000000001', 'ea-school', 'ea700000-0000-0000-0000-000000000006', false)$$,
  'STUDENT_RECORD_STUDENT_NOT_ACTIVE',
  'issuing a token for a withdrawn (non-active) student is rejected'
);

reset role;

-- issue_or_rotate_student_qr_tokens_batch: happy path issues both
-- students a real token in one call.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000001';

create temporary table ea_batch_issue as
select * from public.issue_or_rotate_student_qr_tokens_batch(
  'ea200000-0000-0000-0000-000000000001', 'ea-school',
  array['ea700000-0000-0000-0000-000000000004', 'ea700000-0000-0000-0000-000000000005']::uuid[]
);

reset role;

select is(
  (select count(*)::integer from ea_batch_issue where qr_token is not null),
  2,
  'issue_or_rotate_student_qr_tokens_batch issues a non-null token for both students in one call'
);

-- Duplicate ids in the request are deduped, not treated as two students.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000001';

select is(
  (
    select count(*)::integer from public.issue_or_rotate_student_qr_tokens_batch(
      'ea200000-0000-0000-0000-000000000001', 'ea-school',
      array['ea700000-0000-0000-0000-000000000004', 'ea700000-0000-0000-0000-000000000004']::uuid[]
    )
  ),
  1,
  'issue_or_rotate_student_qr_tokens_batch dedupes a repeated id in the request'
);

reset role;

-- A Teacher (records.student.read but not .manage) is rejected outright,
-- same gate as the single-student RPC.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000003';

select throws_ok(
  $$select public.issue_or_rotate_student_qr_tokens_batch('ea200000-0000-0000-0000-000000000001', 'ea-school', array['ea700000-0000-0000-0000-000000000004']::uuid[])$$,
  'STUDENT_RECORD_FORBIDDEN',
  'a Teacher without records.student.manage is rejected from the batch RPC too'
);

reset role;

-- A batch containing one valid student and one non-active student fails
-- entirely (single-transaction rollback) - the valid student's
-- already-issued token from the happy-path call above is left untouched,
-- proving no partial mutation survived the failure.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select public.issue_or_rotate_student_qr_tokens_batch('ea200000-0000-0000-0000-000000000001', 'ea-school', array['ea700000-0000-0000-0000-000000000004', 'ea700000-0000-0000-0000-000000000006']::uuid[])$$,
  'STUDENT_RECORD_STUDENT_NOT_ACTIVE',
  'a batch mixing a valid and a non-active student is rejected entirely'
);

reset role;

select is(
  (select qr_token from public.students where id = 'ea700000-0000-0000-0000-000000000004'),
  (select qr_token from ea_batch_issue where student_id = 'ea700000-0000-0000-0000-000000000004'),
  'the valid student''s token from the earlier successful batch call is unchanged after the failed mixed batch (real rollback, not a partial commit)'
);

-- record_qr_attendance: the NULL-propagation roster bug. Bola has no
-- department assigned; scanning her into a department-scoped session
-- (department_id is NOT null) must be rejected, not silently accepted.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000001';

create temporary table ea_bola_issue as
select * from public.issue_or_rotate_student_qr_token(
  'ea200000-0000-0000-0000-000000000001', 'ea-school', 'ea700000-0000-0000-0000-000000000002', false
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000003';

select throws_ok(
  format(
    $$select public.record_qr_attendance('ea200000-0000-0000-0000-000000000001', 'ea-school', %L, 'ea600000-0000-0000-0000-000000000001', 'ea400000-0000-0000-0000-000000000001', 'ea500000-0000-0000-0000-000000000001', '2026-09-25'::date)$$,
    (select qr_token from ea_bola_issue)
  ),
  'ATTENDANCE_QR_STUDENT_NOT_IN_ROSTER',
  'a department-less student is rejected (not silently accepted via NULL-propagation) when scanned into a department-scoped session'
);

reset role;

-- record_qr_attendance: a student already marked present via MANUAL entry
-- (13.1) is correctly reported already_recorded = true on a QR re-scan,
-- and the record's method is NOT silently overwritten to 'qr'.
insert into public.attendance_sessions (
  id, tenant_id, subject_id, academic_level_id, department_id, session_date, created_by_profile_id
) values (
  'ea900000-0000-0000-0000-000000000001', 'ea200000-0000-0000-0000-000000000001',
  'ea600000-0000-0000-0000-000000000001', 'ea400000-0000-0000-0000-000000000001', null,
  '2026-09-24'::date, 'ea300000-0000-0000-0000-000000000001'
);

insert into public.attendance_records (
  tenant_id, attendance_session_id, student_id, status, method, recorded_by_profile_id
) values (
  'ea200000-0000-0000-0000-000000000001', 'ea900000-0000-0000-0000-000000000001',
  'ea700000-0000-0000-0000-000000000004', 'present', 'manual', 'ea300000-0000-0000-0000-000000000001'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000003';

create temporary table ea_manual_rescan as
select * from public.record_qr_attendance(
  'ea200000-0000-0000-0000-000000000001', 'ea-school',
  (select qr_token from ea_batch_issue where student_id = 'ea700000-0000-0000-0000-000000000004'),
  'ea600000-0000-0000-0000-000000000001', 'ea400000-0000-0000-0000-000000000001', null,
  '2026-09-24'::date
);

reset role;

select is(
  (select already_recorded from ea_manual_rescan),
  true,
  'QR-scanning a student already marked present via MANUAL entry reports already_recorded = true'
);

select is(
  (
    select method from public.attendance_records
    where attendance_session_id = 'ea900000-0000-0000-0000-000000000001'
      and student_id = 'ea700000-0000-0000-0000-000000000004'
  ),
  'manual',
  'the pre-existing MANUAL record''s method is preserved, not silently overwritten to ''qr'''
);

-- get_students_for_id_cards: a Teacher (records.student.read but not
-- .manage) is rejected - the id-cards Edge Function's own real
-- authorization boundary, previously missing entirely.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000003';

select throws_ok(
  $$select * from public.get_students_for_id_cards('ea200000-0000-0000-0000-000000000001', 'ea-school', array['ea700000-0000-0000-0000-000000000004']::uuid[])$$,
  'STUDENT_RECORD_FORBIDDEN',
  'a Teacher without records.student.manage cannot call get_students_for_id_cards'
);

reset role;

-- Results come back in the CALLER's requested order (Ngozi first, Femi
-- second - reversed from insertion order), not an arbitrary db order.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000001';

create temporary table ea_id_cards_call as
select * from public.get_students_for_id_cards(
  'ea200000-0000-0000-0000-000000000001', 'ea-school',
  array['ea700000-0000-0000-0000-000000000005', 'ea700000-0000-0000-0000-000000000004']::uuid[]
);

reset role;

select is(
  (select array_agg(id) from ea_id_cards_call),
  array['ea700000-0000-0000-0000-000000000005', 'ea700000-0000-0000-0000-000000000004']::uuid[],
  'get_students_for_id_cards returns rows in the caller''s requested order'
);

-- A duplicate id in the request is deduped to one row, not a mismatch.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ea100000-0000-0000-0000-000000000001';

select is(
  (
    select count(*)::integer from public.get_students_for_id_cards(
      'ea200000-0000-0000-0000-000000000001', 'ea-school',
      array['ea700000-0000-0000-0000-000000000004', 'ea700000-0000-0000-0000-000000000004']::uuid[]
    )
  ),
  1,
  'get_students_for_id_cards dedupes a repeated id in the request'
);

reset role;

select * from finish();

rollback;
