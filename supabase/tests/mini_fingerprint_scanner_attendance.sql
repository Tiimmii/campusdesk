-- S17-4 (Epic 13, Story 13.4): Mini fingerprint scanner enrollment and
-- attendance.
--
-- Fixtures mirror the established Epic 13 shape: one tenant (attendance
-- module active), two academic levels (JSS1/JSS2, to prove the candidate
-- set is roster-scoped, not the whole tenant's enrolled population), an
-- unrestricted School Administrator, and two students (both enrolled,
-- one JSS1, one JSS2).

begin;

select plan(26);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('ed100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ed-admin@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('ed200000-0000-0000-0000-000000000001', 'ed-school', 'ED School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select 'ed200000-0000-0000-0000-000000000001'::uuid, m.id, 'active'
from public.modules m
where m.slug = 'attendance';

insert into public.user_profiles (id, auth_user_id, email, first_name, last_name, display_name, status) values
  ('ed300000-0000-0000-0000-000000000001', 'ed100000-0000-0000-0000-000000000001', 'ed-admin@example.test', 'Ed', 'Admin', 'Ed Admin', 'active');

insert into public.academic_levels (id, tenant_id, name, sequence) values
  ('ed400000-0000-0000-0000-000000000001', 'ed200000-0000-0000-0000-000000000001', 'ED JSS1', 1),
  ('ed400000-0000-0000-0000-000000000002', 'ed200000-0000-0000-0000-000000000001', 'ED JSS2', 2);

insert into public.subjects (id, tenant_id, name) values
  ('ed600000-0000-0000-0000-000000000001', 'ed200000-0000-0000-0000-000000000001', 'ED Mathematics');

insert into public.students (id, tenant_id, first_name, last_name, academic_level_id, department_id, status, admission_number) values
  ('ed700000-0000-0000-0000-000000000001', 'ed200000-0000-0000-0000-000000000001', 'Ada', 'JSS1A', 'ed400000-0000-0000-0000-000000000001', null, 'active', null),
  ('ed700000-0000-0000-0000-000000000002', 'ed200000-0000-0000-0000-000000000001', 'Chi', 'JSS2A', 'ed400000-0000-0000-0000-000000000002', null, 'active', null),
  -- Code review fix coverage: a fresh unenrolled JSS1 student (capture
  -- collision + decrypt-corruption isolation) and two students whose
  -- admission numbers differ only by a literal underscore (ILIKE
  -- escaping regression).
  ('ed700000-0000-0000-0000-000000000003', 'ed200000-0000-0000-0000-000000000001', 'Femi', 'JSS1C', 'ed400000-0000-0000-0000-000000000001', null, 'active', 'ED_100'),
  ('ed700000-0000-0000-0000-000000000004', 'ed200000-0000-0000-0000-000000000001', 'Ngozi', 'JSS1D', 'ed400000-0000-0000-0000-000000000001', null, 'active', 'EDA100');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ed200000-0000-0000-0000-000000000001'::uuid, 'ed300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator';

-- ---------------------------------------------------------------------------
-- Vault/pgcrypto round-trip actually works (Scope Decision 4).
-- ---------------------------------------------------------------------------

select ok(
  (select count(*)::integer from vault.secrets where name = 'fingerprint_template_key') = 1,
  'the fingerprint_template_key Vault secret exists exactly once'
);

select is(
  (
    select extensions.pgp_sym_decrypt(
      extensions.pgp_sym_encrypt('round-trip-check', (select decrypted_secret from vault.decrypted_secrets where name = 'fingerprint_template_key')),
      (select decrypted_secret from vault.decrypted_secrets where name = 'fingerprint_template_key')
    )
  ),
  'round-trip-check',
  'a value encrypted with the Vault-stored key decrypts back correctly'
);

-- ---------------------------------------------------------------------------
-- enroll_student_fingerprint: consent gate (AC3), happy path (AC1),
-- double-enrollment block.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select public.enroll_student_fingerprint('ed200000-0000-0000-0000-000000000001', 'ed-school', 'ed700000-0000-0000-0000-000000000001', false, 'ed-finger-jss1-student')$$,
  'ATTENDANCE_FINGERPRINT_CONSENT_REQUIRED',
  'enrollment with no consent is blocked outright (AC3)'
);

select is(
  (select count(*)::integer from public.student_fingerprint_enrollments),
  0,
  'no template was written when consent was not confirmed'
);

create temporary table ed_enroll_call as
select * from public.enroll_student_fingerprint(
  'ed200000-0000-0000-0000-000000000001', 'ed-school', 'ed700000-0000-0000-0000-000000000001', true, 'ed-finger-jss1-student'
);

reset role;

select is(
  (select student_id from ed_enroll_call),
  'ed700000-0000-0000-0000-000000000001'::uuid,
  'enroll_student_fingerprint succeeds once consent is confirmed (AC1)'
);

select isnt(
  (select template_encrypted from public.student_fingerprint_enrollments where student_id = 'ed700000-0000-0000-0000-000000000001')::text,
  'ed-finger-jss1-student',
  'the stored template is not the plaintext capture value'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select public.enroll_student_fingerprint('ed200000-0000-0000-0000-000000000001', 'ed-school', 'ed700000-0000-0000-0000-000000000001', true, 'a-different-capture')$$,
  'ATTENDANCE_FINGERPRINT_ALREADY_ENROLLED',
  'a second enrollment attempt while one is active is blocked'
);

reset role;

-- Enroll the JSS2 student too, for the roster-scoping test below.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

select public.enroll_student_fingerprint(
  'ed200000-0000-0000-0000-000000000001', 'ed-school', 'ed700000-0000-0000-0000-000000000002', true, 'ed-finger-jss2-student'
);

reset role;

-- ---------------------------------------------------------------------------
-- record_fingerprint_attendance: happy path, roster-scoped candidate set,
-- no-match, idempotent re-scan.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

create temporary table ed_scan_call as
select * from public.record_fingerprint_attendance(
  'ed200000-0000-0000-0000-000000000001', 'ed-school',
  'ed600000-0000-0000-0000-000000000001', 'ed400000-0000-0000-0000-000000000001', null,
  '2026-09-29'::date, 'ed-finger-jss1-student'
);

reset role;

select is(
  (select matched from ed_scan_call),
  true,
  'a capture matching an enrolled, roster-eligible student is matched (AC2)'
);

select is(
  (select student_id from ed_scan_call),
  'ed700000-0000-0000-0000-000000000001'::uuid,
  'the correct student is matched'
);

select is(
  (
    select method from public.attendance_records
    where attendance_session_id = (select attendance_session_id from ed_scan_call)
      and student_id = 'ed700000-0000-0000-0000-000000000001'
  ),
  'fingerprint',
  'the widened method check constraint accepted ''fingerprint'''
);

-- The JSS2 student's own enrolled capture is NOT matched against a JSS1
-- session - the candidate set is roster-scoped (AC2's own wording),
-- never the whole tenant's enrolled population.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

create temporary table ed_wrong_roster_call as
select * from public.record_fingerprint_attendance(
  'ed200000-0000-0000-0000-000000000001', 'ed-school',
  'ed600000-0000-0000-0000-000000000001', 'ed400000-0000-0000-0000-000000000001', null,
  '2026-09-29'::date, 'ed-finger-jss2-student'
);

reset role;

select is(
  (select matched from ed_wrong_roster_call),
  false,
  'an enrolled JSS2 student''s capture is never matched against a JSS1-scoped scan (roster-scoped candidate set)'
);

-- An arbitrary, unenrolled capture returns matched:false, not an error.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

create temporary table ed_no_match_call as
select * from public.record_fingerprint_attendance(
  'ed200000-0000-0000-0000-000000000001', 'ed-school',
  'ed600000-0000-0000-0000-000000000001', 'ed400000-0000-0000-0000-000000000001', null,
  '2026-09-29'::date, 'nobody-has-this-finger'
);

reset role;

select is(
  (select matched from ed_no_match_call),
  false,
  'a capture matching no enrolled candidate returns matched:false, not an exception'
);

-- ---------------------------------------------------------------------------
-- Cross-method preservation: a fingerprint scan of a student already
-- recorded present MANUALLY does not overwrite that record's method -
-- the same fix 13.2's review established and 13.3 already carried
-- forward correctly.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

create temporary table ed_manual_call as
select * from public.record_attendance(
  'ed200000-0000-0000-0000-000000000001', 'ed-school',
  'ed600000-0000-0000-0000-000000000001', 'ed400000-0000-0000-0000-000000000001', null,
  '2026-09-28'::date,
  '[{"studentId":"ed700000-0000-0000-0000-000000000001","status":"present"}]'::jsonb
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

create temporary table ed_fingerprint_over_manual as
select * from public.record_fingerprint_attendance(
  'ed200000-0000-0000-0000-000000000001', 'ed-school',
  'ed600000-0000-0000-0000-000000000001', 'ed400000-0000-0000-0000-000000000001', null,
  '2026-09-28'::date, 'ed-finger-jss1-student'
);

reset role;

select is(
  (select already_recorded from ed_fingerprint_over_manual),
  true,
  'a fingerprint scan of a student already recorded present MANUALLY reports already_recorded = true'
);

select is(
  (
    select method from public.attendance_records
    where attendance_session_id = (select attendance_session_id from ed_manual_call)
      and student_id = 'ed700000-0000-0000-0000-000000000001'
  ),
  'manual',
  'the fingerprint scan does NOT overwrite the existing manual record''s method'
);

-- Re-scan idempotency.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

create temporary table ed_rescan_call as
select * from public.record_fingerprint_attendance(
  'ed200000-0000-0000-0000-000000000001', 'ed-school',
  'ed600000-0000-0000-0000-000000000001', 'ed400000-0000-0000-0000-000000000001', null,
  '2026-09-29'::date, 'ed-finger-jss1-student'
);

reset role;

select is(
  (select already_recorded from ed_rescan_call),
  true,
  're-scanning the same student for the same session reports already_recorded = true'
);

-- ---------------------------------------------------------------------------
-- list_fingerprint_enrollment_candidates: search + already_enrolled flag.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

select is(
  (
    select already_enrolled from public.list_fingerprint_enrollment_candidates(
      'ed200000-0000-0000-0000-000000000001', 'ed-school', 'Ada'
    )
  ),
  true,
  'list_fingerprint_enrollment_candidates flags an already-enrolled student correctly'
);

reset role;

-- ---------------------------------------------------------------------------
-- Code review fix coverage.
-- ---------------------------------------------------------------------------

-- enroll_student_fingerprint now rejects a capture that collides with an
-- already-enrolled student's own capture - nothing previously stopped two
-- students in the same tenant colliding, which would have made matching
-- non-deterministic (whichever row the planner visited first would win).
set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select public.enroll_student_fingerprint('ed200000-0000-0000-0000-000000000001', 'ed-school', 'ed700000-0000-0000-0000-000000000003', true, 'ed-finger-jss1-student')$$,
  'ATTENDANCE_FINGERPRINT_CAPTURE_COLLISION',
  'enrolling a second student with a capture that collides with an existing enrollment is rejected'
);

-- Femi enrolls with a genuinely distinct capture instead - used below for
-- the decrypt-corruption isolation test.
create temporary table ed_femi_enroll_call as
select * from public.enroll_student_fingerprint(
  'ed200000-0000-0000-0000-000000000001', 'ed-school', 'ed700000-0000-0000-0000-000000000003', true, 'ed-finger-femi-jss1'
);

reset role;

-- A no-match capture writes an audit_events row too (previously the only
-- outcome in this feature with no audit trail at all) - two rows already
-- exist by this point in the file: ed_wrong_roster_call (a real
-- enrolled-JSS2 capture, no match in the JSS1-scoped candidate set) and
-- ed_no_match_call (an arbitrary unenrolled capture).
select is(
  (
    select count(*)::integer from public.audit_events
    where tenant_id = 'ed200000-0000-0000-0000-000000000001'
      and action = 'attendance.fingerprint_scan_no_match'
  ),
  2,
  'a no-match fingerprint scan writes an audit_events row'
);

-- A corrupted/undecryptable template on ONE candidate no longer aborts
-- matching for the entire roster - Femi's own row is corrupted directly
-- (simulating bad/incompatible ciphertext), but Ada (a different,
-- still-valid JSS1 candidate) must still match successfully.
update public.student_fingerprint_enrollments
set template_encrypted = '\xdeadbeef'::bytea
where tenant_id = 'ed200000-0000-0000-0000-000000000001'
  and student_id = 'ed700000-0000-0000-0000-000000000003';

set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

create temporary table ed_isolation_call as
select * from public.record_fingerprint_attendance(
  'ed200000-0000-0000-0000-000000000001', 'ed-school',
  'ed600000-0000-0000-0000-000000000001', 'ed400000-0000-0000-0000-000000000001', null,
  '2026-09-29'::date, 'ed-finger-jss1-student'
);

reset role;

select is(
  (select matched from ed_isolation_call),
  true,
  'a corrupted template on one JSS1 candidate does not prevent matching a different, valid JSS1 candidate'
);

-- ILIKE search escaping: 'ED_100' must match ONLY the student whose
-- admission_number is literally that string, not 'EDA100' too (which an
-- unescaped '_' wildcard would have incorrectly matched as "any single
-- character there").
set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

select is(
  (
    select array_agg(student_id order by student_id)
    from public.list_fingerprint_enrollment_candidates(
      'ed200000-0000-0000-0000-000000000001', 'ed-school', 'ED_100'
    )
  ),
  array['ed700000-0000-0000-0000-000000000003'::uuid],
  'a literal underscore in the search term is escaped, not treated as an ILIKE wildcard'
);

reset role;

-- get_students_for_id_cards-style direct column access: the raw
-- encrypted template must never be selectable outside the RPC boundary,
-- even by a caller who otherwise satisfies the table's own RLS policy.
-- Must actually run as `authenticated` - the column-level grant means
-- nothing checked as a superuser/table-owner role, which bypasses
-- privilege checks entirely.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select template_encrypted from public.student_fingerprint_enrollments limit 1$$,
  '42501',
  null,
  'template_encrypted has no column-level SELECT grant for authenticated, even though the table''s own RLS policy would otherwise permit the row'
);

reset role;

-- list_fingerprint_enrollment_candidates and revoke_student_fingerprint_
-- enrollment now both reject a disabled attendance module, matching
-- enroll_student_fingerprint's own "same auth gate" - the exact bug class
-- already caught once this sprint on list_attendance_devices/
-- revoke_attendance_device (13.3).
update public.tenant_modules set status = 'inactive'
where tenant_id = 'ed200000-0000-0000-0000-000000000001'
  and module_id = (select id from public.modules where slug = 'attendance');

set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select * from public.list_fingerprint_enrollment_candidates('ed200000-0000-0000-0000-000000000001', 'ed-school', null)$$,
  'ATTENDANCE_MODULE_DISABLED',
  'list_fingerprint_enrollment_candidates rejects when the attendance module is disabled'
);

select throws_ok(
  $$select public.revoke_student_fingerprint_enrollment('ed200000-0000-0000-0000-000000000001', 'ed-school', 'ed700000-0000-0000-0000-000000000003')$$,
  'ATTENDANCE_MODULE_DISABLED',
  'revoke_student_fingerprint_enrollment rejects when the attendance module is disabled'
);

reset role;

update public.tenant_modules set status = 'active'
where tenant_id = 'ed200000-0000-0000-0000-000000000001'
  and module_id = (select id from public.modules where slug = 'attendance');

-- revoke_student_fingerprint_enrollment is idempotent - a second call
-- against an already-removed enrollment succeeds instead of raising the
-- same hard error a genuinely never-enrolled student would.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

select public.revoke_student_fingerprint_enrollment(
  'ed200000-0000-0000-0000-000000000001', 'ed-school', 'ed700000-0000-0000-0000-000000000003'
);

select lives_ok(
  $$select public.revoke_student_fingerprint_enrollment('ed200000-0000-0000-0000-000000000001', 'ed-school', 'ed700000-0000-0000-0000-000000000003')$$,
  'revoking an already-removed fingerprint enrollment does not raise'
);

reset role;

select is(
  (
    select count(*)::integer from public.audit_events
    where tenant_id = 'ed200000-0000-0000-0000-000000000001'
      and action = 'attendance.fingerprint_enrollment_deleted'
      and entity_id = 'ed700000-0000-0000-0000-000000000003'
  ),
  1,
  'double-revoking the same fingerprint enrollment inserts only ONE fingerprint_enrollment_deleted audit event'
);

-- ---------------------------------------------------------------------------
-- revoke_student_fingerprint_enrollment: hard delete (Scope Decision 9).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ed100000-0000-0000-0000-000000000001';

select public.revoke_student_fingerprint_enrollment(
  'ed200000-0000-0000-0000-000000000001', 'ed-school', 'ed700000-0000-0000-0000-000000000001'
);

reset role;

select is(
  (select count(*)::integer from public.student_fingerprint_enrollments where student_id = 'ed700000-0000-0000-0000-000000000001'),
  0,
  'revoke_student_fingerprint_enrollment hard-deletes the row, not a soft-revoke flag'
);

select * from finish();

rollback;
