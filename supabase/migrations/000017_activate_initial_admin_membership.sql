-- S6.1 (Epic 2.7): Complete initial administrator invitation.
--
-- S2.4's original invitation-acceptance design (three RPCs, a 24-hour link
-- proof exchanged for a 15-minute session proof, and a dead "audit-pending"
-- marker) was removed after
-- _bmad-output/implementation-artifacts/investigations/s2-4-complexity-investigation.md
-- concluded it was disproportionate. This migration delivers the simplified
-- replacement: one security definer RPC that activates the invited
-- administrator's profile and membership atomically with its audit row.
--
-- No token or link-proof is threaded into this function. By the time an
-- invited administrator has an authenticated Supabase session,
-- finalize_initial_admin_invitation_attempt (000004) has already linked
-- user_profiles.auth_user_id to that Auth user as a trusted, service-role-only
-- write performed at invitation-delivery time. The authenticated session
-- (auth.uid()) is therefore sufficient proof on its own.
--
-- This RPC is deliberately different from 000004's claim/finalize RPCs: it
-- runs as the invited user themselves (grant to authenticated), not as
-- service_role, because activation happens from the user's own browser
-- session after they set a password.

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

  -- Actor resolution only - no lock. Any non-invited caller (ordinary
  -- password recovery, or an already-active user) takes the early
  -- side-effect-free exit below; only the row(s) actually being mutated get
  -- locked further down.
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

  -- Exactly one invited school_administrator membership must match this
  -- profile. Mirrors the v_matching_membership_count <> 1 guard already used
  -- by claim_initial_admin_invitation_attempt / finalize_initial_admin_invitation_attempt
  -- (000004) - never silently activate an ambiguous target.
  select count(*)::integer
  into v_matching_count
  from public.memberships m
  join public.role_templates rt on rt.id = m.role_template_id
  where m.user_profile_id = v_profile.id
    and m.deleted_at is null
    and m.status = 'invited'
    and rt.slug = 'school_administrator';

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
    and rt.slug = 'school_administrator'
  for update of m;

  -- Covers already-accepted (double submit), expired, and failed states in
  -- one guard - only a 'pending' delivered invitation can be activated.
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
      'description', 'Invited school administrator activated their account through the invitation-completion RPC.',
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
is 'Activates the invited school administrator profile/membership linked to the currently authenticated Auth user (auth.uid()). Returns outcome=''not_invited'' as a no-op for any non-invited caller (ordinary password recovery), so this RPC is safe to call unconditionally after any password update.';

-- This RPC runs as the invited user's own authenticated session, not
-- service_role - the opposite grant shape from 000004's delivery RPCs.
revoke execute on function public.activate_initial_admin_membership() from public;
revoke execute on function public.activate_initial_admin_membership() from anon;
grant execute on function public.activate_initial_admin_membership() to authenticated;
