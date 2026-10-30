-- Live bug fix: activate_initial_admin_membership() (000022) excludes
-- 'parent_guardian' and 'student' when picking the invited membership to
-- activate, on the theory that those roles have a separate activation
-- path. They don't - students are invited via
-- deliverStudentInvitation/claim_student_invitation_attempt (000024), which
-- only manages invitation_status bookkeeping and never sets
-- user_profiles.status/memberships.status to 'active'. /update-password's
-- isInvitedActor() (role-blind - it only checks user_profiles.status) still
-- sends every invited student through this same RPC after they set a
-- password, so v_matching_count is 0, ACTIVATION_TARGET_AMBIGUOUS is
-- raised, decideActivationOutcome() treats it as "failed", and the student
-- is redirected to /sign-in?status=activation-incomplete - password set,
-- but user_profiles/memberships permanently stuck at 'invited'. Confirmed
-- live for user@example.test (demo-school): could
-- authenticate via Supabase Auth but resolveTenantContextBySlug's
-- .eq("status", "active") membership filter excluded her entirely, landing
-- on TenantAccessDenied instead of the new student dashboard.
--
-- parent_guardian stays excluded - that role genuinely has no account/invite
-- mechanism anywhere in this codebase yet (see project memory
-- project_parent_guardian_no_account_mechanism / story s13-5b), so an
-- invited parent_guardian membership should never exist to reach this path
-- in the first place.
create or replace function public.activate_initial_admin_membership()
returns table (
  outcome text,
  tenant_id uuid,
  tenant_slug text,
  membership_id uuid,
  profile_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_user_id uuid := auth.uid();
  v_profile public.user_profiles%rowtype;
  v_membership public.memberships%rowtype;
  v_tenant public.tenants%rowtype;
  v_matching_count integer;
  v_module_id uuid;
  v_activated_at timestamptz := now();
begin
  if v_auth_user_id is null then
    raise exception 'ACTIVATION_UNAUTHENTICATED';
  end if;

  select *
  into v_profile
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.deleted_at is null;

  if not found or v_profile.status <> 'invited' then
    return query
    select
      'not_invited'::text,
      null::uuid,
      null::text,
      null::uuid,
      v_profile.id;
    return;
  end if;

  select count(*)::integer
  into v_matching_count
  from public.memberships m
  join public.role_templates rt on rt.id = m.role_template_id
  where m.user_profile_id = v_profile.id
    and m.deleted_at is null
    and m.status = 'invited'
    and rt.slug <> 'parent_guardian';

  if v_matching_count <> 1 then
    raise exception 'ACTIVATION_TARGET_AMBIGUOUS';
  end if;

  select m.*
  into v_membership
  from public.memberships m
  join public.role_templates rt on rt.id = m.role_template_id
  where m.user_profile_id = v_profile.id
    and m.deleted_at is null
    and m.status = 'invited'
    and rt.slug <> 'parent_guardian'
  for update of m;

  if v_membership.invitation_status <> 'pending' then
    raise exception 'ACTIVATION_INVITATION_NOT_PENDING';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = v_membership.tenant_id
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_tenant.id is null then
    raise exception 'ACTIVATION_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'ACTIVATION_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ACTIVATION_TENANT_NOT_ACTIVE';
  end if;

  select mo.id
  into v_module_id
  from public.modules mo
  where mo.slug = 'platform'
    and mo.is_active = true;

  if v_module_id is null then
    raise exception 'ACTIVATION_AUDIT_MODULE_NOT_FOUND';
  end if;

  update public.user_profiles
  set status = 'active'
  where id = v_profile.id;

  update public.memberships
  set status = 'active',
      invitation_status = 'accepted',
      activated_at = v_activated_at
  where id = v_membership.id;

  insert into public.audit_events (
    tenant_id,
    actor_profile_id,
    actor_auth_user_id,
    membership_id,
    module_id,
    action,
    entity_type,
    entity_id,
    outcome,
    source,
    previous_values,
    new_values,
    data
  )
  values (
    v_tenant.id,
    v_profile.id,
    v_auth_user_id,
    v_membership.id,
    v_module_id,
    'membership.invitation.accepted',
    'membership',
    v_membership.id,
    'success',
    'server_action',
    jsonb_build_object(
      'membershipStatus', 'invited',
      'profileStatus', 'invited',
      'invitationStatus', 'pending'
    ),
    jsonb_build_object(
      'membershipStatus', 'active',
      'profileStatus', 'active',
      'invitationStatus', 'accepted'
    ),
    jsonb_build_object(
      'description', 'Invited member activated their account through the invitation-completion RPC.',
      'auditContract', 'Profile/membership activation and audit insert run inside one database function transaction.'
    )
  );

  return query
  select
    'activated'::text,
    v_tenant.id,
    v_tenant.slug,
    v_membership.id,
    v_profile.id;
end;
$$;

comment on function public.activate_initial_admin_membership()
is 'Activates the invited (any role except parent_guardian) profile/membership linked to the currently authenticated Auth user (auth.uid()). Returns outcome=''not_invited'' as a no-op for any non-invited caller (ordinary password recovery), so this RPC is safe to call unconditionally after any password update.';

-- Backfill: activate the specific student membership that was already
-- confirmed stuck (auth.uid() unknown here, so mirror the RPC's own
-- effects directly for this one known row rather than requiring her to
-- go through /update-password a second time with a password she already
-- set successfully).
update public.user_profiles
set status = 'active'
where id = '6a9a2d54-6a0c-4955-8d6c-5790555d6b03'
  and status = 'invited';

update public.memberships
set status = 'active',
    invitation_status = 'accepted',
    activated_at = now()
where id = '3379316e-21ea-4f36-afd7-91f99a474701'
  and status = 'invited';
