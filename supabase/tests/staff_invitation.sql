begin;

select plan(31);

select has_function(
  'public',
  'claim_staff_invitation_attempt',
  array['uuid', 'uuid', 'text', 'text', 'uuid', 'jsonb'],
  'staff invitation claim function exists'
);
select has_function(
  'public',
  'finalize_staff_invitation_attempt',
  array['uuid', 'uuid', 'text', 'text', 'uuid', 'text'],
  'staff invitation finalize function exists'
);

select ok(
  has_function_privilege(
    'service_role',
    'public.claim_staff_invitation_attempt(uuid,uuid,text,text,uuid,jsonb)',
    'EXECUTE'
  ),
  'service_role can claim staff invitation attempts'
);
select ok(
  not has_function_privilege(
    'public',
    'public.claim_staff_invitation_attempt(uuid,uuid,text,text,uuid,jsonb)',
    'EXECUTE'
  ),
  'public cannot claim staff invitation attempts'
);
select ok(
  not has_function_privilege(
    'anon',
    'public.claim_staff_invitation_attempt(uuid,uuid,text,text,uuid,jsonb)',
    'EXECUTE'
  ),
  'anon cannot claim staff invitation attempts'
);
select ok(
  not has_function_privilege(
    'authenticated',
    'public.claim_staff_invitation_attempt(uuid,uuid,text,text,uuid,jsonb)',
    'EXECUTE'
  ),
  'authenticated cannot claim staff invitation attempts'
);
select ok(
  has_function_privilege(
    'service_role',
    'public.finalize_staff_invitation_attempt(uuid,uuid,text,text,uuid,text)',
    'EXECUTE'
  ),
  'service_role can finalize staff invitation attempts'
);
select ok(
  not has_function_privilege(
    'authenticated',
    'public.finalize_staff_invitation_attempt(uuid,uuid,text,text,uuid,text)',
    'EXECUTE'
  ),
  'authenticated cannot finalize staff invitation attempts'
);

insert into auth.users (
  id,
  instance_id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  created_at,
  updated_at,
  raw_app_meta_data,
  raw_user_meta_data
) values (
  '82000000-0000-0000-0099-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated',
  'authenticated',
  'new-teacher-auth@example.test',
  '',
  now(),
  now(),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{}'::jsonb
);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('83000000-0000-0000-0000-000000000001', 'staff-invitation-test', 'Staff Invitation Test', 'school', 'active'),
  ('83000000-0000-0000-0000-000000000002', 'staff-invitation-suspended', 'Staff Invitation Suspended', 'school', 'suspended');

-- The actor: an active membership in the target tenant holding
-- membership.manage, resolved directly by claim_staff_invitation_attempt's
-- own in-RPC defense-in-depth check (not auth.uid(), since it runs as
-- service_role).
insert into public.user_profiles (id, email, display_name, status)
values ('82000000-0000-0000-0000-000000000001', 'staff-invitation-actor@example.test', 'Invitation Actor', 'active');

-- A non-assignable role template: no seeded role currently has
-- is_assignable = false, so this fixture is the only way to exercise that
-- branch of the role-validity check.
insert into public.role_templates (id, slug, display_name, template_scope, is_assignable, display_order)
values ('86000000-0000-0000-0000-000000000001', 'staff_invitation_test_non_assignable', 'Non-Assignable Test Role', 'tenant', false, 999);

-- A profile that is neither invited nor active-with-an-Auth-user (disabled),
-- to exercise STAFF_INVITATION_PROFILE_UNAVAILABLE.
insert into public.user_profiles (id, email, display_name, status)
values ('82000000-0000-0000-0000-000000000003', 'staff-invitation-disabled@example.test', 'Disabled Profile', 'disabled');

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select '85000000-0000-0000-0000-000000000001', '83000000-0000-0000-0000-000000000001', '82000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

-- A second actor with no membership.manage grant (teacher never holds it).
insert into public.user_profiles (id, email, display_name, status)
values ('82000000-0000-0000-0000-000000000002', 'staff-invitation-unauthorized@example.test', 'Unauthorized Actor', 'active');

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select '85000000-0000-0000-0000-000000000002', '83000000-0000-0000-0000-000000000001', '82000000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

select throws_ok(
  format(
    'select * from public.claim_staff_invitation_attempt(%L, %L, %L, %L, (select id from public.role_templates where slug = %L), %L)',
    '83000000-0000-0000-0000-000000000001',
    '82000000-0000-0000-0000-000000000002',
    'new-teacher@example.test',
    'New Teacher',
    'teacher',
    '{}'::jsonb
  ),
  'P0001',
  'STAFF_INVITATION_FORBIDDEN',
  'an actor without membership.manage cannot claim a staff invitation'
);

select throws_ok(
  format(
    'select * from public.claim_staff_invitation_attempt(%L, %L, %L, %L, (select id from public.role_templates where slug = %L), %L)',
    '83000000-0000-0000-0000-000000000002',
    '82000000-0000-0000-0000-000000000001',
    'new-teacher@example.test',
    'New Teacher',
    'teacher',
    '{}'::jsonb
  ),
  'P0001',
  'STAFF_INVITATION_TENANT_SUSPENDED',
  'a suspended tenant blocks staff invitation claims'
);

select throws_ok(
  format(
    'select * from public.claim_staff_invitation_attempt(%L, %L, %L, %L, (select id from public.role_templates where slug = %L), %L)',
    '83000000-0000-0000-0000-000000000001',
    '82000000-0000-0000-0000-000000000001',
    'new-parent@example.test',
    'New Parent',
    'parent_guardian',
    '{}'::jsonb
  ),
  'P0001',
  'STAFF_INVITATION_INVALID_ROLE',
  'parent_guardian is rejected as an invitable staff role'
);

select throws_ok(
  format(
    'select * from public.claim_staff_invitation_attempt(%L, %L, %L, %L, (select id from public.role_templates where slug = %L), %L)',
    '83000000-0000-0000-0000-000000000001',
    '82000000-0000-0000-0000-000000000001',
    'new-teacher@example.test',
    'New Teacher',
    'teacher',
    '{"academicLevelIds": []}'::jsonb
  ),
  'P0001',
  'STAFF_INVITATION_INVALID_SCOPE',
  'an invalid scope shape is rejected'
);

select throws_ok(
  format(
    'select * from public.claim_staff_invitation_attempt(%L, %L, %L, %L, %L, %L)',
    '83000000-0000-0000-0000-000000000001',
    '82000000-0000-0000-0000-000000000001',
    'new-teacher@example.test',
    'New Teacher',
    '86000000-0000-0000-0000-000000000001',
    '{}'::jsonb
  ),
  'P0001',
  'STAFF_INVITATION_INVALID_ROLE',
  'a non-assignable role template is rejected'
);

select throws_ok(
  format(
    'select * from public.claim_staff_invitation_attempt(%L, %L, %L, %L, (select id from public.role_templates where slug = %L), %L)',
    '83000000-0000-0000-0000-000000000001',
    '82000000-0000-0000-0000-000000000001',
    'staff-invitation-disabled@example.test',
    'Disabled Profile',
    'teacher',
    '{}'::jsonb
  ),
  'P0001',
  'STAFF_INVITATION_PROFILE_UNAVAILABLE',
  'a disabled profile cannot be invited'
);

-- A brand-new email: no existing profile or membership. This is the core
-- case the initial-admin claim RPC never has to handle - it must find-or-
-- create both rows in one transaction.
create temporary table staff_claim as
select *
from public.claim_staff_invitation_attempt(
  '83000000-0000-0000-0000-000000000001',
  '82000000-0000-0000-0000-000000000001',
  'New-Teacher@Example.test',
  '  New Teacher  ',
  (select id from public.role_templates where slug = 'teacher'),
  '{}'::jsonb
);

select is(
  (select count(*)::integer from staff_claim),
  1,
  'a brand-new staff invitation is claimed once'
);
select is(
  (select invitation_email from staff_claim),
  'new-teacher@example.test',
  'the claimed email is normalized to lowercase'
);
select ok(
  (select auth_user_id from staff_claim) is null,
  'a brand-new email has no linked Auth user yet'
);
select ok(
  exists (
    select 1 from public.user_profiles
    where email = 'new-teacher@example.test' and status = 'invited'
  ),
  'claim creates a new invited profile for a brand-new email'
);
select ok(
  exists (
    select 1 from public.memberships m
    join public.role_templates rt on rt.id = m.role_template_id
    where m.tenant_id = '83000000-0000-0000-0000-000000000001'
      and rt.slug = 'teacher'
      and m.status = 'invited'
      and m.invitation_status = 'pending'
  ),
  'claim creates a new invited membership with the requested role'
);

select throws_ok(
  format(
    'select * from public.claim_staff_invitation_attempt(%L, %L, %L, %L, (select id from public.role_templates where slug = %L), %L)',
    '83000000-0000-0000-0000-000000000001',
    '82000000-0000-0000-0000-000000000001',
    'new-teacher@example.test',
    'New Teacher',
    'teacher',
    '{}'::jsonb
  ),
  'P0001',
  'STAFF_INVITATION_NOT_RETRYABLE',
  'a fresh pending claim cannot be claimed again immediately'
);

select throws_ok(
  format(
    'select * from public.finalize_staff_invitation_attempt(%L, %L, %L, %L, %L, null)',
    (select membership_id from staff_claim),
    '00000000-0000-0000-0000-000000000099',
    'pending',
    'invite',
    null
  ),
  'P0001',
  'STAFF_INVITATION_ATTEMPT_STALE',
  'a stale attempt id cannot finalize a newer claim'
);

select lives_ok(
  format(
    'select * from public.finalize_staff_invitation_attempt(%L, %L, %L, %L, %L, null)',
    (select membership_id from staff_claim),
    (select attempt_id from staff_claim),
    'pending',
    'invite',
    '82000000-0000-0000-0099-000000000001'
  ),
  'the current attempt can be finalized'
);
select is(
  (
    select auth_user_id::text
    from public.user_profiles
    where email = 'new-teacher@example.test'
  ),
  '82000000-0000-0000-0099-000000000001',
  'finalization links the returned Auth user id to the newly-created profile'
);
select is(
  (
    select invitation_status
    from public.memberships
    where id = (select membership_id from staff_claim)
  ),
  'pending',
  'confirmed provider acceptance is persisted'
);

-- Retry after a failed delivery: same membership, new attempt.
update public.memberships
set invitation_status = 'failed'
where id = (select membership_id from staff_claim);

create temporary table retry_claim as
select *
from public.claim_staff_invitation_attempt(
  '83000000-0000-0000-0000-000000000001',
  '82000000-0000-0000-0000-000000000001',
  'new-teacher@example.test',
  'New Teacher',
  (select id from public.role_templates where slug = 'teacher'),
  '{}'::jsonb
);

select is(
  (select count(*)::integer from retry_claim),
  1,
  'a failed delivery can be claimed again for retry'
);
select is(
  (select membership_id from retry_claim),
  (select membership_id from staff_claim),
  'retry reuses the existing membership rather than creating a duplicate'
);
select is(
  (select attempt_number from retry_claim),
  2,
  'retry increments the attempt count rather than resetting it'
);

select lives_ok(
  format(
    'select * from public.finalize_staff_invitation_attempt(%L, %L, %L, %L, null, %L)',
    (select membership_id from retry_claim),
    (select attempt_id from retry_claim),
    'failed',
    'invite',
    'provider_rejected'
  ),
  'a confirmed provider failure can be finalized'
);

-- An existing active, Auth-linked profile invited into a second tenant:
-- claim must reuse the existing profile and report its auth_user_id so the
-- TypeScript service layer knows to use the recovery delivery path, not
-- inviteUserByEmail (which would reject an email that already has an Auth
-- user).
insert into public.tenants (id, slug, display_name, tenant_type, status)
values ('83000000-0000-0000-0000-000000000003', 'staff-invitation-second-tenant', 'Staff Invitation Second Tenant', 'school', 'active');

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select '85000000-0000-0000-0000-000000000003', '83000000-0000-0000-0000-000000000003', '82000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

update public.user_profiles
set auth_user_id = '82000000-0000-0000-0099-000000000001'
where email = 'new-teacher@example.test';

create temporary table cross_tenant_claim as
select *
from public.claim_staff_invitation_attempt(
  '83000000-0000-0000-0000-000000000003',
  '82000000-0000-0000-0000-000000000001',
  'new-teacher@example.test',
  'New Teacher',
  (select id from public.role_templates where slug = 'accountant'),
  '{}'::jsonb
);

select is(
  (select count(*)::integer from cross_tenant_claim),
  1,
  'an existing active profile can be invited into a second tenant'
);
select is(
  (select auth_user_id from cross_tenant_claim),
  '82000000-0000-0000-0099-000000000001'::uuid,
  'the claim reports the existing Auth user id for the recovery delivery path'
);
select isnt(
  (select membership_id from cross_tenant_claim),
  (select membership_id from staff_claim),
  'the second-tenant invitation creates a distinct membership, not a duplicate of the first'
);

select * from finish();

rollback;
