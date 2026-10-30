-- Epic 4, Story 4.6 (s7-1): Invite new staff members.
--
-- Generalizes 000004/000014's claim/finalize invitation-delivery safety
-- pattern (attempt IDs, time-windowed retry eligibility, idempotent
-- finalize) from "activate the one initial school administrator an already-
-- approved access request created" to "invite any staff-eligible role into
-- an already-active tenant, any time." The access-request-scoped functions
-- cannot be reused directly - their very first check locks a specific
-- access_requests row - so this migration adds a new, analogous pair
-- instead of touching 000004/000014.
--
-- claim_staff_invitation_attempt() also has to solve a problem the initial-
-- admin flow never faces: there is no pre-existing user_profiles row for a
-- brand-new staff email (the access-request provisioning flow, 000003,
-- already created the initial admin's profile ahead of time). This
-- function finds-or-creates the profile and finds-or-creates the
-- membership in the same transaction, then applies the same retry-
-- eligibility gate 000004 uses on whichever membership row it ends up with.
create or replace function public.claim_staff_invitation_attempt(
  p_tenant_id uuid,
  p_actor_profile_id uuid,
  p_email text,
  p_display_name text,
  p_role_template_id uuid,
  p_scope jsonb default '{}'::jsonb
)
returns table (
  membership_id uuid,
  profile_id uuid,
  invitation_email text,
  display_name text,
  auth_user_id uuid,
  previous_invitation_status text,
  attempt_id uuid,
  attempt_number integer,
  attempted_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant public.tenants%rowtype;
  v_role_template public.role_templates%rowtype;
  v_profile public.user_profiles%rowtype;
  v_membership public.memberships%rowtype;
  v_email text := lower(trim(p_email));
  v_display_name text := nullif(trim(p_display_name), '');
  v_scope jsonb := coalesce(p_scope, '{}'::jsonb);
  v_delivery_metadata jsonb;
  v_last_outcome text;
  v_last_attempt_at timestamptz;
  v_previous_status text;
  v_attempt_id uuid := gen_random_uuid();
  v_attempt_number integer;
  v_attempted_at timestamptz := now();
begin
  if v_email = '' or v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'STAFF_INVITATION_INVALID_EMAIL';
  end if;

  if v_display_name is null then
    raise exception 'STAFF_INVITATION_INVALID_DISPLAY_NAME';
  end if;

  select *
  into v_tenant
  from public.tenants
  where id = p_tenant_id
    and tenant_type = 'school'
    and deleted_at is null
  for update;

  if not found then
    raise exception 'STAFF_INVITATION_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'STAFF_INVITATION_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STAFF_INVITATION_TENANT_NOT_ACTIVE';
  end if;

  -- Defense in depth: the calling Server Action already checked
  -- membership.manage via requirePermission()/authorizeMembershipAssignment()
  -- before invoking this service-role-only RPC, but re-derive the same
  -- grant here directly from p_actor_profile_id (not auth.uid(), which is
  -- null under service_role) so a future caller that skips the TS-layer
  -- check still cannot create a membership.
  if not exists (
    select 1
    from public.memberships m
    join public.role_template_permissions rtp on rtp.role_template_id = m.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where m.tenant_id = p_tenant_id
      and m.user_profile_id = p_actor_profile_id
      and m.status = 'active'
      and m.deleted_at is null
      and p.code = 'membership.manage'
      and rtp.granted = true
  ) then
    raise exception 'STAFF_INVITATION_FORBIDDEN';
  end if;

  select *
  into v_role_template
  from public.role_templates
  where id = p_role_template_id;

  if v_role_template.id is null
    or v_role_template.template_scope is distinct from 'tenant'
    or v_role_template.is_assignable is distinct from true
    or v_role_template.slug in ('parent_guardian', 'student')
  then
    raise exception 'STAFF_INVITATION_INVALID_ROLE';
  end if;

  if not public.membership_scope_is_valid(p_tenant_id, v_scope) then
    raise exception 'STAFF_INVITATION_INVALID_SCOPE';
  end if;

  -- Neither user_profiles.email nor (memberships.tenant_id,
  -- memberships.user_profile_id) has a unique constraint, so the
  -- find-or-create pattern below is a genuine check-then-insert race:
  -- without serializing here, two concurrent claims for the same brand-new
  -- email could both pass the "not found" check before either INSERT
  -- commits, creating duplicate profile and/or membership rows. An advisory
  -- lock keyed to the normalized email serializes concurrent claims for
  -- that email without requiring a schema change to an existing,
  -- already-populated table.
  perform pg_advisory_xact_lock(hashtext('claim_staff_invitation:' || v_email));

  -- Find-or-create the profile. Unlike the initial-admin flow, there is no
  -- guarantee a profile already exists for this email.
  select *
  into v_profile
  from public.user_profiles
  where lower(email) = v_email
    and deleted_at is null
  for update;

  if not found then
    insert into public.user_profiles (email, display_name, status, metadata)
    values (v_email, v_display_name, 'invited', '{}'::jsonb)
    returning * into v_profile;
  end if;

  if not (
    v_profile.status = 'invited'
    or (v_profile.status = 'active' and v_profile.auth_user_id is not null)
  ) then
    raise exception 'STAFF_INVITATION_PROFILE_UNAVAILABLE';
  end if;

  -- Find-or-create the membership for this (tenant, profile) pair. If one
  -- already exists, this claim is a retry/duplicate-invite attempt on it -
  -- the role/scope inputs are ignored in that case (a retry resends the
  -- existing invitation, it does not silently change the offered role).
  select *
  into v_membership
  from public.memberships
  where tenant_id = p_tenant_id
    and user_profile_id = v_profile.id
    and deleted_at is null
  for update;

  if not found then
    insert into public.memberships (
      tenant_id,
      user_profile_id,
      role_template_id,
      invitation_email,
      scope
    )
    values (
      p_tenant_id,
      v_profile.id,
      p_role_template_id,
      v_email,
      v_scope
    )
    returning * into v_membership;
  end if;

  if v_membership.status <> 'invited' then
    raise exception 'STAFF_INVITATION_NOT_RETRYABLE';
  end if;

  v_delivery_metadata := case
    when jsonb_typeof(v_membership.metadata -> 'invitationDelivery') = 'object'
      then v_membership.metadata -> 'invitationDelivery'
    else '{}'::jsonb
  end;
  v_last_outcome := v_delivery_metadata ->> 'lastOutcome';

  begin
    v_last_attempt_at := (v_delivery_metadata ->> 'lastAttemptAt')::timestamptz;
  exception
    when others then
      v_last_attempt_at := null;
  end;

  if v_last_attempt_at is not null and not isfinite(v_last_attempt_at) then
    v_last_attempt_at := null;
  end if;

  if v_membership.invitation_status not in ('not_sent', 'failed', 'expired')
    and not (
      v_membership.invitation_status = 'pending'
      and (
        (
          v_last_outcome in ('claimed', 'unknown')
          and v_last_attempt_at is not null
          and v_last_attempt_at <= now() - interval '15 minutes'
        )
        or (
          v_last_outcome = 'pending'
          and v_last_attempt_at is not null
          and v_last_attempt_at <= now() - interval '24 hours'
        )
      )
    ) then
    raise exception 'STAFF_INVITATION_NOT_RETRYABLE';
  end if;

  v_previous_status := case
    when v_membership.invitation_status = 'pending'
      and v_last_outcome = 'pending'
      then 'expired'
    else v_membership.invitation_status
  end;
  v_attempt_number := case
    when coalesce(v_delivery_metadata ->> 'attemptCount', '') ~ '^[0-9]{1,9}$'
      then (v_delivery_metadata ->> 'attemptCount')::integer + 1
    else 1
  end;

  update public.memberships
  set
    invitation_status = 'pending',
    invited_by_profile_id = p_actor_profile_id,
    invited_at = v_attempted_at,
    metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
      'invitationDelivery',
      v_delivery_metadata || jsonb_build_object(
        'provider', 'supabase_auth',
        'attemptId', v_attempt_id,
        'attemptCount', v_attempt_number,
        'lastAttemptAt', v_attempted_at,
        'lastOutcome', 'claimed',
        'failureCategory', null
      )
    )
  where id = v_membership.id;

  return query
  select
    v_membership.id,
    v_profile.id,
    v_email,
    coalesce(v_profile.display_name, v_email),
    v_profile.auth_user_id,
    v_previous_status,
    v_attempt_id,
    v_attempt_number,
    v_attempted_at;
end;
$$;

create or replace function public.finalize_staff_invitation_attempt(
  p_membership_id uuid,
  p_attempt_id uuid,
  p_outcome text,
  p_delivery_path text,
  p_auth_user_id uuid default null,
  p_failure_category text default null
)
returns table (
  tenant_id uuid,
  membership_id uuid,
  profile_id uuid,
  invitation_status text,
  attempt_id uuid,
  attempt_number integer,
  attempted_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_membership public.memberships%rowtype;
  v_profile public.user_profiles%rowtype;
  v_recorded_attempt_id uuid;
  v_attempt_number integer;
  v_attempted_at timestamptz;
  v_status text;
begin
  if p_outcome not in ('pending', 'failed', 'unknown')
    or p_delivery_path not in ('invite', 'recovery') then
    raise exception 'STAFF_INVITATION_FINALIZE_INVALID';
  end if;

  select *
  into v_membership
  from public.memberships m
  where m.id = p_membership_id
    and m.deleted_at is null
  for update of m;

  if not found
    or v_membership.status <> 'invited'
    or v_membership.invitation_status <> 'pending' then
    raise exception 'STAFF_INVITATION_TARGET_UNAVAILABLE';
  end if;

  if (v_membership.metadata -> 'invitationDelivery' ->> 'lastOutcome') is distinct from 'claimed' then
    raise exception 'STAFF_INVITATION_TARGET_UNAVAILABLE';
  end if;

  begin
    v_recorded_attempt_id :=
      (v_membership.metadata -> 'invitationDelivery' ->> 'attemptId')::uuid;
  exception
    when invalid_text_representation then
      raise exception 'STAFF_INVITATION_ATTEMPT_STALE';
  end;

  if v_recorded_attempt_id is distinct from p_attempt_id then
    raise exception 'STAFF_INVITATION_ATTEMPT_STALE';
  end if;

  select *
  into v_profile
  from public.user_profiles
  where id = v_membership.user_profile_id
    and deleted_at is null
  for update;

  if not found
    or not (
      v_profile.status = 'invited'
      or (v_profile.status = 'active' and v_profile.auth_user_id is not null)
    )
    or v_profile.email is null
    or v_membership.invitation_email is null
    or lower(v_profile.email) <> lower(v_membership.invitation_email) then
    raise exception 'STAFF_INVITATION_TARGET_UNAVAILABLE';
  end if;

  if p_auth_user_id is not null then
    if v_profile.auth_user_id is not null
      and v_profile.auth_user_id is distinct from p_auth_user_id then
      raise exception 'STAFF_INVITATION_AUTH_USER_CONFLICT';
    end if;

    update public.user_profiles
    set auth_user_id = p_auth_user_id
    where id = v_profile.id;
  end if;

  v_status := case when p_outcome = 'failed' then 'failed' else 'pending' end;
  v_attempt_number :=
    coalesce((v_membership.metadata -> 'invitationDelivery' ->> 'attemptCount')::integer, 1);
  v_attempted_at :=
    coalesce(
      (v_membership.metadata -> 'invitationDelivery' ->> 'lastAttemptAt')::timestamptz,
      now()
    );

  update public.memberships
  set
    invitation_status = v_status,
    metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
      'invitationDelivery',
      coalesce(metadata -> 'invitationDelivery', '{}'::jsonb) || jsonb_build_object(
        'provider', 'supabase_auth',
        'attemptId', p_attempt_id,
        'deliveryPath', p_delivery_path,
        'lastOutcome', p_outcome,
        'failureCategory', case
          when p_outcome = 'failed' then coalesce(p_failure_category, 'provider_rejected')
          when p_outcome = 'unknown' then coalesce(p_failure_category, 'persistence_unknown')
          else null
        end,
        'finalizedAt', now()
      )
    )
  where id = v_membership.id;

  return query
  select
    v_membership.tenant_id,
    v_membership.id,
    v_profile.id,
    v_status,
    p_attempt_id,
    v_attempt_number,
    v_attempted_at;
end;
$$;

comment on function public.claim_staff_invitation_attempt(uuid, uuid, text, text, uuid, jsonb)
is 'Claims one retryable staff invitation attempt after server-side membership.manage authorization, finding-or-creating the target profile and membership.';

comment on function public.finalize_staff_invitation_attempt(uuid, uuid, text, text, uuid, text)
is 'Finalizes a claimed staff invitation Supabase Auth delivery attempt without allowing stale attempts to overwrite newer state.';

revoke execute on function public.claim_staff_invitation_attempt(uuid, uuid, text, text, uuid, jsonb)
from public;
revoke execute on function public.claim_staff_invitation_attempt(uuid, uuid, text, text, uuid, jsonb)
from anon;
revoke execute on function public.claim_staff_invitation_attempt(uuid, uuid, text, text, uuid, jsonb)
from authenticated;
grant execute on function public.claim_staff_invitation_attempt(uuid, uuid, text, text, uuid, jsonb)
to service_role;

revoke execute on function public.finalize_staff_invitation_attempt(uuid, uuid, text, text, uuid, text)
from public;
revoke execute on function public.finalize_staff_invitation_attempt(uuid, uuid, text, text, uuid, text)
from anon;
revoke execute on function public.finalize_staff_invitation_attempt(uuid, uuid, text, text, uuid, text)
from authenticated;
grant execute on function public.finalize_staff_invitation_attempt(uuid, uuid, text, text, uuid, text)
to service_role;

-- ---------------------------------------------------------------------------
-- Broaden activate_initial_admin_membership() to activate any staff-eligible
-- invited membership, not only school_administrator ones.
--
-- Real bug this closes, not a hypothetical: /update-password's
-- isInvitedActor() branches purely on user_profiles.status = 'invited' (it
-- has no way to know which role the invited membership is for). Before this
-- change, a general staff member invited via claim_staff_invitation_attempt()
-- above would hit that same "invited" branch, call
-- completeInitialAdminInvitationAction() -> this RPC, find zero matching
-- school_administrator memberships, and silently take the RPC's designed-in
-- "not_invited" no-op exit - decideActivationOutcome() then treats that as a
-- benign already-completed case and redirects to sign-in with no error. The
-- staff member's password would be set, but their membership and profile
-- would never activate, with no visible failure anywhere.
--
-- Broadened, not duplicated: excludes only parent_guardian/student, the same
-- "is this role staff-eligible" convention already used by
-- create_staff_record() (000020) and listAssignableRoleTemplates()
-- (src/features/records/staff-queries.ts). school_administrator is not in
-- that exclusion list, so the existing initial-admin activation path is
-- unaffected - same match, same outcome, same audit action.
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
    and rt.slug not in ('parent_guardian', 'student');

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
    and rt.slug not in ('parent_guardian', 'student')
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
      'description', 'Invited staff member activated their account through the invitation-completion RPC.',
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
is 'Activates the invited staff (any role except parent_guardian/student) profile/membership linked to the currently authenticated Auth user (auth.uid()). Returns outcome=''not_invited'' as a no-op for any non-invited caller (ordinary password recovery), so this RPC is safe to call unconditionally after any password update.';
