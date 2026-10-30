-- Live feedback: an existing Platform Super Admin (admin-one@platform) was invited
-- as school staff at a second tenant. Accepting the invite sent a password
-- reset (correct - reconcileExistingAuthUser already handles "this email
-- already has an auth account"), but after setting the new password they
-- just landed back on their existing Platform dashboard - the new school
-- membership never activated. It's permanently stuck at
-- status = 'invited' / invitation_status = 'pending', invisible to both
-- the sign-in landing picker and the "Switch workspace" menu (both only
-- ever query memberships where status = 'active').
--
-- Root cause, in two parts:
--
-- 1. /update-password's isInvitedActor() (src/app/(auth)/update-password/
--    page.tsx) decides which form to render by checking
--    user_profiles.status = 'invited' - a GLOBAL, profile-level flag. For
--    someone who already has an active membership elsewhere, their profile
--    status is already 'active', so this check is false and the page
--    silently renders ORDINARY password recovery instead of invitation
--    completion - the activation RPC below is never even called. Fixed in
--    the same commit as this migration (page-level query change, not SQL).
--
-- 2. Even if it WERE called, this RPC itself bailed out immediately
--    whenever v_profile.status <> 'invited', treating "already active" as
--    "nothing to activate" - without ever checking whether a pending
--    invited MEMBERSHIP exists. This assumed "invited" is a whole-profile
--    state, which was already false the moment this app supported one
--    shared login holding active memberships at one tenant and pending
--    invitations at another (exactly what the multi-tenant membership
--    switcher work this same week was built to support).
--
-- Fix: resolve the profile unconditionally, then base every decision on
-- whether a pending invited MEMBERSHIP exists (count = 0/1/>1), not on the
-- profile's own status. Setting user_profiles.status = 'active' at the end
-- is now unconditional and correctly idempotent for an already-active
-- profile. The audit event's previous_values now records the profile's
-- actual prior status instead of hardcoding 'invited', since that's no
-- longer always true. Every other guard (ambiguous target, non-pending
-- invitation, suspended/inactive tenant, atomic audit write) is untouched.
create or replace function public.activate_initial_admin_membership()
returns table(outcome text, tenant_id uuid, tenant_slug text, membership_id uuid, profile_id uuid)
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_auth_user_id uuid := auth.uid();
  v_profile public.user_profiles%rowtype;
  v_profile_previous_status text;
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

  if not found then
    return query
    select
      'not_invited'::text,
      null::uuid,
      null::text,
      null::uuid,
      null::uuid;
    return;
  end if;

  v_profile_previous_status := v_profile.status;

  select count(*)::integer
  into v_matching_count
  from public.memberships m
  where m.user_profile_id = v_profile.id
    and m.deleted_at is null
    and m.status = 'invited';

  if v_matching_count = 0 then
    -- Safe no-op: either an ordinary password recovery with no pending
    -- invitation at all, or a double-submit after this profile's only
    -- pending membership was already activated.
    return query
    select
      'not_invited'::text,
      null::uuid,
      null::text,
      null::uuid,
      v_profile.id;
    return;
  end if;

  if v_matching_count <> 1 then
    raise exception 'ACTIVATION_TARGET_AMBIGUOUS';
  end if;

  select m.*
  into v_membership
  from public.memberships m
  where m.user_profile_id = v_profile.id
    and m.deleted_at is null
    and m.status = 'invited'
  for update of m;

  if v_membership.invitation_status <> 'pending' then
    raise exception 'ACTIVATION_INVITATION_NOT_PENDING';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = v_membership.tenant_id
    and t.tenant_type in ('school', 'platform')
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
      'profileStatus', v_profile_previous_status,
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
$function$;
