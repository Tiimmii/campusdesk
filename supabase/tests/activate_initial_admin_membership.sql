begin;

select plan(41);

select has_function(
  'public',
  'activate_initial_admin_membership',
  array[]::text[],
  'invitation activation function exists'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.activate_initial_admin_membership()',
    'EXECUTE'
  ),
  'authenticated can activate their own invitation'
);
select ok(
  not has_function_privilege(
    'public',
    'public.activate_initial_admin_membership()',
    'EXECUTE'
  ),
  'public cannot activate invitations'
);
select ok(
  not has_function_privilege(
    'anon',
    'public.activate_initial_admin_membership()',
    'EXECUTE'
  ),
  'anon cannot activate invitations'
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
) values
  (
    '61000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'activation-invited@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '61000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'activation-already-active@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '61000000-0000-0000-0000-000000000003',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'activation-ambiguous@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '61000000-0000-0000-0000-000000000004',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'activation-suspended@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '61000000-0000-0000-0000-000000000005',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'activation-not-pending@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '61000000-0000-0000-0000-000000000006',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'activation-setup-tenant@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '61000000-0000-0000-0000-000000000007',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'activation-archived-tenant@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    -- s7-1 (Epic 4, Story 4.6): proves the broadened role match actually
    -- activates a non-school_administrator invited membership.
    '61000000-0000-0000-0000-000000000008',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'activation-teacher@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    -- s7-1: parent_guardian is excluded even though it can never reach this
    -- RPC via the real invite flow (no account mechanism exists at all for
    -- that role) - the exclusion list itself must be correct and explicit,
    -- not just incidentally unreached.
    '61000000-0000-0000-0000-000000000009',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'activation-parent-guardian@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    -- Live bug fix (000111, 2026-08-15): a student-role invited membership
    -- must activate exactly like teacher/school_administrator - students DO
    -- reach this RPC via the real invite flow (deliverStudentInvitation),
    -- and had no other activation mechanism, leaving every invited student
    -- permanently stuck at status='invited' despite a working Auth login.
    '61000000-0000-0000-0000-000000000010',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'activation-student@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    -- Live bug fix (000132): an Platform team member's invited membership must
    -- activate exactly like a school-tenant membership - the RPC used to
    -- hard-require tenant_type = 'school', so any platform-tenant
    -- membership always hit ACTIVATION_TENANT_NOT_FOUND, leaving the
    -- invited Platform team member authenticated (password set) but
    -- permanently stuck at status = 'invited'.
    '61000000-0000-0000-0000-000000000011',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'activation-platform@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    -- Live bug fix (000133): an already-active profile (e.g. an Platform
    -- Super Admin) invited as school staff at a SECOND tenant - the real
    -- incident was admin-one@example.test, active at 'platform', invited (stuck) at
    -- 'demo-school'. Proves activation no longer bails out just because
    -- the profile itself is already active.
    '61000000-0000-0000-0000-000000000012',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'activation-already-active-with-pending@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    -- Live bug fix (000135, user@example.test incident): TWO
    -- simultaneous pending invited memberships used to always hit
    -- ACTIVATION_TARGET_AMBIGUOUS, even when the invite actually clicked
    -- is unambiguously tagged via invitationMembershipId. This auth user's
    -- metadata tags membership ...013 specifically.
    '61000000-0000-0000-0000-000000000013',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'activation-two-invites-tagged@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"invitationMembershipId":"64000000-0000-0000-0000-000000000013"}'::jsonb
  ),
  (
    -- Companion case: the tag exists but points at a membership belonging
    -- to a DIFFERENT profile entirely (foreign/stale tag - simulates the
    -- gap the metadata-refresh application fix closes). Must fall back to
    -- the legacy count-based resolution, which correctly still raises
    -- ACTIVATION_TARGET_AMBIGUOUS here since two invited memberships exist
    -- and neither is validly tagged.
    '61000000-0000-0000-0000-000000000014',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'activation-two-invites-stale-tag@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"invitationMembershipId":"64000000-0000-0000-0000-000000000001"}'::jsonb
  );

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('62000000-0000-0000-0000-000000000001', 'activation-school', 'Activation School', 'school', 'active'),
  ('62000000-0000-0000-0000-000000000002', 'activation-other-school', 'Activation Other School', 'school', 'active'),
  ('62000000-0000-0000-0000-000000000003', 'activation-suspended-school', 'Activation Suspended School', 'school', 'suspended'),
  ('62000000-0000-0000-0000-000000000004', 'activation-setup-school', 'Activation Setup School', 'school', 'setup'),
  ('62000000-0000-0000-0000-000000000005', 'activation-archived-school', 'Activation Archived School', 'school', 'archived'),
  ('62000000-0000-0000-0000-000000000006', 'activation-platform', 'Activation Platform', 'platform', 'active');

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('63000000-0000-0000-0000-000000000001', '61000000-0000-0000-0000-000000000001', 'activation-invited@example.test', 'Activation Invited', 'invited'),
  ('63000000-0000-0000-0000-000000000002', '61000000-0000-0000-0000-000000000002', 'activation-already-active@example.test', 'Activation Already Active', 'active'),
  ('63000000-0000-0000-0000-000000000003', '61000000-0000-0000-0000-000000000003', 'activation-ambiguous@example.test', 'Activation Ambiguous', 'invited'),
  ('63000000-0000-0000-0000-000000000004', '61000000-0000-0000-0000-000000000004', 'activation-suspended@example.test', 'Activation Suspended', 'invited'),
  ('63000000-0000-0000-0000-000000000005', '61000000-0000-0000-0000-000000000005', 'activation-not-pending@example.test', 'Activation Not Pending', 'invited'),
  ('63000000-0000-0000-0000-000000000006', '61000000-0000-0000-0000-000000000006', 'activation-setup-tenant@example.test', 'Activation Setup Tenant', 'invited'),
  ('63000000-0000-0000-0000-000000000007', '61000000-0000-0000-0000-000000000007', 'activation-archived-tenant@example.test', 'Activation Archived Tenant', 'invited'),
  ('63000000-0000-0000-0000-000000000008', '61000000-0000-0000-0000-000000000008', 'activation-teacher@example.test', 'Activation Teacher', 'invited'),
  ('63000000-0000-0000-0000-000000000009', '61000000-0000-0000-0000-000000000009', 'activation-parent-guardian@example.test', 'Activation Parent Guardian', 'invited'),
  ('63000000-0000-0000-0000-000000000010', '61000000-0000-0000-0000-000000000010', 'activation-student@example.test', 'Activation Student', 'invited'),
  ('63000000-0000-0000-0000-000000000011', '61000000-0000-0000-0000-000000000011', 'activation-platform@example.test', 'Activation Platform', 'invited'),
  -- Live bug fix (000133): profile status is 'active', not 'invited' - this
  -- profile already has an active membership elsewhere (mirrors the real
  -- admin-one@example.test incident); its pending membership below is what should
  -- still activate.
  ('63000000-0000-0000-0000-000000000012', '61000000-0000-0000-0000-000000000012', 'activation-already-active-with-pending@example.test', 'Activation Already Active With Pending', 'active'),
  ('63000000-0000-0000-0000-000000000013', '61000000-0000-0000-0000-000000000013', 'activation-two-invites-tagged@example.test', 'Activation Two Invites Tagged', 'invited'),
  ('63000000-0000-0000-0000-000000000014', '61000000-0000-0000-0000-000000000014', 'activation-two-invites-stale-tag@example.test', 'Activation Two Invites Stale Tag', 'invited');

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000001', '62000000-0000-0000-0000-000000000001', '63000000-0000-0000-0000-000000000001', rt.id, 'invited', 'activation-invited@example.test', 'pending'
from public.role_templates rt where rt.slug = 'school_administrator';

-- Ambiguous target: the same invited profile has TWO invited school_administrator memberships.
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000002', '62000000-0000-0000-0000-000000000001', '63000000-0000-0000-0000-000000000003', rt.id, 'invited', 'activation-ambiguous@example.test', 'pending'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000003', '62000000-0000-0000-0000-000000000002', '63000000-0000-0000-0000-000000000003', rt.id, 'invited', 'activation-ambiguous@example.test', 'pending'
from public.role_templates rt where rt.slug = 'school_administrator';

-- Suspended tenant target.
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000004', '62000000-0000-0000-0000-000000000003', '63000000-0000-0000-0000-000000000004', rt.id, 'invited', 'activation-suspended@example.test', 'pending'
from public.role_templates rt where rt.slug = 'school_administrator';

-- Profile still 'invited' but its membership invitation is already accepted/expired elsewhere
-- (e.g. a stale second tab after activation, or an operator-corrected record) - not a fresh
-- 'pending' delivery, so activation must refuse it explicitly.
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000005', '62000000-0000-0000-0000-000000000001', '63000000-0000-0000-0000-000000000005', rt.id, 'invited', 'activation-not-pending@example.test', 'expired'
from public.role_templates rt where rt.slug = 'school_administrator';

-- Setup-status tenant target: the most common real-world case for this
-- story - a freshly-provisioned tenant's very first administrator.
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000006', '62000000-0000-0000-0000-000000000004', '63000000-0000-0000-0000-000000000006', rt.id, 'invited', 'activation-setup-tenant@example.test', 'pending'
from public.role_templates rt where rt.slug = 'school_administrator';

-- Archived tenant target: the one status value not already excluded by the
-- suspended check, so it is what actually reaches ACTIVATION_TENANT_NOT_ACTIVE.
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000007', '62000000-0000-0000-0000-000000000005', '63000000-0000-0000-0000-000000000007', rt.id, 'invited', 'activation-archived-tenant@example.test', 'pending'
from public.role_templates rt where rt.slug = 'school_administrator';

-- s7-1: a non-school_administrator staff role (teacher) invited membership -
-- proves the broadened rt.slug not in ('parent_guardian', 'student') match
-- actually activates, closing the silent-activation-failure gap described in
-- that story's Context section.
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000008', '62000000-0000-0000-0000-000000000001', '63000000-0000-0000-0000-000000000008', rt.id, 'invited', 'activation-teacher@example.test', 'pending'
from public.role_templates rt where rt.slug = 'teacher';

-- s7-1: a parent_guardian invited membership never reaches this RPC via the
-- real invite flow, but the exclusion list itself must still be correct -
-- zero matching memberships takes the same ACTIVATION_TARGET_AMBIGUOUS path
-- as any other zero-match count (pre-existing behavior, not new).
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000009', '62000000-0000-0000-0000-000000000001', '63000000-0000-0000-0000-000000000009', rt.id, 'invited', 'activation-parent-guardian@example.test', 'pending'
from public.role_templates rt where rt.slug = 'parent_guardian';

-- Live bug fix (000111): a student-role invited membership - proves the
-- corrected rt.slug <> 'parent_guardian' match actually activates a student,
-- closing the "invited student can sign in but never activates" gap.
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000010', '62000000-0000-0000-0000-000000000001', '63000000-0000-0000-0000-000000000010', rt.id, 'invited', 'activation-student@example.test', 'pending'
from public.role_templates rt where rt.slug = 'student';

-- Live bug fix (000132): an Platform team member's membership belongs to the
-- platform tenant, not a school tenant - proves the widened
-- tenant_type in ('school', 'platform') match actually activates it.
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000011', '62000000-0000-0000-0000-000000000006', '63000000-0000-0000-0000-000000000011', rt.id, 'invited', 'activation-platform@example.test', 'pending'
from public.role_templates rt where rt.slug = 'platform_super_admin';

-- Live bug fix (000133): a pending invited membership at a SECOND tenant
-- for a profile that is already active elsewhere.
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000012', '62000000-0000-0000-0000-000000000001', '63000000-0000-0000-0000-000000000012', rt.id, 'invited', 'activation-already-active-with-pending@example.test', 'pending'
from public.role_templates rt where rt.slug = 'school_administrator';

-- Live bug fix (000135): profile 013 has TWO simultaneous invited
-- memberships. Auth user 013's metadata tags ...013 specifically (the one
-- actually clicked) - activation must pick that one, not raise
-- ACTIVATION_TARGET_AMBIGUOUS just because a second, untagged invite also
-- exists.
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000013', '62000000-0000-0000-0000-000000000001', '63000000-0000-0000-0000-000000000013', rt.id, 'invited', 'activation-two-invites-tagged@example.test', 'pending'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000014', '62000000-0000-0000-0000-000000000002', '63000000-0000-0000-0000-000000000013', rt.id, 'invited', 'activation-two-invites-tagged@example.test', 'pending'
from public.role_templates rt where rt.slug = 'school_administrator';

-- Live bug fix (000135), companion case: profile 014 also has TWO
-- invited memberships, but its auth user's tag points at membership
-- ...001, which belongs to a DIFFERENT profile entirely (foreign tag).
-- Must fall back to the legacy count-based path, which correctly still
-- raises ACTIVATION_TARGET_AMBIGUOUS - the fallback safety net must keep
-- working, not silently trust an invalid tag.
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000015', '62000000-0000-0000-0000-000000000001', '63000000-0000-0000-0000-000000000014', rt.id, 'invited', 'activation-two-invites-stale-tag@example.test', 'pending'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '64000000-0000-0000-0000-000000000016', '62000000-0000-0000-0000-000000000002', '63000000-0000-0000-0000-000000000014', rt.id, 'invited', 'activation-two-invites-stale-tag@example.test', 'pending'
from public.role_templates rt where rt.slug = 'school_administrator';

-- Unauthenticated: no JWT context set at all - auth.uid() is null.
select throws_ok(
  $$ select * from public.activate_initial_admin_membership() $$,
  'P0001',
  'ACTIVATION_UNAUTHENTICATED',
  'an unauthenticated caller is rejected'
);

set local role authenticated;

-- Ordinary recovery / already-active pass-through: the single most important
-- assertion in this file, since it is the proof backing AC1/AC6 (this RPC
-- must be safe to call unconditionally without affecting ordinary recovery).
set local "request.jwt.claim.sub" = '61000000-0000-0000-0000-000000000002';

select results_eq(
  $$ select outcome, tenant_id, tenant_slug, membership_id from public.activate_initial_admin_membership() $$,
  $$ values ('not_invited'::text, null::uuid, null::text, null::uuid) $$,
  'an already-active profile gets a not_invited no-op, not an error'
);

select is(
  (select status from public.user_profiles where id = '63000000-0000-0000-0000-000000000002'),
  'active',
  'the already-active profile status is untouched'
);

select is(
  (select count(*)::integer from public.audit_events where action = 'membership.invitation.accepted'),
  0,
  'the not_invited pass-through writes no audit row'
);

-- Ambiguous target: two invited school_administrator memberships for the same profile.
set local "request.jwt.claim.sub" = '61000000-0000-0000-0000-000000000003';

select throws_ok(
  $$ select * from public.activate_initial_admin_membership() $$,
  'P0001',
  'ACTIVATION_TARGET_AMBIGUOUS',
  'a profile with two invited school_administrator memberships is rejected'
);

-- Non-pending invitation: profile is invited, but its membership was already
-- finalized (expired) outside the normal single-activation flow.
set local "request.jwt.claim.sub" = '61000000-0000-0000-0000-000000000005';

select throws_ok(
  $$ select * from public.activate_initial_admin_membership() $$,
  'P0001',
  'ACTIVATION_INVITATION_NOT_PENDING',
  'a non-pending invitation status is rejected'
);

-- Suspended tenant.
set local "request.jwt.claim.sub" = '61000000-0000-0000-0000-000000000004';

select throws_ok(
  $$ select * from public.activate_initial_admin_membership() $$,
  'P0001',
  'ACTIVATION_TENANT_SUSPENDED',
  'a suspended tenant blocks activation'
);

-- Archived tenant: reachable via ACTIVATION_TENANT_NOT_ACTIVE, not dead code.
set local "request.jwt.claim.sub" = '61000000-0000-0000-0000-000000000007';

select throws_ok(
  $$ select * from public.activate_initial_admin_membership() $$,
  'P0001',
  'ACTIVATION_TENANT_NOT_ACTIVE',
  'an archived tenant blocks activation'
);

-- Setup-status tenant: the most common real-world case (a freshly-provisioned
-- tenant's very first administrator) succeeds, not just 'active' tenants.
set local "request.jwt.claim.sub" = '61000000-0000-0000-0000-000000000006';

select results_eq(
  $$ select outcome, tenant_slug from public.activate_initial_admin_membership() $$,
  $$ values ('activated'::text, 'activation-setup-school'::text) $$,
  'a tenant in setup status can activate its first administrator'
);

-- Valid activation.
set local "request.jwt.claim.sub" = '61000000-0000-0000-0000-000000000001';

select results_eq(
  $$
    select outcome, tenant_id, tenant_slug, membership_id, profile_id
    from public.activate_initial_admin_membership()
  $$,
  $$
    values (
      'activated'::text,
      '62000000-0000-0000-0000-000000000001'::uuid,
      'activation-school'::text,
      '64000000-0000-0000-0000-000000000001'::uuid,
      '63000000-0000-0000-0000-000000000001'::uuid
    )
  $$,
  'a valid invited administrator is activated and returns full context'
);

select is(
  (select status from public.user_profiles where id = '63000000-0000-0000-0000-000000000001'),
  'active',
  'activation sets the profile to active'
);

select is(
  (
    select row(status, invitation_status, activated_at is not null)::text
    from public.memberships
    where id = '64000000-0000-0000-0000-000000000001'
  ),
  row('active'::text, 'accepted'::text, true)::text,
  'activation sets membership status, invitation status, and activated_at atomically'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where action = 'membership.invitation.accepted'
      and entity_type = 'membership'
      and entity_id = '64000000-0000-0000-0000-000000000001'
      and tenant_id = '62000000-0000-0000-0000-000000000001'
      and outcome = 'success'
  ),
  1,
  'activation writes exactly one atomic audit event with full context'
);

-- Double-submit: calling again for the now-active profile must be a safe
-- not_invited no-op, not a re-activation and not an error.
select results_eq(
  $$ select outcome from public.activate_initial_admin_membership() $$,
  $$ values ('not_invited'::text) $$,
  'a second activation attempt for the same now-active profile is a safe no-op'
);

select is(
  (select count(*)::integer from public.audit_events where action = 'membership.invitation.accepted'),
  1,
  'the double-submit does not write a second audit event'
);

-- s7-1: a teacher-role invited membership activates exactly like a
-- school_administrator one did above - same outcome shape, same audit action.
set local "request.jwt.claim.sub" = '61000000-0000-0000-0000-000000000008';

select results_eq(
  $$
    select outcome, tenant_id, tenant_slug, membership_id, profile_id
    from public.activate_initial_admin_membership()
  $$,
  $$
    values (
      'activated'::text,
      '62000000-0000-0000-0000-000000000001'::uuid,
      'activation-school'::text,
      '64000000-0000-0000-0000-000000000008'::uuid,
      '63000000-0000-0000-0000-000000000008'::uuid
    )
  $$,
  'a teacher-role invited membership activates (s7-1 broadened role match)'
);

select is(
  (select status from public.user_profiles where id = '63000000-0000-0000-0000-000000000008'),
  'active',
  'activation sets the teacher profile to active'
);

select is(
  (
    select row(status, invitation_status, activated_at is not null)::text
    from public.memberships
    where id = '64000000-0000-0000-0000-000000000008'
  ),
  row('active'::text, 'accepted'::text, true)::text,
  'activation sets the teacher membership status/invitation_status/activated_at atomically'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where action = 'membership.invitation.accepted'
      and entity_type = 'membership'
      and entity_id = '64000000-0000-0000-0000-000000000008'
      and tenant_id = '62000000-0000-0000-0000-000000000001'
      and outcome = 'success'
  ),
  1,
  'the teacher activation writes exactly one atomic audit event with full context'
);

-- Live bug fix (000111): a student-role invited membership activates
-- exactly like a teacher one did above - same outcome shape, same audit
-- action. Confirms the real incident (user@example.test,
-- demo-school, 2026-08-15) can no longer recur.
set local "request.jwt.claim.sub" = '61000000-0000-0000-0000-000000000010';

select results_eq(
  $$
    select outcome, tenant_id, tenant_slug, membership_id, profile_id
    from public.activate_initial_admin_membership()
  $$,
  $$
    values (
      'activated'::text,
      '62000000-0000-0000-0000-000000000001'::uuid,
      'activation-school'::text,
      '64000000-0000-0000-0000-000000000010'::uuid,
      '63000000-0000-0000-0000-000000000010'::uuid
    )
  $$,
  'a student-role invited membership activates (live bug fix 000111)'
);

select is(
  (select status from public.user_profiles where id = '63000000-0000-0000-0000-000000000010'),
  'active',
  'activation sets the student profile to active'
);

select is(
  (
    select row(status, invitation_status, activated_at is not null)::text
    from public.memberships
    where id = '64000000-0000-0000-0000-000000000010'
  ),
  row('active'::text, 'accepted'::text, true)::text,
  'activation sets the student membership status/invitation_status/activated_at atomically'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where action = 'membership.invitation.accepted'
      and entity_type = 'membership'
      and entity_id = '64000000-0000-0000-0000-000000000010'
      and tenant_id = '62000000-0000-0000-0000-000000000001'
      and outcome = 'success'
  ),
  1,
  'the student activation writes exactly one atomic audit event with full context'
);

-- Live bug fix (000132): an Platform team member's platform-tenant membership
-- activates exactly like a school-tenant one did above - same outcome
-- shape, same audit action. Confirms the real incident (an invited Platform
-- team member landing on "Platform access is not ready" after setting
-- their password) can no longer recur.
set local "request.jwt.claim.sub" = '61000000-0000-0000-0000-000000000011';

select results_eq(
  $$
    select outcome, tenant_id, tenant_slug, membership_id, profile_id
    from public.activate_initial_admin_membership()
  $$,
  $$
    values (
      'activated'::text,
      '62000000-0000-0000-0000-000000000006'::uuid,
      'activation-platform'::text,
      '64000000-0000-0000-0000-000000000011'::uuid,
      '63000000-0000-0000-0000-000000000011'::uuid
    )
  $$,
  'an Platform team member''s platform-tenant membership activates (live bug fix 000132)'
);

select is(
  (select status from public.user_profiles where id = '63000000-0000-0000-0000-000000000011'),
  'active',
  'activation sets the Platform profile to active'
);

select is(
  (
    select row(status, invitation_status, activated_at is not null)::text
    from public.memberships
    where id = '64000000-0000-0000-0000-000000000011'
  ),
  row('active'::text, 'accepted'::text, true)::text,
  'activation sets the Platform membership status/invitation_status/activated_at atomically'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where action = 'membership.invitation.accepted'
      and entity_type = 'membership'
      and entity_id = '64000000-0000-0000-0000-000000000011'
      and tenant_id = '62000000-0000-0000-0000-000000000006'
      and outcome = 'success'
  ),
  1,
  'the Platform activation writes exactly one atomic audit event with full context'
);

-- Live bug fix (000133): an already-active profile with a pending invited
-- membership at a second tenant activates that membership - the profile's
-- own status being 'active' (not 'invited') must no longer short-circuit
-- to a not_invited no-op. Confirms the real incident (admin-one@example.test,
-- active at 'platform', invited at 'demo-school') can no longer recur.
set local "request.jwt.claim.sub" = '61000000-0000-0000-0000-000000000012';

select results_eq(
  $$
    select outcome, tenant_id, tenant_slug, membership_id, profile_id
    from public.activate_initial_admin_membership()
  $$,
  $$
    values (
      'activated'::text,
      '62000000-0000-0000-0000-000000000001'::uuid,
      'activation-school'::text,
      '64000000-0000-0000-0000-000000000012'::uuid,
      '63000000-0000-0000-0000-000000000012'::uuid
    )
  $$,
  'an already-active profile with a pending invited membership at another tenant still activates it (live bug fix 000133)'
);

select is(
  (select status from public.user_profiles where id = '63000000-0000-0000-0000-000000000012'),
  'active',
  'the already-active profile stays active (idempotent, not clobbered)'
);

select is(
  (
    select row(status, invitation_status, activated_at is not null)::text
    from public.memberships
    where id = '64000000-0000-0000-0000-000000000012'
  ),
  row('active'::text, 'accepted'::text, true)::text,
  'activation sets the second-tenant membership status/invitation_status/activated_at atomically'
);

select is(
  (
    select (data -> 'previous_values' ->> 'profileStatus')
    from public.audit_events
    where action = 'membership.invitation.accepted'
      and entity_type = 'membership'
      and entity_id = '64000000-0000-0000-0000-000000000012'
  ),
  'active',
  'the audit event records the profile''s ACTUAL prior status (active), not a hardcoded ''invited'' that would be false here'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where action = 'membership.invitation.accepted'
      and entity_type = 'membership'
      and entity_id = '64000000-0000-0000-0000-000000000012'
      and tenant_id = '62000000-0000-0000-0000-000000000001'
      and outcome = 'success'
  ),
  1,
  'the second-tenant activation writes exactly one atomic audit event with full context'
);

-- s7-1: parent_guardian is still excluded - zero matches takes the same
-- ACTIVATION_TARGET_AMBIGUOUS path as any other non-1 match count.
set local "request.jwt.claim.sub" = '61000000-0000-0000-0000-000000000009';

select throws_ok(
  $$ select * from public.activate_initial_admin_membership() $$,
  'P0001',
  'ACTIVATION_TARGET_AMBIGUOUS',
  'a parent_guardian-only invited profile is still excluded from activation'
);

-- Live bug fix (000135): invitationMembershipId-tagged resolution.

set local "request.jwt.claim.sub" = '61000000-0000-0000-0000-000000000013';

select results_eq(
  $$ select outcome, membership_id from public.activate_initial_admin_membership() $$,
  $$ values ('activated'::text, '64000000-0000-0000-0000-000000000013'::uuid) $$,
  'two simultaneous invited memberships, one tagged via invitationMembershipId - activates the TAGGED one, not ACTIVATION_TARGET_AMBIGUOUS'
);

select is(
  (select status from public.memberships where id = '64000000-0000-0000-0000-000000000014'),
  'invited',
  'the second, untagged invited membership for the same profile is left untouched'
);

select is(
  (
    select data ->> 'targetResolvedVia'
    from public.audit_events
    where action = 'membership.invitation.accepted'
      and entity_type = 'membership'
      and entity_id = '64000000-0000-0000-0000-000000000013'
  ),
  'invitationMembershipId',
  'the audit event records that the target was resolved via the invitation tag, not the legacy count fallback'
);

set local "request.jwt.claim.sub" = '61000000-0000-0000-0000-000000000014';

select throws_ok(
  $$ select * from public.activate_initial_admin_membership() $$,
  'P0001',
  'ACTIVATION_TARGET_AMBIGUOUS',
  'a foreign/stale invitationMembershipId tag (points at another profile''s membership) falls back to the legacy count-based path, which correctly still rejects two untagged invited memberships as ambiguous'
);

reset role;

select * from finish();

rollback;
