-- Live feedback: user@example.test had two simultaneous pending
-- invited memberships (an old unaccepted school invite from weeks earlier,
-- plus a fresh Platform invite) and hit ACTIVATION_TARGET_AMBIGUOUS - the same
-- "authenticated but access unavailable" trap, just from a different cause
-- than the 000134 RLS-visibility bug. This RPC has always picked its
-- activation target by counting "how many invited memberships does this
-- profile have" and requiring exactly one - but every invitation service
-- in this codebase (staff, student, guardian, initial-admin,
-- platform-invitation-service) already tags the invite email with
-- invitationMembershipId in the auth user's metadata specifically so the
-- activation flow can know which membership a given invite is for. This
-- RPC has simply never read that tag.
--
-- Fix: resolve the target membership via invitationMembershipId when the
-- authenticated auth user has that metadata key, before falling back to
-- the legacy "must be exactly one pending invited membership" count. The
-- fallback is kept (not removed) as defense-in-depth for any session that
-- somehow lacks the tag, rather than assuming 100% coverage forever.
--
-- Companion fix (application code, same commit as this migration): all
-- five invitation services now also refresh that metadata via
-- admin.updateUserById() whenever a second invite for an already-
-- unconfirmed auth user falls back to a recovery-email send (which has no
-- metadata parameter) - otherwise the tag stays frozen on whichever invite
-- arrived first, and this RPC would resolve to the WRONG membership even
-- with this fix in place. Both halves are required together.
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
  v_profile_previous_status text;
  v_membership public.memberships%rowtype;
  v_tenant public.tenants%rowtype;
  v_matching_count integer;
  v_module_id uuid;
  v_activated_at timestamptz := now();
  v_tagged_membership_id uuid;
  v_resolved_via_tag boolean := false;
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

  -- Resolve via the invite's own membership tag first, when present.
  select (u.raw_user_meta_data ->> 'invitationMembershipId')::uuid
  into v_tagged_membership_id
  from auth.users u
  where u.id = v_auth_user_id;

  if v_tagged_membership_id is not null then
    if exists (
      select 1
      from public.memberships m
      where m.id = v_tagged_membership_id
        and m.user_profile_id = v_profile.id
        and m.deleted_at is null
    ) then
      select m.*
      into v_membership
      from public.memberships m
      where m.id = v_tagged_membership_id
        and m.user_profile_id = v_profile.id
        and m.deleted_at is null
        and m.status = 'invited'
      for update of m;

      if not found then
        -- The tagged membership belongs to this profile but is not
        -- 'invited' anymore (already activated - most likely a
        -- double-submit race). Safe no-op, matching the existing
        -- not_invited contract, rather than falling through to consider
        -- some OTHER unrelated invited membership this session was never
        -- actually tagged for.
        return query
        select
          'not_invited'::text,
          null::uuid,
          null::text,
          null::uuid,
          v_profile.id;
        return;
      end if;

      v_resolved_via_tag := true;
    end if;
    -- else: tag doesn't match any membership on this profile (stale/
    -- foreign tag) - fall through to the legacy count-based resolution
    -- below instead of trusting it blindly.
  end if;

  if not v_resolved_via_tag then
    select count(*)::integer
    into v_matching_count
    from public.memberships m
    where m.user_profile_id = v_profile.id
      and m.deleted_at is null
      and m.status = 'invited';

    if v_matching_count = 0 then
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
  end if;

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
      'auditContract', 'Profile/membership activation and audit insert run inside one database function transaction.',
      'targetResolvedVia', case when v_resolved_via_tag then 'invitationMembershipId' else 'sole_invited_membership' end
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
is 'Activates the invited profile/membership for the currently authenticated Auth user (auth.uid()). Resolves the target membership via the invite email''s invitationMembershipId metadata tag when present (set by every invitation service in this codebase), falling back to "the sole invited membership for this profile" only when that tag is absent or does not match - this lets a profile hold more than one simultaneous pending invite without ACTIVATION_TARGET_AMBIGUOUS as long as the invite that was actually clicked is tagged correctly. Returns outcome=''not_invited'' as a no-op for any non-invited caller or an already-activated tagged membership (double-submit), so this RPC is safe to call unconditionally after any password update.';
