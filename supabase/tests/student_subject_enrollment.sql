-- S4-6 (Epic 3, Story 3.6): Manage student-subject enrollment.
--
-- Fixtures: one tenant, two academic levels (SS1/SS2), one elective
-- subject (no department, deliberately cross-level - "Economics") and one
-- ordinary subject with no enrollment data at all ("Biology", used to
-- prove backward compatibility). A School Administrator (unrestricted,
-- holds academic_structure.enrollment.manage) and a Teacher (unrestricted
-- scope, but only academic_structure.enrollment.read by default - Scope
-- Decision 3's own role split). Three students: two in SS1, one in SS2 -
-- the cross-level enrollment below deliberately mixes an SS1 and an SS2
-- student into the same subject, the exact scenario this whole story
-- exists to support ("SS3A + SS2A together").

begin;

select plan(23);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('e5100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sse-admin@example.test', '', now(), now(), now(), '{}', '{}'),
  ('e5100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sse-teacher@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('e5200000-0000-0000-0000-000000000001', 'sse-school', 'SSE School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t, public.modules m
where t.id = 'e5200000-0000-0000-0000-000000000001'
  and m.slug = 'attendance';

insert into public.user_profiles (id, auth_user_id, email, first_name, last_name, display_name, status) values
  ('e5300000-0000-0000-0000-000000000001', 'e5100000-0000-0000-0000-000000000001', 'sse-admin@example.test', 'Sse', 'Admin', 'Sse Admin', 'active'),
  ('e5300000-0000-0000-0000-000000000002', 'e5100000-0000-0000-0000-000000000002', 'sse-teacher@example.test', 'Sse', 'Teacher', 'Sse Teacher', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'e5200000-0000-0000-0000-000000000001'::uuid, 'e5300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'e5200000-0000-0000-0000-000000000001'::uuid, 'e5300000-0000-0000-0000-000000000002'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'teacher';

insert into public.academic_levels (id, tenant_id, name, sequence) values
  ('e5400000-0000-0000-0000-000000000001', 'e5200000-0000-0000-0000-000000000001', 'SSE SS1', 1),
  ('e5400000-0000-0000-0000-000000000002', 'e5200000-0000-0000-0000-000000000001', 'SSE SS2', 2);

insert into public.subjects (id, tenant_id, name) values
  ('e5600000-0000-0000-0000-000000000001', 'e5200000-0000-0000-0000-000000000001', 'SSE Biology (no enrollment)'),
  ('e5600000-0000-0000-0000-000000000002', 'e5200000-0000-0000-0000-000000000001', 'SSE Economics (cross-level elective)');

insert into public.students (id, tenant_id, first_name, last_name, academic_level_id, status) values
  ('e5700000-0000-0000-0000-000000000001', 'e5200000-0000-0000-0000-000000000001', 'Ade', 'SS1A', 'e5400000-0000-0000-0000-000000000001', 'active'),
  ('e5700000-0000-0000-0000-000000000002', 'e5200000-0000-0000-0000-000000000001', 'Bisi', 'SS1B', 'e5400000-0000-0000-0000-000000000001', 'active'),
  ('e5700000-0000-0000-0000-000000000003', 'e5200000-0000-0000-0000-000000000001', 'Chidi', 'SS2A', 'e5400000-0000-0000-0000-000000000002', 'active');

-- ---------------------------------------------------------------------------
-- Permission catalog (Scope Decision 3).
-- ---------------------------------------------------------------------------

select is(
  (select count(*)::integer from public.permissions where code in ('academic_structure.enrollment.read', 'academic_structure.enrollment.manage')),
  2,
  'both enrollment permission codes exist'
);

select is(
  (
    select count(*)::integer from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug in ('school_administrator', 'ict_administrator', 'hod')
      and p.code in ('academic_structure.enrollment.read', 'academic_structure.enrollment.manage')
      and rtp.granted = true
  ),
  6,
  'school_administrator/ict_administrator/hod all hold BOTH enrollment codes (2 codes x 3 roles)'
);

select is(
  (
    select count(*)::integer from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'teacher'
      and p.code = 'academic_structure.enrollment.manage'
      and rtp.granted = true
  ),
  0,
  'teacher does NOT hold the .manage code by default (read-only, Scope Decision 3)'
);

-- ---------------------------------------------------------------------------
-- subjects_select_permitted widened: a Teacher (who only holds
-- academic_structure.enrollment.read, never academic_structure.read) can
-- still SELECT subjects directly - the dev-agent RLS fix this story made.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'e5100000-0000-0000-0000-000000000002';

select is(
  (select count(*)::integer from public.subjects where tenant_id = 'e5200000-0000-0000-0000-000000000001'),
  2,
  'a Teacher holding only enrollment.read can SELECT subjects directly (RLS widened)'
);

reset role;

-- ---------------------------------------------------------------------------
-- enroll_student_in_subject - idempotent, cross-level, audited.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'e5100000-0000-0000-0000-000000000001';

select * from public.enroll_student_in_subject(
  'e5200000-0000-0000-0000-000000000001', 'sse-school',
  'e5700000-0000-0000-0000-000000000001', 'e5600000-0000-0000-0000-000000000002'
);
select * from public.enroll_student_in_subject(
  'e5200000-0000-0000-0000-000000000001', 'sse-school',
  'e5700000-0000-0000-0000-000000000003', 'e5600000-0000-0000-0000-000000000002'
);
-- Re-enroll the SAME student - must not error, must not duplicate.
select * from public.enroll_student_in_subject(
  'e5200000-0000-0000-0000-000000000001', 'sse-school',
  'e5700000-0000-0000-0000-000000000001', 'e5600000-0000-0000-0000-000000000002'
);

reset role;

select is(
  (select count(*)::integer from public.student_subject_enrollments where subject_id = 'e5600000-0000-0000-0000-000000000002' and status = 'active'),
  2,
  'exactly 2 active enrollment rows exist after enrolling 2 students (one re-enrolled, no duplicate)'
);

select is(
  (
    select count(*)::integer from public.audit_events
    where tenant_id = 'e5200000-0000-0000-0000-000000000001'
      and action = 'academic_structure.student_enrolled'
  ),
  3,
  'one audit_events row per enroll call (3 calls, including the idempotent re-enroll)'
);

-- ---------------------------------------------------------------------------
-- subject_roster_student_ids - the central backward-compatibility
-- property: Biology (no enrollment) falls back to level derivation;
-- Economics (enrollment-backed) returns the enrolled, CROSS-LEVEL set
-- regardless of the level argument passed.
-- ---------------------------------------------------------------------------

select is(
  (
    select count(*)::integer from public.subject_roster_student_ids(
      'e5200000-0000-0000-0000-000000000001', 'e5600000-0000-0000-0000-000000000001',
      'e5400000-0000-0000-0000-000000000001', null
    )
  ),
  2,
  'Biology (no enrollment) falls back to SS1-level derivation: 2 students (Ade, Bisi)'
);

select is(
  (
    select count(*)::integer from public.subject_roster_student_ids(
      'e5200000-0000-0000-0000-000000000001', 'e5600000-0000-0000-0000-000000000002',
      'e5400000-0000-0000-0000-000000000001', null
    )
  ),
  2,
  'Economics (enrollment-backed) returns the 2 enrolled students regardless of the level argument'
);

select is(
  (
    select bool_and(roster_student_id in ('e5700000-0000-0000-0000-000000000001', 'e5700000-0000-0000-0000-000000000003'))
    from public.subject_roster_student_ids(
      'e5200000-0000-0000-0000-000000000001', 'e5600000-0000-0000-0000-000000000002',
      'e5400000-0000-0000-0000-000000000001', null
    ) roster_student_id
  ),
  true,
  'Economics'' roster is exactly {Ade (SS1), Chidi (SS2)} - a genuinely cross-level roster'
);

select is(
  (select public.subject_has_enrollment('e5200000-0000-0000-0000-000000000001', 'e5600000-0000-0000-0000-000000000001')),
  false,
  'subject_has_enrollment is false for Biology'
);

select is(
  (select public.subject_has_enrollment('e5200000-0000-0000-0000-000000000001', 'e5600000-0000-0000-0000-000000000002')),
  true,
  'subject_has_enrollment is true for Economics'
);

-- ---------------------------------------------------------------------------
-- list_subject_enrollment_candidates - tenant-wide, correctly flagged.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'e5100000-0000-0000-0000-000000000001';

create temporary table sse_candidates as
select * from public.list_subject_enrollment_candidates(
  'e5200000-0000-0000-0000-000000000001', 'sse-school', 'e5600000-0000-0000-0000-000000000002', ''
);

reset role;

select is(
  (select count(*)::integer from sse_candidates),
  3,
  'candidates list is tenant-wide (all 3 students), not filtered by level/department'
);

select is(
  (select already_enrolled from sse_candidates where student_id = 'e5700000-0000-0000-0000-000000000001'),
  true,
  'Ade (enrolled) is correctly flagged already_enrolled'
);

select is(
  (select already_enrolled from sse_candidates where student_id = 'e5700000-0000-0000-0000-000000000002'),
  false,
  'Bisi (not enrolled) is correctly flagged not already_enrolled'
);

-- ---------------------------------------------------------------------------
-- list_attendance_session - the manual-entry UI's own roster must match
-- subject_roster_student_ids exactly (no drift between what's shown and
-- what record_attendance will accept).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'e5100000-0000-0000-0000-000000000001';

create temporary table sse_session_roster as
select * from public.list_attendance_session(
  'e5200000-0000-0000-0000-000000000001', 'sse-school',
  'e5600000-0000-0000-0000-000000000002', null, null, '2026-10-04'::date
);

reset role;

select is(
  (select count(*)::integer from sse_session_roster),
  2,
  'list_attendance_session for the enrollment-backed subject (null level) returns exactly the 2 enrolled students'
);

-- ---------------------------------------------------------------------------
-- record_attendance - enrollment-backed roster honored end to end;
-- backward compatibility for the non-enrollment subject proven directly.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'e5100000-0000-0000-0000-000000000001';

create temporary table sse_record_call as
select * from public.record_attendance(
  'e5200000-0000-0000-0000-000000000001', 'sse-school',
  'e5600000-0000-0000-0000-000000000002', null, null,
  '2026-10-04'::date,
  '[{"studentId":"e5700000-0000-0000-0000-000000000001","status":"present"},{"studentId":"e5700000-0000-0000-0000-000000000003","status":"present"}]'::jsonb
);

reset role;

select is(
  (select recorded_count from sse_record_call),
  2,
  'record_attendance with a null academic_level_id succeeds for the enrollment-backed subject, recording both cross-level students'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'e5100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select public.record_attendance('e5200000-0000-0000-0000-000000000001', 'sse-school', 'e5600000-0000-0000-0000-000000000002', null, null, '2026-10-04'::date, '[{"studentId":"e5700000-0000-0000-0000-000000000002","status":"present"}]'::jsonb)$$,
  'ATTENDANCE_STUDENT_NOT_IN_ROSTER',
  'a student NOT enrolled in the elective (Bisi) is rejected even though she shares a level with an enrolled student'
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'e5100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select public.record_attendance('e5200000-0000-0000-0000-000000000001', 'sse-school', 'e5600000-0000-0000-0000-000000000001', null, null, '2026-10-04'::date, '[{"studentId":"e5700000-0000-0000-0000-000000000001","status":"present"}]'::jsonb)$$,
  'ATTENDANCE_INVALID_ACADEMIC_LEVEL',
  'a null academic_level_id is REJECTED for Biology, which has no enrollment data - backward compatibility (Scope Decision 4)'
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'e5100000-0000-0000-0000-000000000001';

create temporary table sse_biology_call as
select * from public.record_attendance(
  'e5200000-0000-0000-0000-000000000001', 'sse-school',
  'e5600000-0000-0000-0000-000000000001', 'e5400000-0000-0000-0000-000000000001', null,
  '2026-10-04'::date,
  '[{"studentId":"e5700000-0000-0000-0000-000000000001","status":"present"}]'::jsonb
);

reset role;

select is(
  (select recorded_count from sse_biology_call),
  1,
  'Biology (no enrollment) behaves exactly as before this story: a real level + a level-matching student succeeds'
);

-- ---------------------------------------------------------------------------
-- unenroll_student_from_subject - soft status flip, idempotent.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'e5100000-0000-0000-0000-000000000001';

select * from public.unenroll_student_from_subject(
  'e5200000-0000-0000-0000-000000000001', 'sse-school',
  'e5700000-0000-0000-0000-000000000001', 'e5600000-0000-0000-0000-000000000002'
);
-- Idempotent repeat.
select * from public.unenroll_student_from_subject(
  'e5200000-0000-0000-0000-000000000001', 'sse-school',
  'e5700000-0000-0000-0000-000000000001', 'e5600000-0000-0000-0000-000000000002'
);

reset role;

select is(
  (select status from public.student_subject_enrollments where student_id = 'e5700000-0000-0000-0000-000000000001' and subject_id = 'e5600000-0000-0000-0000-000000000002'),
  'inactive',
  'unenroll soft-flips status to inactive (row still exists, not hard-deleted)'
);

select is(
  (
    select count(*)::integer from public.audit_events
    where tenant_id = 'e5200000-0000-0000-0000-000000000001'
      and action = 'academic_structure.student_unenrolled'
  ),
  1,
  'exactly one unenroll audit row - the idempotent repeat call did not write a second one'
);

select is(
  (select count(*)::integer from public.subject_roster_student_ids('e5200000-0000-0000-0000-000000000001', 'e5600000-0000-0000-0000-000000000002', 'e5400000-0000-0000-0000-000000000001', null)),
  1,
  'after unenrolling Ade, Economics'' roster shrinks to exactly 1 (Chidi)'
);

-- ---------------------------------------------------------------------------
-- Permission gating: a Teacher (read-only by default) cannot enroll.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'e5100000-0000-0000-0000-000000000002';

select throws_ok(
  $$select public.enroll_student_in_subject('e5200000-0000-0000-0000-000000000001', 'sse-school', 'e5700000-0000-0000-0000-000000000002', 'e5600000-0000-0000-0000-000000000002')$$,
  'ACADEMIC_STRUCTURE_ENROLLMENT_FORBIDDEN',
  'a Teacher (enrollment.read only) is forbidden from enrolling a student'
);

reset role;

select * from finish();

rollback;
