-- Records avatars follow-up (000175): staff_directory now exposes
-- avatar_url, and a new storage policy lets an admin/staff viewer with
-- records.staff.read sign a COLLEAGUE's user-avatars object (self-service
-- only - no admin upload path for staff). That policy is genuinely novel
-- (every other bucket's RLS in this codebase stays owner-only or
-- tenant+scope gated off a path-embedded tenant_id; user-avatars has no
-- tenant_id in its path at all, so the policy joins out to
-- memberships/role_templates instead) - worth a direct storage.objects
-- RLS test via role-switching (access_request_decision_rls.sql's own
-- pattern), not just asserting it exists.
--
-- Fixtures: two unrelated tenants (EC School, ED School). Dana (teacher,
-- EC School, no records.staff.read) and Amara (school_administrator, EC
-- School, has records.staff.read by default) both view Chidi's avatar -
-- Chidi is a teacher ONLY at EC School. Farouk (school_administrator at
-- the UNRELATED ED School) proves no cross-tenant leak: he shares no
-- tenant with Chidi at all.

begin;

select plan(6);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('ec100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ec-amara@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ec100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ec-dana@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ec100000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ec-chidi@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ec100000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ec-farouk@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('ec200000-0000-0000-0000-000000000001', 'ec-school', 'EC School', 'school', 'active'),
  ('ec200000-0000-0000-0000-000000000002', 'ed-school', 'ED School', 'school', 'active');

insert into public.user_profiles (id, auth_user_id, email, first_name, last_name, display_name, status) values
  ('ec300000-0000-0000-0000-000000000001', 'ec100000-0000-0000-0000-000000000001', 'ec-amara@example.test', 'Amara', 'Admin', 'Amara Admin', 'active'),
  ('ec300000-0000-0000-0000-000000000002', 'ec100000-0000-0000-0000-000000000002', 'ec-dana@example.test', 'Dana', 'Teacher', 'Dana Teacher', 'active'),
  ('ec300000-0000-0000-0000-000000000003', 'ec100000-0000-0000-0000-000000000003', 'ec-chidi@example.test', 'Chidi', 'Teacher', 'Chidi Teacher', 'active'),
  ('ec300000-0000-0000-0000-000000000004', 'ec100000-0000-0000-0000-000000000004', 'ec-farouk@example.test', 'Farouk', 'Admin', 'Farouk Admin', 'active');

-- Amara: School Administrator at EC School (has records.staff.read by default).
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ec200000-0000-0000-0000-000000000001'::uuid, 'ec300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator';

-- Dana: Teacher at EC School (no records.staff.read grant by default).
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ec200000-0000-0000-0000-000000000001'::uuid, 'ec300000-0000-0000-0000-000000000002'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'teacher';

-- Chidi: the avatar's owner, Teacher at EC School only (no membership at ED School).
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ec200000-0000-0000-0000-000000000001'::uuid, 'ec300000-0000-0000-0000-000000000003'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'teacher';

-- Farouk: School Administrator at the UNRELATED ED School only.
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ec200000-0000-0000-0000-000000000002'::uuid, 'ec300000-0000-0000-0000-000000000004'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator';

-- Chidi's own avatar object, at the path convention 000097 established.
insert into storage.objects (bucket_id, name, owner)
values ('user-avatars', 'users/ec100000-0000-0000-0000-000000000003/avatar/test.png', 'ec100000-0000-0000-0000-000000000003');

-- ---------------------------------------------------------------------------
-- staff_directory exposes avatar_url (path, not yet a signed URL)
-- ---------------------------------------------------------------------------

update public.user_profiles
set avatar_url = 'users/ec100000-0000-0000-0000-000000000003/avatar/test.png'
where id = 'ec300000-0000-0000-0000-000000000003';

select is(
  (select avatar_url from public.staff_directory where tenant_id = 'ec200000-0000-0000-0000-000000000001' and user_profile_id = 'ec300000-0000-0000-0000-000000000003'),
  'users/ec100000-0000-0000-0000-000000000003/avatar/test.png',
  'staff_directory exposes the staff member''s own avatar_url path'
);

-- ---------------------------------------------------------------------------
-- user-avatars storage RLS: colleague visibility
-- ---------------------------------------------------------------------------

set local role authenticated;

-- Chidi can still read his own avatar (pre-existing user_avatars_select_own,
-- untouched by this migration).
set local "request.jwt.claim.sub" = 'ec100000-0000-0000-0000-000000000003';
select is(
  (select count(*)::integer from storage.objects where bucket_id = 'user-avatars' and name = 'users/ec100000-0000-0000-0000-000000000003/avatar/test.png'),
  1,
  'the avatar owner can still read their own avatar object'
);

-- Amara (records.staff.read at EC School, same tenant as Chidi) can read it.
set local "request.jwt.claim.sub" = 'ec100000-0000-0000-0000-000000000001';
select is(
  (select count(*)::integer from storage.objects where bucket_id = 'user-avatars' and name = 'users/ec100000-0000-0000-0000-000000000003/avatar/test.png'),
  1,
  'a tenant staff-read holder can read a colleague''s avatar object'
);

-- Dana (same tenant as Chidi, but no records.staff.read grant) cannot.
set local "request.jwt.claim.sub" = 'ec100000-0000-0000-0000-000000000002';
select is(
  (select count(*)::integer from storage.objects where bucket_id = 'user-avatars' and name = 'users/ec100000-0000-0000-0000-000000000003/avatar/test.png'),
  0,
  'a same-tenant viewer without records.staff.read cannot read a colleague''s avatar object'
);

-- Farouk (records.staff.read, but only at the UNRELATED ED School) cannot -
-- proves the policy doesn't leak across tenants.
set local "request.jwt.claim.sub" = 'ec100000-0000-0000-0000-000000000004';
select is(
  (select count(*)::integer from storage.objects where bucket_id = 'user-avatars' and name = 'users/ec100000-0000-0000-0000-000000000003/avatar/test.png'),
  0,
  'a staff-read holder in an unrelated tenant cannot read the avatar - no cross-tenant leak'
);

reset role;

select is(
  (select count(*)::integer from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'user_avatars_select_tenant_staff_colleague'),
  1,
  'the colleague-visibility policy exists on storage.objects'
);

select * from finish();

rollback;
