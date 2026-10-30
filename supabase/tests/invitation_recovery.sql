begin;

select plan(30);

select has_function(
  'public',
  'claim_initial_admin_invitation_attempt',
  array['uuid', 'uuid', 'uuid', 'uuid'],
  'invitation attempt claim function exists'
);
select has_function(
  'public',
  'finalize_initial_admin_invitation_attempt',
  array['uuid', 'uuid', 'text', 'text', 'uuid', 'text'],
  'invitation attempt finalization function exists'
);

select ok(
  has_function_privilege(
    'service_role',
    'public.claim_initial_admin_invitation_attempt(uuid,uuid,uuid,uuid)',
    'EXECUTE'
  ),
  'service_role can claim invitation attempts'
);
select ok(
  not has_function_privilege(
    'public',
    'public.claim_initial_admin_invitation_attempt(uuid,uuid,uuid,uuid)',
    'EXECUTE'
  ),
  'public cannot claim invitation attempts'
);
select ok(
  not has_function_privilege(
    'anon',
    'public.claim_initial_admin_invitation_attempt(uuid,uuid,uuid,uuid)',
    'EXECUTE'
  ),
  'anon cannot claim invitation attempts'
);
select ok(
  not has_function_privilege(
    'authenticated',
    'public.claim_initial_admin_invitation_attempt(uuid,uuid,uuid,uuid)',
    'EXECUTE'
  ),
  'authenticated cannot claim invitation attempts'
);
select ok(
  has_function_privilege(
    'service_role',
    'public.finalize_initial_admin_invitation_attempt(uuid,uuid,text,text,uuid,text)',
    'EXECUTE'
  ),
  'service_role can finalize invitation attempts'
);
select ok(
  not has_function_privilege(
    'public',
    'public.finalize_initial_admin_invitation_attempt(uuid,uuid,text,text,uuid,text)',
    'EXECUTE'
  ),
  'public cannot finalize invitation attempts'
);
select ok(
  not has_function_privilege(
    'anon',
    'public.finalize_initial_admin_invitation_attempt(uuid,uuid,text,text,uuid,text)',
    'EXECUTE'
  ),
  'anon cannot finalize invitation attempts'
);
select ok(
  not has_function_privilege(
    'authenticated',
    'public.finalize_initial_admin_invitation_attempt(uuid,uuid,text,text,uuid,text)',
    'EXECUTE'
  ),
  'authenticated cannot finalize invitation attempts'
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
  '41000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated',
  'authenticated',
  'invitation-admin@example.test',
  '',
  now(),
  now(),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{}'::jsonb
);

insert into public.user_profiles (
  id,
  auth_user_id,
  email,
  display_name,
  status
) values
  (
    '42000000-0000-0000-0000-000000000001',
    null,
    'invitation-actor@example.test',
    'Invitation Actor',
    'active'
  ),
  (
    '42000000-0000-0000-0000-000000000002',
    null,
    'invitation-admin@example.test',
    'Invitation Admin',
    'invited'
  ),
  (
    '42000000-0000-0000-0000-000000000003',
    null,
    'invitation-duplicate@example.test',
    'Invitation Duplicate',
    'invited'
  );

insert into public.tenants (
  id,
  slug,
  display_name,
  tenant_type,
  status
) values (
  '43000000-0000-0000-0000-000000000001',
  'invitation-recovery-test',
  'Invitation Recovery Test',
  'school',
  'setup'
);

insert into public.access_requests (
  id,
  tenant_id,
  school_name,
  contact_name,
  contact_email,
  status
) values (
  '44000000-0000-0000-0000-000000000001',
  '43000000-0000-0000-0000-000000000001',
  'Invitation Recovery Test',
  'Test Contact',
  'invitation-admin@example.test',
  'provisioned'
);

insert into public.memberships (
  id,
  tenant_id,
  user_profile_id,
  role_template_id,
  status,
  invitation_email,
  invitation_status,
  metadata
)
select
  '45000000-0000-0000-0000-000000000001',
  '43000000-0000-0000-0000-000000000001',
  '42000000-0000-0000-0000-000000000002',
  id,
  'invited',
  'invitation-admin@example.test',
  'not_sent',
  jsonb_build_object(
    'provisionedFromAccessRequestId',
    '44000000-0000-0000-0000-000000000001',
    'invitationDelivery',
    'not_implemented_s2_3'
  )
from public.role_templates
where slug = 'school_administrator'
limit 1;

create temporary table invitation_claim as
select *
from public.claim_initial_admin_invitation_attempt(
  '44000000-0000-0000-0000-000000000001',
  '43000000-0000-0000-0000-000000000001',
  '45000000-0000-0000-0000-000000000001',
  '42000000-0000-0000-0000-000000000001'
);

select is(
  (select count(*)::integer from invitation_claim),
  1,
  'a valid initial administrator invitation is claimed once'
);
select is(
  (
    select jsonb_typeof(metadata -> 'invitationDelivery')
    from public.memberships
    where id = '45000000-0000-0000-0000-000000000001'
  ),
  'object',
  'legacy string invitation metadata is normalized to an object'
);
select ok(
  (
    select metadata -> 'invitationDelivery' ->> 'attemptId' is not null
    from public.memberships
    where id = '45000000-0000-0000-0000-000000000001'
  ),
  'claim records an attempt id'
);
select is(
  (
    select invitation_status
    from public.memberships
    where id = '45000000-0000-0000-0000-000000000001'
  ),
  'pending',
  'claim moves the existing membership to pending'
);

select throws_ok(
  $$
    select *
    from public.claim_initial_admin_invitation_attempt(
      '44000000-0000-0000-0000-000000000001',
      '43000000-0000-0000-0000-000000000001',
      '45000000-0000-0000-0000-000000000001',
      '42000000-0000-0000-0000-000000000001'
    )
  $$,
  'P0001',
  'INVITATION_NOT_RETRYABLE',
  'a fresh pending attempt cannot be claimed twice'
);
select throws_ok(
  $$
    select *
    from public.claim_initial_admin_invitation_attempt(
      '44000000-0000-0000-0000-000000000001',
      '43000000-0000-0000-0000-000000000001',
      '45000000-0000-0000-0000-000000000099',
      '42000000-0000-0000-0000-000000000001'
    )
  $$,
  'P0001',
  'INVITATION_TARGET_UNAVAILABLE',
  'an unrelated membership is rejected'
);
select throws_ok(
  $$
    select *
    from public.finalize_initial_admin_invitation_attempt(
      '45000000-0000-0000-0000-000000000001',
      '00000000-0000-0000-0000-000000000001',
      'pending',
      'invite',
      null,
      null
    )
  $$,
  'P0001',
  'INVITATION_ATTEMPT_STALE',
  'a stale attempt id cannot finalize a newer claim'
);

insert into public.memberships (
  id,
  tenant_id,
  user_profile_id,
  role_template_id,
  status,
  invitation_email,
  invitation_status,
  metadata
)
select
  '45000000-0000-0000-0000-000000000002',
  '43000000-0000-0000-0000-000000000001',
  '42000000-0000-0000-0000-000000000003',
  id,
  'invited',
  'invitation-duplicate@example.test',
  'failed',
  jsonb_build_object(
    'provisionedFromAccessRequestId',
    '44000000-0000-0000-0000-000000000001'
  )
from public.role_templates
where slug = 'school_administrator'
limit 1;

select throws_ok(
  $$
    select *
    from public.claim_initial_admin_invitation_attempt(
      '44000000-0000-0000-0000-000000000001',
      '43000000-0000-0000-0000-000000000001',
      '45000000-0000-0000-0000-000000000002',
      '42000000-0000-0000-0000-000000000001'
    )
  $$,
  'P0001',
  'INVITATION_TARGET_AMBIGUOUS',
  'duplicate initial administrator memberships are rejected'
);
select throws_ok(
  format(
    'select * from public.finalize_initial_admin_invitation_attempt(%L, %L, %L, %L, %L, null)',
    '45000000-0000-0000-0000-000000000001',
    (select attempt_id from invitation_claim),
    'pending',
    'invite',
    '41000000-0000-0000-0000-000000000001'
  ),
  'P0001',
  'INVITATION_TARGET_AMBIGUOUS',
  'a duplicate initial administrator membership blocks finalization'
);

delete from public.memberships
where id = '45000000-0000-0000-0000-000000000002';

update public.user_profiles
set email = 'changed-after-claim@example.test'
where id = '42000000-0000-0000-0000-000000000002';

select throws_ok(
  format(
    'select * from public.finalize_initial_admin_invitation_attempt(%L, %L, %L, %L, %L, null)',
    '45000000-0000-0000-0000-000000000001',
    (select attempt_id from invitation_claim),
    'pending',
    'invite',
    '41000000-0000-0000-0000-000000000001'
  ),
  'P0001',
  'INVITATION_TARGET_UNAVAILABLE',
  'profile email changes after claim block Auth identity linking'
);

update public.user_profiles
set email = 'invitation-admin@example.test'
where id = '42000000-0000-0000-0000-000000000002';

select lives_ok(
  format(
    'select * from public.finalize_initial_admin_invitation_attempt(%L, %L, %L, %L, %L, null)',
    '45000000-0000-0000-0000-000000000001',
    (select attempt_id from invitation_claim),
    'pending',
    'invite',
    '41000000-0000-0000-0000-000000000001'
  ),
  'the current attempt can be finalized'
);
select is(
  (
    select auth_user_id::text
    from public.user_profiles
    where id = '42000000-0000-0000-0000-000000000002'
  ),
  '41000000-0000-0000-0000-000000000001',
  'finalization links the returned Auth user to the existing profile'
);
select is(
  (
    select metadata -> 'invitationDelivery' ->> 'lastOutcome'
    from public.memberships
    where id = '45000000-0000-0000-0000-000000000001'
  ),
  'pending',
  'confirmed provider acceptance is persisted'
);

update public.memberships
set invitation_status = 'failed'
where id = '45000000-0000-0000-0000-000000000001';

create temporary table failed_claim as
select *
from public.claim_initial_admin_invitation_attempt(
  '44000000-0000-0000-0000-000000000001',
  '43000000-0000-0000-0000-000000000001',
  '45000000-0000-0000-0000-000000000001',
  '42000000-0000-0000-0000-000000000001'
);

select is(
  (select count(*)::integer from failed_claim),
  1,
  'an existing active Auth-linked profile can use the recovery path'
);
select lives_ok(
  format(
    'select * from public.finalize_initial_admin_invitation_attempt(%L, %L, %L, %L, null, %L)',
    '45000000-0000-0000-0000-000000000001',
    (select attempt_id from failed_claim),
    'failed',
    'recovery',
    'provider_rejected'
  ),
  'confirmed provider failure can be finalized'
);
select is(
  (
    select invitation_status
    from public.memberships
    where id = '45000000-0000-0000-0000-000000000001'
  ),
  'failed',
  'confirmed provider failure is persisted'
);
select is(
  (
    select metadata -> 'invitationDelivery' ->> 'lastOutcome'
    from public.memberships
    where id = '45000000-0000-0000-0000-000000000001'
  ),
  'failed',
  'confirmed provider failure metadata is persisted'
);

create temporary table unknown_claim as
select *
from public.claim_initial_admin_invitation_attempt(
  '44000000-0000-0000-0000-000000000001',
  '43000000-0000-0000-0000-000000000001',
  '45000000-0000-0000-0000-000000000001',
  '42000000-0000-0000-0000-000000000001'
);

select is(
  (select count(*)::integer from unknown_claim),
  1,
  'a failed delivery can be claimed for another retry'
);
select lives_ok(
  format(
    'select * from public.finalize_initial_admin_invitation_attempt(%L, %L, %L, %L, null, %L)',
    '45000000-0000-0000-0000-000000000001',
    (select attempt_id from unknown_claim),
    'unknown',
    'recovery',
    'provider_outcome_unknown'
  ),
  'unknown provider outcome can be finalized safely'
);
select ok(
  (
    select invitation_status = 'pending'
      and metadata -> 'invitationDelivery' ->> 'lastOutcome' = 'unknown'
    from public.memberships
    where id = '45000000-0000-0000-0000-000000000001'
  ),
  'unknown provider outcome remains pending'
);

select * from finish();

rollback;
