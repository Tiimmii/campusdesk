-- S17-3 (Epic 13, Story 13.3): Self-matching hardware device attendance.
--
-- Fixtures mirror qr_code_attendance.sql's own shape: one tenant
-- (attendance module active), two academic levels (JSS1/JSS2, to exercise
-- roster rejection), an unrestricted School Administrator, a School
-- Administrator membership scoped to JSS1 only (to prove
-- register_attendance_device's has_attendance_scope re-check actually
-- restricts), and a Teacher WITHOUT attendance.record.manage (to prove
-- device management's permission gate rejects them outright) - reusing
-- the same "teacher" role_template slug but a membership scope that
-- happens to hold none of attendance.record.manage's grants would require
-- a custom role; simpler and equally valid: assert against a role that
-- genuinely lacks the permission by checking has_tenant_permission
-- directly is unnecessary here since 000168 already grants teacher both
-- attendance codes - use a role with NEITHER attendance code instead
-- (school_administrator's own JSS1-only membership variant is reused for
-- the SCOPE test; a fresh membership with hod's read-only-by-default
-- shape is not needed either, since attendance.record.manage forbidden
-- is already proven structurally in 000168/000169's own suites - this
-- file instead proves scope AND the device-credential lifecycle, which
-- are the properties genuinely new here).

begin;

select plan(22);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('ec100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ec-admin@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ec100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ec-admin-jss1-only@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('ec200000-0000-0000-0000-000000000001', 'ec-school', 'EC School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select 'ec200000-0000-0000-0000-000000000001'::uuid, m.id, 'active'
from public.modules m
where m.slug = 'attendance';

insert into public.user_profiles (id, auth_user_id, email, first_name, last_name, display_name, status) values
  ('ec300000-0000-0000-0000-000000000001', 'ec100000-0000-0000-0000-000000000001', 'ec-admin@example.test', 'Ec', 'Admin', 'Ec Admin', 'active'),
  ('ec300000-0000-0000-0000-000000000002', 'ec100000-0000-0000-0000-000000000002', 'ec-admin-jss1-only@example.test', 'Ec', 'AdminJ1', 'Ec AdminJ1', 'active');

insert into public.academic_levels (id, tenant_id, name, sequence) values
  ('ec400000-0000-0000-0000-000000000001', 'ec200000-0000-0000-0000-000000000001', 'EC JSS1', 1),
  ('ec400000-0000-0000-0000-000000000002', 'ec200000-0000-0000-0000-000000000001', 'EC JSS2', 2);

insert into public.subjects (id, tenant_id, name) values
  ('ec600000-0000-0000-0000-000000000001', 'ec200000-0000-0000-0000-000000000001', 'EC Mathematics');

insert into public.students (id, tenant_id, first_name, last_name, academic_level_id, department_id, status, qr_token) values
  ('ec700000-0000-0000-0000-000000000001', 'ec200000-0000-0000-0000-000000000001', 'Ada', 'JSS1A', 'ec400000-0000-0000-0000-000000000001', null, 'active', 'ec-token-jss1-student'),
  ('ec700000-0000-0000-0000-000000000002', 'ec200000-0000-0000-0000-000000000001', 'Chi', 'JSS2A', 'ec400000-0000-0000-0000-000000000002', null, 'active', 'ec-token-jss2-student');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ec200000-0000-0000-0000-000000000001'::uuid, 'ec300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ec200000-0000-0000-0000-000000000001'::uuid, 'ec300000-0000-0000-0000-000000000002'::uuid, rt.id, 'active',
  jsonb_build_object('academicLevelIds', jsonb_build_array('ec400000-0000-0000-0000-000000000001'))
from public.role_templates rt where rt.slug = 'school_administrator';

-- ---------------------------------------------------------------------------
-- register_attendance_device: happy path, secret never stored in
-- recoverable form, scope gating.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ec100000-0000-0000-0000-000000000001';

create temporary table ec_register_call as
select * from public.register_attendance_device(
  'ec200000-0000-0000-0000-000000000001', 'ec-school', 'Front Gate Scanner',
  'ec600000-0000-0000-0000-000000000001', 'ec400000-0000-0000-0000-000000000001', null
);

reset role;

select isnt(
  (select device_key from ec_register_call),
  null,
  'register_attendance_device returns a device_key'
);

select ok(
  (select device_key from ec_register_call) ~ '^[0-9a-f]{16}\.[0-9a-f]{64}$',
  'the device_key is a {publicId}.{secret} pair of the expected hex lengths'
);

select is(
  (
    select ad.secret_hash <> split_part((select device_key from ec_register_call), '.', 2)
    from public.attendance_devices ad
    where ad.id = (select device_id from ec_register_call)
  ),
  true,
  'the stored secret_hash is never the plaintext secret'
);

-- The JSS1-only admin CAN register a device for JSS1...
set local role authenticated;
set local "request.jwt.claim.sub" = 'ec100000-0000-0000-0000-000000000002';

select lives_ok(
  $$select public.register_attendance_device('ec200000-0000-0000-0000-000000000001', 'ec-school', 'JSS1 Door', 'ec600000-0000-0000-0000-000000000001', 'ec400000-0000-0000-0000-000000000001', null)$$,
  'the JSS1-scoped admin CAN register a device bound to JSS1'
);

-- ...but not for JSS2 (out of scope).
select throws_ok(
  $$select public.register_attendance_device('ec200000-0000-0000-0000-000000000001', 'ec-school', 'JSS2 Door', 'ec600000-0000-0000-0000-000000000001', 'ec400000-0000-0000-0000-000000000002', null)$$,
  'ATTENDANCE_FORBIDDEN',
  'the JSS1-scoped admin is rejected from registering a device bound to JSS2 (out of scope)'
);

reset role;

-- ---------------------------------------------------------------------------
-- record_device_attendance: happy path, idempotent re-scan, method
-- preserved on a prior manual record, invalid/revoked key, roster
-- rejection, future timestamp.
-- ---------------------------------------------------------------------------

create temporary table ec_scan_call as
select * from public.record_device_attendance(
  (select device_key from ec_register_call),
  'ec-token-jss1-student',
  '2026-09-26T09:00:00Z'::timestamptz
);

select is(
  (select already_recorded from ec_scan_call),
  false,
  'the first device scan is NOT already_recorded'
);

select is(
  (
    select status from public.attendance_records
    where attendance_session_id = (select attendance_session_id from ec_scan_call)
      and student_id = 'ec700000-0000-0000-0000-000000000001'
  ),
  'present',
  'the scanned student is recorded present via method=device'
);

select is(
  (
    select method from public.attendance_records
    where attendance_session_id = (select attendance_session_id from ec_scan_call)
      and student_id = 'ec700000-0000-0000-0000-000000000001'
  ),
  'device',
  'the widened method check constraint accepted ''device'''
);

create temporary table ec_rescan_call as
select * from public.record_device_attendance(
  (select device_key from ec_register_call),
  'ec-token-jss1-student',
  '2026-09-26T09:05:00Z'::timestamptz
);

select is(
  (select already_recorded from ec_rescan_call),
  true,
  're-scanning the same student for the same session reports already_recorded = true'
);

select is(
  (
    select count(*)::integer from public.attendance_records
    where attendance_session_id = (select attendance_session_id from ec_scan_call)
      and student_id = 'ec700000-0000-0000-0000-000000000001'
  ),
  1,
  'the re-scan does not create a duplicate attendance_records row'
);

-- ---------------------------------------------------------------------------
-- A manually-recorded entry's method is PRESERVED on a later device scan
-- of the same student/session - the same cross-method-preservation fix
-- 13.2's own review established for record_qr_attendance, applied here
-- to record_device_attendance since it copies that same upsert shape.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ec100000-0000-0000-0000-000000000001';

create temporary table ec_manual_call as
select * from public.record_attendance(
  'ec200000-0000-0000-0000-000000000001', 'ec-school',
  'ec600000-0000-0000-0000-000000000001', 'ec400000-0000-0000-0000-000000000001', null,
  '2026-09-25'::date,
  '[{"studentId":"ec700000-0000-0000-0000-000000000001","status":"present"}]'::jsonb
);

reset role;

create temporary table ec_device_scan_over_manual as
select * from public.record_device_attendance(
  (select device_key from ec_register_call),
  'ec-token-jss1-student',
  '2026-09-25T10:00:00Z'::timestamptz
);

select is(
  (select already_recorded from ec_device_scan_over_manual),
  true,
  'a device scan of a student already recorded present MANUALLY reports already_recorded = true'
);

select is(
  (
    select method from public.attendance_records
    where attendance_session_id = (select attendance_session_id from ec_manual_call)
      and student_id = 'ec700000-0000-0000-0000-000000000001'
  ),
  'manual',
  'the device scan does NOT overwrite the existing manual record''s method'
);

select throws_ok(
  $$select public.record_device_attendance('not-a-real-key', 'ec-token-jss1-student', '2026-09-26T09:00:00Z'::timestamptz)$$,
  'ATTENDANCE_DEVICE_KEY_INVALID',
  'a malformed device key (no dot separator) is rejected'
);

select throws_ok(
  format(
    $$select public.record_device_attendance(%L, 'ec-token-jss2-student', '2026-09-26T09:00:00Z'::timestamptz)$$,
    (select device_key from ec_register_call)
  ),
  'ATTENDANCE_QR_STUDENT_NOT_IN_ROSTER',
  'a real token for a JSS2 student is rejected when scanned by a JSS1-bound device'
);

select throws_ok(
  format(
    $$select public.record_device_attendance(%L, 'ec-token-jss1-student', '2099-01-01T00:00:00Z'::timestamptz)$$,
    (select device_key from ec_register_call)
  ),
  'ATTENDANCE_SESSION_DATE_IN_FUTURE',
  'a future event_timestamp is rejected'
);

-- Revoke, then confirm the same key is rejected.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ec100000-0000-0000-0000-000000000001';

select public.revoke_attendance_device(
  'ec200000-0000-0000-0000-000000000001', 'ec-school', (select device_id from ec_register_call)
);

reset role;

select throws_ok(
  format(
    $$select public.record_device_attendance(%L, 'ec-token-jss1-student', '2026-09-26T09:10:00Z'::timestamptz)$$,
    (select device_key from ec_register_call)
  ),
  'ATTENDANCE_DEVICE_REVOKED',
  'a revoked device''s key is rejected outright'
);

-- ---------------------------------------------------------------------------
-- Code review fix coverage.
-- ---------------------------------------------------------------------------

insert into public.departments (id, tenant_id, name) values
  ('ec500000-0000-0000-0000-000000000001', 'ec200000-0000-0000-0000-000000000001', 'EC Sciences');

set local role authenticated;
set local "request.jwt.claim.sub" = 'ec100000-0000-0000-0000-000000000001';

create temporary table ec_suspend_test_device as
select * from public.register_attendance_device(
  'ec200000-0000-0000-0000-000000000001', 'ec-school', 'Suspension Test Device',
  'ec600000-0000-0000-0000-000000000001', 'ec400000-0000-0000-0000-000000000001', null
);

create temporary table ec_dept_scoped_device as
select * from public.register_attendance_device(
  'ec200000-0000-0000-0000-000000000001', 'ec-school', 'Sciences Block Scanner',
  'ec600000-0000-0000-0000-000000000001', 'ec400000-0000-0000-0000-000000000001',
  'ec500000-0000-0000-0000-000000000001'
);

reset role;

-- record_device_attendance now rejects a suspended tenant, matching every
-- sibling RPC - the real gap the review found (the actual scan-recording
-- hot path had no tenant-status check at all).
update public.tenants set status = 'suspended' where id = 'ec200000-0000-0000-0000-000000000001';

select throws_ok(
  format(
    $$select public.record_device_attendance(%L, 'ec-token-jss1-student', '2026-09-26T09:15:00Z'::timestamptz)$$,
    (select device_key from ec_suspend_test_device)
  ),
  'ATTENDANCE_TENANT_SUSPENDED',
  'record_device_attendance rejects a scan for a suspended tenant'
);

update public.tenants set status = 'active' where id = 'ec200000-0000-0000-0000-000000000001';

-- list_attendance_devices/revoke_attendance_device now both reject a
-- disabled attendance module, matching register_attendance_device's own
-- "same auth gate" (Subtask 2.2) - previously missing on both, and both
-- are security definer so RLS's own has_active_tenant_module check on
-- attendance_devices_select_permitted never applied to them anyway.
update public.tenant_modules set status = 'inactive'
where tenant_id = 'ec200000-0000-0000-0000-000000000001'
  and module_id = (select id from public.modules where slug = 'attendance');

set local role authenticated;
set local "request.jwt.claim.sub" = 'ec100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select * from public.list_attendance_devices('ec200000-0000-0000-0000-000000000001', 'ec-school')$$,
  'ATTENDANCE_MODULE_DISABLED',
  'list_attendance_devices rejects when the attendance module is disabled'
);

select throws_ok(
  format(
    $$select public.revoke_attendance_device('ec200000-0000-0000-0000-000000000001', 'ec-school', %L)$$,
    (select device_id from ec_suspend_test_device)
  ),
  'ATTENDANCE_MODULE_DISABLED',
  'revoke_attendance_device rejects when the attendance module is disabled'
);

reset role;

update public.tenant_modules set status = 'active'
where tenant_id = 'ec200000-0000-0000-0000-000000000001'
  and module_id = (select id from public.modules where slug = 'attendance');

-- revoke_attendance_device is idempotent - a second call against an
-- already-revoked device succeeds without overwriting revoked_at or
-- inserting a second device_revoked audit event.
set local role authenticated;
set local "request.jwt.claim.sub" = 'ec100000-0000-0000-0000-000000000001';

select public.revoke_attendance_device(
  'ec200000-0000-0000-0000-000000000001', 'ec-school', (select device_id from ec_suspend_test_device)
);

select lives_ok(
  format(
    $$select public.revoke_attendance_device('ec200000-0000-0000-0000-000000000001', 'ec-school', %L)$$,
    (select device_id from ec_suspend_test_device)
  ),
  'revoking an already-revoked device does not raise'
);

reset role;

select is(
  (
    select count(*)::integer from public.audit_events
    where tenant_id = 'ec200000-0000-0000-0000-000000000001'
      and action = 'attendance.device_revoked'
      and entity_id = (select device_id from ec_suspend_test_device)
  ),
  1,
  'double-revoking the same device inserts only ONE device_revoked audit event'
);

-- Deleting a department a device is scoped to auto-revokes that device
-- (Code review fix, resolved decision: fail safe instead of silently
-- widening the device to "unrestricted" via the FK's own on-delete-set-
-- null behavior).
delete from public.departments where id = 'ec500000-0000-0000-0000-000000000001';

select is(
  (select status from public.attendance_devices where id = (select device_id from ec_dept_scoped_device)),
  'revoked',
  'deleting a department auto-revokes any active device scoped to it'
);

select * from finish();

rollback;
