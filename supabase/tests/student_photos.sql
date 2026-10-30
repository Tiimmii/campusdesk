-- S17-2 follow-up: student photos for printed ID cards.
--
-- Fixtures mirror qr_code_attendance.sql's own shape: one tenant (records
-- module active), two academic levels (JSS1/JSS2), an unrestricted School
-- Administrator, a School Administrator membership scoped to JSS1 only
-- (to prove update_student_photo's has_student_scope re-check actually
-- restricts), and a Teacher (records.student.read but not .manage, to
-- prove the permission gate rejects them outright).
--
-- Storage RLS itself (student_photos_select/insert/update/delete_permitted)
-- is not exercised via a direct storage.objects insert here - no existing
-- pgTAP file in this codebase does that for any bucket (school-branding,
-- user-avatars, broadcast-attachments all stop at asserting the bucket's
-- own config); it is the same has_tenant_permission/has_student_scope
-- shape already covered below via the RPCs, applied to storage.objects
-- instead of a table row, matching school-branding's (000011) own
-- established policy shape exactly.

begin;

select plan(10);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('eb100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'eb-admin@example.test', '', now(), now(), now(), '{}', '{}'),
  ('eb100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'eb-admin-jss1-only@example.test', '', now(), now(), now(), '{}', '{}'),
  ('eb100000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'eb-teacher@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('eb200000-0000-0000-0000-000000000001', 'eb-school', 'EB School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select 'eb200000-0000-0000-0000-000000000001'::uuid, m.id, 'active'
from public.modules m
where m.slug = 'records';

insert into public.user_profiles (id, auth_user_id, email, first_name, last_name, display_name, status) values
  ('eb300000-0000-0000-0000-000000000001', 'eb100000-0000-0000-0000-000000000001', 'eb-admin@example.test', 'Eb', 'Admin', 'Eb Admin', 'active'),
  ('eb300000-0000-0000-0000-000000000002', 'eb100000-0000-0000-0000-000000000002', 'eb-admin-jss1-only@example.test', 'Eb', 'AdminJ1', 'Eb AdminJ1', 'active'),
  ('eb300000-0000-0000-0000-000000000003', 'eb100000-0000-0000-0000-000000000003', 'eb-teacher@example.test', 'Eb', 'Teacher', 'Eb Teacher', 'active');

insert into public.academic_levels (id, tenant_id, name, sequence) values
  ('eb400000-0000-0000-0000-000000000001', 'eb200000-0000-0000-0000-000000000001', 'EB JSS1', 1),
  ('eb400000-0000-0000-0000-000000000002', 'eb200000-0000-0000-0000-000000000001', 'EB JSS2', 2);

insert into public.students (id, tenant_id, first_name, last_name, academic_level_id, department_id, status) values
  ('eb700000-0000-0000-0000-000000000001', 'eb200000-0000-0000-0000-000000000001', 'Ada', 'JSS1A', 'eb400000-0000-0000-0000-000000000001', null, 'active'),
  ('eb700000-0000-0000-0000-000000000002', 'eb200000-0000-0000-0000-000000000001', 'Chi', 'JSS2A', 'eb400000-0000-0000-0000-000000000002', null, 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'eb200000-0000-0000-0000-000000000001'::uuid, 'eb300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'eb200000-0000-0000-0000-000000000001'::uuid, 'eb300000-0000-0000-0000-000000000003'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'teacher';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'eb200000-0000-0000-0000-000000000001'::uuid, 'eb300000-0000-0000-0000-000000000002'::uuid, rt.id, 'active',
  jsonb_build_object('academicLevelIds', jsonb_build_array('eb400000-0000-0000-0000-000000000001'))
from public.role_templates rt where rt.slug = 'school_administrator';

-- ---------------------------------------------------------------------------
-- student-photos bucket config (mirrors school-branding's own shape).
-- ---------------------------------------------------------------------------

select is(
  (select public from storage.buckets where id = 'student-photos'),
  false,
  'the student-photos bucket is private'
);

select is(
  (select file_size_limit from storage.buckets where id = 'student-photos'),
  2097152::bigint,
  'the student-photos bucket enforces a 2MB size limit'
);

select is(
  (select allowed_mime_types from storage.buckets where id = 'student-photos'),
  '{image/png,image/jpeg}'::text[],
  'the student-photos bucket only accepts PNG/JPEG'
);

-- ---------------------------------------------------------------------------
-- update_student_photo: set, get_students_for_id_cards reflects it, clear.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'eb100000-0000-0000-0000-000000000001';

create temporary table eb_set_photo as
select * from public.update_student_photo(
  'eb200000-0000-0000-0000-000000000001', 'eb-school', 'eb700000-0000-0000-0000-000000000001',
  'tenants/eb200000-0000-0000-0000-000000000001/students/eb700000-0000-0000-0000-000000000001/abc.png'
);

reset role;

select is(
  (select photo_path from eb_set_photo),
  'tenants/eb200000-0000-0000-0000-000000000001/students/eb700000-0000-0000-0000-000000000001/abc.png',
  'update_student_photo sets photo_path to the provided path'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'eb100000-0000-0000-0000-000000000001';

select is(
  (
    select photo_path from public.get_students_for_id_cards(
      'eb200000-0000-0000-0000-000000000001', 'eb-school',
      array['eb700000-0000-0000-0000-000000000001']::uuid[]
    )
  ),
  'tenants/eb200000-0000-0000-0000-000000000001/students/eb700000-0000-0000-0000-000000000001/abc.png',
  'get_students_for_id_cards returns the same photo_path'
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'eb100000-0000-0000-0000-000000000001';

create temporary table eb_clear_photo as
select * from public.update_student_photo(
  'eb200000-0000-0000-0000-000000000001', 'eb-school', 'eb700000-0000-0000-0000-000000000001', null
);

reset role;

select is(
  (select photo_path from eb_clear_photo),
  null,
  'update_student_photo(null) clears the photo'
);

select is(
  (
    select count(*)::integer from public.audit_events
    where tenant_id = 'eb200000-0000-0000-0000-000000000001'
      and action = 'records.student_photo_updated'
  ),
  2,
  'one audit_events row per update_student_photo call (set + clear)'
);

-- ---------------------------------------------------------------------------
-- Rejections: bad path prefix, no permission, out of scope.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'eb100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select public.update_student_photo('eb200000-0000-0000-0000-000000000001', 'eb-school', 'eb700000-0000-0000-0000-000000000001', 'tenants/some-other-tenant/students/eb700000-0000-0000-0000-000000000001/abc.png')$$,
  'STUDENT_RECORD_INVALID_PHOTO_PATH',
  'a photo path not prefixed for this exact tenant/student is rejected'
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'eb100000-0000-0000-0000-000000000003';

select throws_ok(
  $$select public.update_student_photo('eb200000-0000-0000-0000-000000000001', 'eb-school', 'eb700000-0000-0000-0000-000000000001', 'tenants/eb200000-0000-0000-0000-000000000001/students/eb700000-0000-0000-0000-000000000001/abc.png')$$,
  'STUDENT_RECORD_FORBIDDEN',
  'a Teacher without records.student.manage is rejected outright'
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'eb100000-0000-0000-0000-000000000002';

select throws_ok(
  $$select public.update_student_photo('eb200000-0000-0000-0000-000000000001', 'eb-school', 'eb700000-0000-0000-0000-000000000002', 'tenants/eb200000-0000-0000-0000-000000000001/students/eb700000-0000-0000-0000-000000000002/abc.png')$$,
  'STUDENT_RECORD_SCOPE_DENIED',
  'the JSS1-scoped admin is rejected from setting a photo for a JSS2 student (out of scope)'
);

reset role;

select * from finish();

rollback;
