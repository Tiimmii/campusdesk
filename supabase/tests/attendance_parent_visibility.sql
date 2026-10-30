-- S17-7 (Epic 13, Story 13.7): Parent attendance visibility.
--
-- Fixtures: one tenant (EF School, attendance+records modules active), an
-- Admin (school_administrator), an Accountant with no attendance.record.manage
-- (permission-gating proof - teacher was considered first but actually
-- HAS attendance.record.manage by default, 000168, since teachers are the
-- ones who take attendance day to day), a Guardian linked to two students (StudentA,
-- StudentB) and NOT linked to a third (StudentC, proving the
-- STUDENT_NOT_LINKED check), and a second Guardian with zero linked
-- students (proving the empty-not-error case). StudentA has one
-- attendance_records row per method (manual/qr/device/fingerprint, mixed
-- statuses) - inserted directly rather than via each recording RPC, since
-- those RPCs aren't what this story's own new RPCs are testing.

begin;

select plan(18);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('ef100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ef-admin@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ef100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ef-accountant@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ef100000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ef-guardian@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ef100000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ef-guardian2@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('ef200000-0000-0000-0000-000000000001', 'ef-school', 'EF School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select 'ef200000-0000-0000-0000-000000000001'::uuid, m.id, 'active'
from public.modules m
where m.slug in ('records', 'attendance');

insert into public.user_profiles (id, auth_user_id, email, first_name, last_name, display_name, status) values
  ('ef300000-0000-0000-0000-000000000001', 'ef100000-0000-0000-0000-000000000001', 'ef-admin@example.test', 'Ef', 'Admin', 'Ef Admin', 'active'),
  ('ef300000-0000-0000-0000-000000000002', 'ef100000-0000-0000-0000-000000000002', 'ef-accountant@example.test', 'Ef', 'Accountant', 'Ef Accountant', 'active'),
  ('ef300000-0000-0000-0000-000000000003', 'ef100000-0000-0000-0000-000000000003', 'ef-guardian@example.test', 'Ef', 'Guardian', 'Ef Guardian', 'active'),
  ('ef300000-0000-0000-0000-000000000004', 'ef100000-0000-0000-0000-000000000004', 'ef-guardian2@example.test', 'Ef', 'GuardianTwo', 'Ef GuardianTwo', 'active');

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, scope)
select 'ef400000-0000-0000-0000-000000000001'::uuid, 'ef200000-0000-0000-0000-000000000001'::uuid, 'ef300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, scope)
select 'ef400000-0000-0000-0000-000000000002'::uuid, 'ef200000-0000-0000-0000-000000000001'::uuid, 'ef300000-0000-0000-0000-000000000002'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'accountant';

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, scope)
select 'ef400000-0000-0000-0000-000000000003'::uuid, 'ef200000-0000-0000-0000-000000000001'::uuid, 'ef300000-0000-0000-0000-000000000003'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'parent_guardian';

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, scope)
select 'ef400000-0000-0000-0000-000000000004'::uuid, 'ef200000-0000-0000-0000-000000000001'::uuid, 'ef300000-0000-0000-0000-000000000004'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'parent_guardian';

insert into public.academic_levels (id, tenant_id, name, sequence) values
  ('ef500000-0000-0000-0000-000000000001', 'ef200000-0000-0000-0000-000000000001', 'EF JSS1', 1);

insert into public.subjects (id, tenant_id, name) values
  ('ef600000-0000-0000-0000-000000000001', 'ef200000-0000-0000-0000-000000000001', 'EF Mathematics'),
  ('ef600000-0000-0000-0000-000000000002', 'ef200000-0000-0000-0000-000000000001', 'EF English');

insert into public.students (id, tenant_id, first_name, last_name, academic_level_id, department_id, status) values
  ('ef700000-0000-0000-0000-000000000001', 'ef200000-0000-0000-0000-000000000001', 'Ada', 'StudentA', 'ef500000-0000-0000-0000-000000000001', null, 'active'),
  ('ef700000-0000-0000-0000-000000000002', 'ef200000-0000-0000-0000-000000000001', 'Bimbo', 'StudentB', 'ef500000-0000-0000-0000-000000000001', null, 'active'),
  ('ef700000-0000-0000-0000-000000000003', 'ef200000-0000-0000-0000-000000000001', 'Chidi', 'StudentC', 'ef500000-0000-0000-0000-000000000001', null, 'active');

insert into public.guardians (id, tenant_id, first_name, last_name, status) values
  ('ef800000-0000-0000-0000-000000000001', 'ef200000-0000-0000-0000-000000000001', 'Ef', 'Guardian', 'active'),
  ('ef800000-0000-0000-0000-000000000002', 'ef200000-0000-0000-0000-000000000001', 'Ef', 'GuardianTwo', 'active');

insert into public.guardian_accounts (id, tenant_id, guardian_id, user_profile_id, membership_id) values
  ('ef900000-0000-0000-0000-000000000001', 'ef200000-0000-0000-0000-000000000001', 'ef800000-0000-0000-0000-000000000001', 'ef300000-0000-0000-0000-000000000003', 'ef400000-0000-0000-0000-000000000003'),
  ('ef900000-0000-0000-0000-000000000002', 'ef200000-0000-0000-0000-000000000001', 'ef800000-0000-0000-0000-000000000002', 'ef300000-0000-0000-0000-000000000004', 'ef400000-0000-0000-0000-000000000004');

-- Guardian 1 is linked to StudentA and StudentB, NOT StudentC. Guardian 2
-- has no linked students at all.
insert into public.student_guardians (tenant_id, student_id, guardian_id, relationship_label, is_primary_contact) values
  ('ef200000-0000-0000-0000-000000000001', 'ef700000-0000-0000-0000-000000000001', 'ef800000-0000-0000-0000-000000000001', 'Mother', true),
  ('ef200000-0000-0000-0000-000000000001', 'ef700000-0000-0000-0000-000000000002', 'ef800000-0000-0000-0000-000000000001', 'Mother', true);

-- StudentA: one attendance_records row per method, mixed statuses -
-- 2 present / 1 absent / 1 late, proving the rate calc and that the log
-- is method-agnostic. StudentB: zero records in range (proves the
-- students-first LEFT JOIN LATERAL still surfaces them with rate: null).
insert into public.attendance_sessions (id, tenant_id, subject_id, academic_level_id, department_id, session_date) values
  ('efa00000-0000-0000-0000-000000000001', 'ef200000-0000-0000-0000-000000000001', 'ef600000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001', null, current_date - 3),
  ('efa00000-0000-0000-0000-000000000002', 'ef200000-0000-0000-0000-000000000001', 'ef600000-0000-0000-0000-000000000002', 'ef500000-0000-0000-0000-000000000001', null, current_date - 2);

insert into public.attendance_records (tenant_id, attendance_session_id, student_id, status, method) values
  ('ef200000-0000-0000-0000-000000000001', 'efa00000-0000-0000-0000-000000000001', 'ef700000-0000-0000-0000-000000000001', 'absent', 'manual'),
  ('ef200000-0000-0000-0000-000000000001', 'efa00000-0000-0000-0000-000000000002', 'ef700000-0000-0000-0000-000000000001', 'present', 'qr');

-- A second session pair so the 4th/3rd methods don't collide with the
-- unique (session, student) constraint on the two sessions above.
insert into public.attendance_sessions (id, tenant_id, subject_id, academic_level_id, department_id, session_date) values
  ('efa00000-0000-0000-0000-000000000003', 'ef200000-0000-0000-0000-000000000001', 'ef600000-0000-0000-0000-000000000001', 'ef500000-0000-0000-0000-000000000001', null, current_date - 1),
  ('efa00000-0000-0000-0000-000000000004', 'ef200000-0000-0000-0000-000000000001', 'ef600000-0000-0000-0000-000000000002', 'ef500000-0000-0000-0000-000000000001', null, current_date);

insert into public.attendance_records (tenant_id, attendance_session_id, student_id, status, method) values
  ('ef200000-0000-0000-0000-000000000001', 'efa00000-0000-0000-0000-000000000003', 'ef700000-0000-0000-0000-000000000001', 'present', 'device'),
  ('ef200000-0000-0000-0000-000000000001', 'efa00000-0000-0000-0000-000000000004', 'ef700000-0000-0000-0000-000000000001', 'late', 'fingerprint');

-- ---------------------------------------------------------------------------
-- Visibility disabled (default - no settings row at all)
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000003';

select throws_ok(
  $$select * from public.get_own_linked_students_attendance_summary('ef200000-0000-0000-0000-000000000001', 'ef-school', current_date - 7, current_date)$$,
  'ATTENDANCE_VISIBILITY_DISABLED',
  'summary RPC raises ATTENDANCE_VISIBILITY_DISABLED when no settings row exists (default off)'
);

select throws_ok(
  $$select * from public.get_own_linked_student_attendance_log('ef200000-0000-0000-0000-000000000001', 'ef-school', 'ef700000-0000-0000-0000-000000000001', current_date - 7, current_date)$$,
  'ATTENDANCE_VISIBILITY_DISABLED',
  'log RPC raises ATTENDANCE_VISIBILITY_DISABLED when no settings row exists (default off)'
);

reset role;

-- ---------------------------------------------------------------------------
-- get_attendance_parent_visibility_setting / set_... (admin side)
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000001';

select is(
  (select enabled from public.get_attendance_parent_visibility_setting('ef200000-0000-0000-0000-000000000001', 'ef-school')),
  false,
  'get_attendance_parent_visibility_setting returns false when no row exists'
);

select is(
  (select enabled from public.set_attendance_parent_visibility_setting('ef200000-0000-0000-0000-000000000001', 'ef-school', true)),
  true,
  'set_attendance_parent_visibility_setting(true) round-trips to true'
);

select is(
  (select enabled from public.get_attendance_parent_visibility_setting('ef200000-0000-0000-0000-000000000001', 'ef-school')),
  true,
  'get_attendance_parent_visibility_setting reflects the just-saved true value'
);

reset role;

-- Permission gating: an Accountant without attendance.record.manage is
-- rejected outright on both settings RPCs.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000002';

select throws_ok(
  $$select * from public.get_attendance_parent_visibility_setting('ef200000-0000-0000-0000-000000000001', 'ef-school')$$,
  'ATTENDANCE_FORBIDDEN',
  'get_attendance_parent_visibility_setting rejects an Accountant without attendance.record.manage'
);

select throws_ok(
  $$select * from public.set_attendance_parent_visibility_setting('ef200000-0000-0000-0000-000000000001', 'ef-school', false)$$,
  'ATTENDANCE_FORBIDDEN',
  'set_attendance_parent_visibility_setting rejects an Accountant without attendance.record.manage'
);

reset role;

-- ---------------------------------------------------------------------------
-- Now enabled - the guardian's own self-service RPCs
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000003';

select is(
  (select count(*)::integer from public.get_own_linked_students_attendance_summary('ef200000-0000-0000-0000-000000000001', 'ef-school', current_date - 7, current_date)),
  2,
  'summary RPC returns exactly 2 rows (StudentA + StudentB), never StudentC'
);

select is(
  (
    select count(*)::integer
    from public.get_own_linked_students_attendance_summary('ef200000-0000-0000-0000-000000000001', 'ef-school', current_date - 7, current_date)
    where student_id = 'ef700000-0000-0000-0000-000000000003'
  ),
  0,
  'summary RPC never includes StudentC (not linked to this guardian)'
);

select is(
  (
    select present_count || '/' || absent_count || '/' || late_count || '/' || total_recorded
    from public.get_own_linked_students_attendance_summary('ef200000-0000-0000-0000-000000000001', 'ef-school', current_date - 7, current_date)
    where student_id = 'ef700000-0000-0000-0000-000000000001'
  ),
  '2/1/1/4',
  'StudentA''s counts are correct across all 4 methods (2 present, 1 absent, 1 late, 4 total)'
);

select is(
  (
    select attendance_rate
    from public.get_own_linked_students_attendance_summary('ef200000-0000-0000-0000-000000000001', 'ef-school', current_date - 7, current_date)
    where student_id = 'ef700000-0000-0000-0000-000000000001'
  ),
  0.5,
  'StudentA''s attendance_rate is 2/4 = 0.5'
);

select is(
  (
    select total_recorded
    from public.get_own_linked_students_attendance_summary('ef200000-0000-0000-0000-000000000001', 'ef-school', current_date - 7, current_date)
    where student_id = 'ef700000-0000-0000-0000-000000000002'
  ),
  0,
  'StudentB (zero records in range) still appears, total_recorded = 0'
);

select is(
  (
    select attendance_rate
    from public.get_own_linked_students_attendance_summary('ef200000-0000-0000-0000-000000000001', 'ef-school', current_date - 7, current_date)
    where student_id = 'ef700000-0000-0000-0000-000000000002'
  ),
  null,
  'StudentB''s attendance_rate is null (zero recorded entries), not 0 or an error'
);

select is(
  (select count(*)::integer from public.get_own_linked_student_attendance_log('ef200000-0000-0000-0000-000000000001', 'ef-school', 'ef700000-0000-0000-0000-000000000001', current_date - 7, current_date)),
  4,
  'log RPC returns one row per recorded entry (4), across manual/qr/device/fingerprint - method-agnostic'
);

select throws_ok(
  $$select * from public.get_own_linked_student_attendance_log('ef200000-0000-0000-0000-000000000001', 'ef-school', 'ef700000-0000-0000-0000-000000000003', current_date - 7, current_date)$$,
  'ATTENDANCE_VISIBILITY_STUDENT_NOT_LINKED',
  'log RPC rejects a real, in-tenant student who is NOT linked to the calling guardian'
);

reset role;

-- Guardian 2 has NO linked students - must get an empty result, not an
-- error.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000004';

select is(
  (select count(*)::integer from public.get_own_linked_students_attendance_summary('ef200000-0000-0000-0000-000000000001', 'ef-school', current_date - 7, current_date)),
  0,
  'a guardian with zero linked students gets an empty summary, not an error'
);

reset role;

-- ---------------------------------------------------------------------------
-- Disabling it again blocks the guardian's own RPCs once more.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000001';

select is(
  (select enabled from public.set_attendance_parent_visibility_setting('ef200000-0000-0000-0000-000000000001', 'ef-school', false)),
  false,
  'set_attendance_parent_visibility_setting(false) round-trips to false'
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'ef100000-0000-0000-0000-000000000003';

select throws_ok(
  $$select * from public.get_own_linked_students_attendance_summary('ef200000-0000-0000-0000-000000000001', 'ef-school', current_date - 7, current_date)$$,
  'ATTENDANCE_VISIBILITY_DISABLED',
  'summary RPC raises ATTENDANCE_VISIBILITY_DISABLED again once an explicit enabled=false row exists'
);

reset role;

select * from finish();

rollback;
