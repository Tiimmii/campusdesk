-- Records avatars, extended to Guardians and Prospects (000176).
--
-- Guardian part mirrors record_table_avatars.sql's (000175) own
-- role-switching storage RLS test, just for the new
-- user_avatars_select_tenant_guardian policy instead of the staff one -
-- same no-RPC-wrapper situation, so storage.objects is exercised directly.
--
-- Prospect part mirrors student_photos.sql's (000170) own
-- update_student_photo test shape for update_prospect_photo, minus every
-- has_student_scope-equivalent assertion - prospects have no scope
-- dimension at all (000021's own header comment), so
-- has_tenant_permission alone is the complete authorization check.

begin;

select plan(10);

-- ---------------------------------------------------------------------------
-- Fixtures: Prospect RPC
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('ee100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ee-admin@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ee100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ee-accountant@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('ee200000-0000-0000-0000-000000000001', 'ee-school', 'EE School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select 'ee200000-0000-0000-0000-000000000001'::uuid, m.id, 'active'
from public.modules m
where m.slug = 'records';

insert into public.user_profiles (id, auth_user_id, email, first_name, last_name, display_name, status) values
  ('ee300000-0000-0000-0000-000000000001', 'ee100000-0000-0000-0000-000000000001', 'ee-admin@example.test', 'Ee', 'Admin', 'Ee Admin', 'active'),
  ('ee300000-0000-0000-0000-000000000002', 'ee100000-0000-0000-0000-000000000002', 'ee-accountant@example.test', 'Ee', 'Accountant', 'Ee Accountant', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ee200000-0000-0000-0000-000000000001'::uuid, 'ee300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ee200000-0000-0000-0000-000000000001'::uuid, 'ee300000-0000-0000-0000-000000000002'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'accountant';

insert into public.prospects (id, tenant_id, first_name, last_name, status) values
  ('ee700000-0000-0000-0000-000000000001', 'ee200000-0000-0000-0000-000000000001', 'Tomi', 'Prospect', 'inquiry');

-- ---------------------------------------------------------------------------
-- update_prospect_photo: set, clear, audit trail.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000001';

create temporary table ee_set_photo as
select * from public.update_prospect_photo(
  'ee200000-0000-0000-0000-000000000001', 'ee-school', 'ee700000-0000-0000-0000-000000000001',
  'tenants/ee200000-0000-0000-0000-000000000001/prospects/ee700000-0000-0000-0000-000000000001/abc.png'
);

reset role;

select is(
  (select photo_path from ee_set_photo),
  'tenants/ee200000-0000-0000-0000-000000000001/prospects/ee700000-0000-0000-0000-000000000001/abc.png',
  'update_prospect_photo sets photo_path to the provided path'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000001';

create temporary table ee_clear_photo as
select * from public.update_prospect_photo(
  'ee200000-0000-0000-0000-000000000001', 'ee-school', 'ee700000-0000-0000-0000-000000000001', null
);

reset role;

select is(
  (select photo_path from ee_clear_photo),
  null,
  'update_prospect_photo(null) clears the photo'
);

select is(
  (
    select count(*)::integer from public.audit_events
    where tenant_id = 'ee200000-0000-0000-0000-000000000001'
      and action = 'records.prospect_photo_updated'
  ),
  2,
  'one audit_events row per update_prospect_photo call (set + clear)'
);

-- ---------------------------------------------------------------------------
-- Rejections: bad path prefix, no permission.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000001';

select throws_ok(
  $$select public.update_prospect_photo('ee200000-0000-0000-0000-000000000001', 'ee-school', 'ee700000-0000-0000-0000-000000000001', 'tenants/some-other-tenant/prospects/ee700000-0000-0000-0000-000000000001/abc.png')$$,
  'PROSPECT_RECORD_INVALID_PHOTO_PATH',
  'a photo path not prefixed for this exact tenant/prospect is rejected'
);

reset role;

set local role authenticated;
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000002';

select throws_ok(
  $$select public.update_prospect_photo('ee200000-0000-0000-0000-000000000001', 'ee-school', 'ee700000-0000-0000-0000-000000000001', 'tenants/ee200000-0000-0000-0000-000000000001/prospects/ee700000-0000-0000-0000-000000000001/abc.png')$$,
  'PROSPECT_RECORD_FORBIDDEN',
  'an Accountant without records.prospect.manage is rejected outright'
);

reset role;

-- ---------------------------------------------------------------------------
-- Fixtures: Guardian storage RLS
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('ee100000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ee-guardian@example.test', '', now(), now(), now(), '{}', '{}'),
  ('ee100000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ee-farouk@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('ee200000-0000-0000-0000-000000000002', 'ef-school', 'EF School', 'school', 'active');

insert into public.user_profiles (id, auth_user_id, email, first_name, last_name, display_name, status) values
  ('ee300000-0000-0000-0000-000000000003', 'ee100000-0000-0000-0000-000000000003', 'ee-guardian@example.test', 'Ee', 'Guardian', 'Ee Guardian', 'active'),
  ('ee300000-0000-0000-0000-000000000004', 'ee100000-0000-0000-0000-000000000004', 'ee-farouk@example.test', 'Farouk', 'Admin', 'Farouk Admin', 'active');

-- The guardian: a parent_guardian-role membership at EE School.
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ee200000-0000-0000-0000-000000000001'::uuid, 'ee300000-0000-0000-0000-000000000003'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'parent_guardian';

-- Farouk: School Administrator at the UNRELATED EF School only.
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'ee200000-0000-0000-0000-000000000002'::uuid, 'ee300000-0000-0000-0000-000000000004'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator';

update public.user_profiles
set avatar_url = 'users/ee100000-0000-0000-0000-000000000003/avatar/test.png'
where id = 'ee300000-0000-0000-0000-000000000003';

insert into storage.objects (bucket_id, name, owner)
values ('user-avatars', 'users/ee100000-0000-0000-0000-000000000003/avatar/test.png', 'ee100000-0000-0000-0000-000000000003');

set local role authenticated;

-- The guardian can still read their own avatar (pre-existing
-- user_avatars_select_own, untouched by this migration).
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000003';
select is(
  (select count(*)::integer from storage.objects where bucket_id = 'user-avatars' and name = 'users/ee100000-0000-0000-0000-000000000003/avatar/test.png'),
  1,
  'the guardian can still read their own avatar object'
);

-- Admin (records.guardian.read at EE School, same tenant as the guardian) can read it.
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000001';
select is(
  (select count(*)::integer from storage.objects where bucket_id = 'user-avatars' and name = 'users/ee100000-0000-0000-0000-000000000003/avatar/test.png'),
  1,
  'a tenant records.guardian.read holder can read a guardian''s avatar object'
);

-- Accountant (same tenant, no records.guardian.read grant) cannot.
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000002';
select is(
  (select count(*)::integer from storage.objects where bucket_id = 'user-avatars' and name = 'users/ee100000-0000-0000-0000-000000000003/avatar/test.png'),
  0,
  'a same-tenant viewer without records.guardian.read cannot read the guardian''s avatar object'
);

-- Farouk (records.guardian.read via school_administrator, but only at the
-- UNRELATED EF School) cannot - proves no cross-tenant leak.
set local "request.jwt.claim.sub" = 'ee100000-0000-0000-0000-000000000004';
select is(
  (select count(*)::integer from storage.objects where bucket_id = 'user-avatars' and name = 'users/ee100000-0000-0000-0000-000000000003/avatar/test.png'),
  0,
  'a records.guardian.read holder in an unrelated tenant cannot read the avatar - no cross-tenant leak'
);

reset role;

select is(
  (select count(*)::integer from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'user_avatars_select_tenant_guardian'),
  1,
  'the guardian-visibility policy exists on storage.objects'
);

select * from finish();

rollback;
