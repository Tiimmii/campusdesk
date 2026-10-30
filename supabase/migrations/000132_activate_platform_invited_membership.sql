-- Live feedback: an Platform team member accepted their invite, set a
-- password, and landed on the Platform dashboard to find "Platform access is
-- not ready... this workspace is not available for your profile" - their
-- membership never actually activated.
--
-- Root cause: /update-password's "invited" branch calls
-- activate_initial_admin_membership() unconditionally for ANY invited
-- profile, regardless of what kind of membership they're activating. That
-- function hard-requires the membership's tenant to have
-- tenant_type = 'school' - an Platform team invite's membership belongs to
-- the singleton platform tenant (tenant_type = 'platform'), so the tenant
-- lookup always comes back empty and the function raises
-- ACTIVATION_TENANT_NOT_FOUND. The password mutation immediately before
-- this RPC call already succeeded and can't be undone, so the user is left
-- fully authenticated with a password, but a membership permanently stuck
-- at status = 'invited' / invitation_status = 'pending' - exactly the
-- "authenticated but access unavailable" screen reported.
--
-- Fix: widen the tenant_type check to accept the platform tenant too. No
-- other branch of this function is Platform-specific - the membership lookup
-- already has no role-template restriction (a prior migration removed
-- that), so this is the only change needed to make Platform invite
-- acceptance work the same way school staff invite acceptance already
-- does.
create or replace function public.activate_initial_admin_membership()
returns table(outcome text, tenant_id uuid, tenant_slug text, membership_id uuid, profile_id uuid)
language plpgsql
security definer
set search_path to 'public'
as $function$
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
  where m.user_profile_id = v_profile.id
    and m.deleted_at is null
    and m.status = 'invited';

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
$function$;
