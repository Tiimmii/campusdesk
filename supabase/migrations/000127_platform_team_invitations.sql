-- Live feedback: Platform has no way to add a second platform user - the only
-- path to an platform_super_admin account is scripts/bootstrap-platform-admin.mjs,
-- a dev/staging-only CLI script (refuses to run against production). This
-- adds a real in-app Platform team invitation + membership lifecycle, mirroring
-- claim_staff_invitation_attempt/finalize_staff_invitation_attempt (000022)
-- for delivery and revoke_staff_account_access/restore_student_account_access
-- (000073/000126)/remove_unattached_staff_membership (000029) for lifecycle,
-- adapted to the platform tenant:
--   - The platform tenant is a singleton (tenant_type = 'platform') -
--     resolved internally by every function below, never passed in by the
--     caller, unlike the school-tenant versions which take
--     p_tenant_id/p_tenant_slug.
--   - There is exactly one assignable platform role today
--     (platform_super_admin, seeded in 001_platform_catalog.sql) - no
--     p_role_template_id parameter, unlike claim_staff_invitation_attempt.
--     A future second platform role tier is a separate, unscoped decision.
--   - Gated on membership.manage (already granted to platform_super_admin in
--     the seed catalog) rather than identity.account.manage, which is
--     hardcoded to tenant_type = 'school' in every one of its RPCs and
--     governs a materially different concept (managing a student/staff/
--     guardian's account, not the platform's own membership roster).
--   - Platform members ARE their membership row directly (no separate
--     staff/student domain table underneath), so lifecycle actions operate
--     on public.memberships directly, closer in shape to
--     remove_unattached_staff_membership than to the student/guardian
--     account-management functions.

-- ---------------------------------------------------------------------------
-- 1. claim_platform_invitation_attempt / finalize_platform_invitation_attempt -
-- same claim/finalize safety pattern as every other invitation flow in this
-- codebase (attempt IDs, time-windowed retry eligibility, idempotent
-- finalize). Service-role only - paired with a TS service that also calls
-- the Supabase Auth Admin API, so p_actor_profile_id is passed explicitly
-- (auth.uid() is null under service_role).
-- ---------------------------------------------------------------------------

create or replace function public.claim_platform_invitation_attempt(
  p_actor_profile_id uuid,
  p_email text,
  p_display_name text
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
  v_delivery_metadata jsonb;
  v_last_outcome text;
  v_last_attempt_at timestamptz;
  v_previous_status text;
  v_attempt_id uuid := gen_random_uuid();
  v_attempt_number integer;
  v_attempted_at timestamptz := now();
begin
  if v_email = '' or v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'PLATFORM_INVITATION_INVALID_EMAIL';
  end if;

  if v_display_name is null then
    raise exception 'PLATFORM_INVITATION_INVALID_DISPLAY_NAME';
  end if;

  select *
  into v_tenant
  from public.tenants
  where tenant_type = 'platform'
    and deleted_at is null
  order by created_at asc
  limit 1
  for update;

  if v_tenant.id is null then
    raise exception 'PLATFORM_INVITATION_TENANT_NOT_FOUND';
  end if;

  -- Defense in depth: the calling Server Action already checked
  -- membership.manage via requirePermission() before invoking this
  -- service-role-only RPC, but re-derive the same grant here directly from
  -- p_actor_profile_id (not auth.uid(), which is null under service_role).
  if not exists (
    select 1
    from public.memberships m
    join public.role_template_permissions rtp on rtp.role_template_id = m.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where m.tenant_id = v_tenant.id
      and m.user_profile_id = p_actor_profile_id
      and m.status = 'active'
      and m.deleted_at is null
      and p.code = 'membership.manage'
      and rtp.granted = true
  ) then
    raise exception 'PLATFORM_INVITATION_FORBIDDEN';
  end if;

  select *
  into v_role_template
  from public.role_templates
  where slug = 'platform_super_admin'
    and template_scope = 'platform'
    and is_assignable = true;

  if v_role_template.id is null then
    raise exception 'PLATFORM_INVITATION_ROLE_UNAVAILABLE';
  end if;

  -- Same check-then-insert race guard as claim_staff_invitation_attempt -
  -- neither user_profiles.email nor (tenant_id, user_profile_id) has a
  -- unique constraint.
  perform pg_advisory_xact_lock(hashtext('claim_platform_invitation:' || v_email));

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
    raise exception 'PLATFORM_INVITATION_PROFILE_UNAVAILABLE';
  end if;

  select *
  into v_membership
  from public.memberships
  where tenant_id = v_tenant.id
    and user_profile_id = v_profile.id
    and deleted_at is null
  for update;

  if not found then
    insert into public.memberships (
      tenant_id,
      user_profile_id,
      role_template_id,
      invitation_email
    )
    values (
      v_tenant.id,
      v_profile.id,
      v_role_template.id,
      v_email
    )
    returning * into v_membership;
  end if;

  if v_membership.status <> 'invited' then
    raise exception 'PLATFORM_INVITATION_NOT_RETRYABLE';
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
    raise exception 'PLATFORM_INVITATION_NOT_RETRYABLE';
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

create or replace function public.finalize_platform_invitation_attempt(
  p_membership_id uuid,
  p_attempt_id uuid,
  p_outcome text,
  p_delivery_path text,
  p_auth_user_id uuid default null,
  p_failure_category text default null
)
returns table (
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
    raise exception 'PLATFORM_INVITATION_FINALIZE_INVALID';
  end if;

  select m.*
  into v_membership
  from public.memberships m
  join public.tenants t on t.id = m.tenant_id
  where m.id = p_membership_id
    and m.deleted_at is null
    and t.tenant_type = 'platform'
  for update of m;

  if not found
    or v_membership.status <> 'invited'
    or v_membership.invitation_status <> 'pending' then
    raise exception 'PLATFORM_INVITATION_TARGET_UNAVAILABLE';
  end if;

  if (v_membership.metadata -> 'invitationDelivery' ->> 'lastOutcome') is distinct from 'claimed' then
    raise exception 'PLATFORM_INVITATION_TARGET_UNAVAILABLE';
  end if;

  begin
    v_recorded_attempt_id :=
      (v_membership.metadata -> 'invitationDelivery' ->> 'attemptId')::uuid;
  exception
    when invalid_text_representation then
      raise exception 'PLATFORM_INVITATION_ATTEMPT_STALE';
  end;

  if v_recorded_attempt_id is distinct from p_attempt_id then
    raise exception 'PLATFORM_INVITATION_ATTEMPT_STALE';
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
    raise exception 'PLATFORM_INVITATION_TARGET_UNAVAILABLE';
  end if;

  if p_auth_user_id is not null then
    if v_profile.auth_user_id is not null
      and v_profile.auth_user_id is distinct from p_auth_user_id then
      raise exception 'PLATFORM_INVITATION_AUTH_USER_CONFLICT';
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
    v_membership.id,
    v_profile.id,
    v_status,
    p_attempt_id,
    v_attempt_number,
    v_attempted_at;
end;
$$;

comment on function public.claim_platform_invitation_attempt(uuid, text, text)
is 'Claims one retryable Platform platform team invitation attempt after server-side membership.manage authorization, finding-or-creating the target profile and membership on the singleton platform tenant.';

comment on function public.finalize_platform_invitation_attempt(uuid, uuid, text, text, uuid, text)
is 'Finalizes a claimed Platform team invitation Supabase Auth delivery attempt without allowing stale attempts to overwrite newer state.';

revoke all on function public.claim_platform_invitation_attempt(uuid, text, text) from public, anon, authenticated;
grant execute on function public.claim_platform_invitation_attempt(uuid, text, text) to service_role;

revoke all on function public.finalize_platform_invitation_attempt(uuid, uuid, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.finalize_platform_invitation_attempt(uuid, uuid, text, text, uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 2. revoke_platform_membership_access / restore_platform_membership_access /
-- remove_platform_membership - actor-driven (auth.uid()), authenticated-only,
-- mirroring revoke_staff_account_access / restore_student_account_access /
-- remove_unattached_staff_membership. All three include the same
-- self-protection guard remove_unattached_staff_membership already
-- established (an admin cannot revoke/remove their own membership - no
-- "last remaining admin" guard exists anywhere else in this codebase either,
-- so none is added here for consistency).
-- ---------------------------------------------------------------------------

create or replace function public.revoke_platform_membership_access(
  p_membership_id uuid
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_target public.memberships%rowtype;
  v_module_id uuid;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'PLATFORM_MEMBERSHIP_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants
  where tenant_type = 'platform'
    and deleted_at is null
  order by created_at asc
  limit 1;

  if v_tenant.id is null then
    raise exception 'PLATFORM_MEMBERSHIP_TENANT_NOT_FOUND';
  end if;

  if not public.has_tenant_permission(v_tenant.id, 'membership.manage') then
    raise exception 'PLATFORM_MEMBERSHIP_FORBIDDEN';
  end if;

  select *
  into v_target
  from public.memberships
  where id = p_membership_id
    and tenant_id = v_tenant.id
    and deleted_at is null
  for update;

  if v_target.id is null then
    raise exception 'PLATFORM_MEMBERSHIP_NOT_FOUND';
  end if;

  if v_target.user_profile_id = v_actor_profile_id then
    raise exception 'PLATFORM_MEMBERSHIP_SELF_FORBIDDEN';
  end if;

  update public.user_profiles
  set status = 'disabled'
  where id = v_target.user_profile_id;

  -- Deliberately NOT deleted_at - same reasoning as revoke_staff_account_access:
  -- this membership must stay visible in the Platform team list, not vanish
  -- behind a `.is("deleted_at", null)` filter.
  update public.memberships
  set status = 'revoked'
  where id = p_membership_id;

  select id
  into v_module_id
  from public.modules
  where slug = 'platform';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    v_tenant.id, v_actor_profile_id, v_actor_auth_user_id, p_membership_id, v_module_id,
    'identity.account.access_revoked', 'membership', p_membership_id, 'success', 'server_action',
    jsonb_build_object('status', v_target.status),
    jsonb_build_object('status', 'revoked'),
    jsonb_build_object('description', 'Platform team member access was revoked through the identity RPC.')
  );

  return query select v_target.user_profile_id;
end;
$$;

create or replace function public.restore_platform_membership_access(
  p_membership_id uuid
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_target public.memberships%rowtype;
  v_profile public.user_profiles%rowtype;
  v_module_id uuid;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'PLATFORM_MEMBERSHIP_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants
  where tenant_type = 'platform'
    and deleted_at is null
  order by created_at asc
  limit 1;

  if v_tenant.id is null then
    raise exception 'PLATFORM_MEMBERSHIP_TENANT_NOT_FOUND';
  end if;

  if not public.has_tenant_permission(v_tenant.id, 'membership.manage') then
    raise exception 'PLATFORM_MEMBERSHIP_FORBIDDEN';
  end if;

  select *
  into v_target
  from public.memberships
  where id = p_membership_id
    and tenant_id = v_tenant.id
    and deleted_at is null
  for update;

  if v_target.id is null then
    raise exception 'PLATFORM_MEMBERSHIP_NOT_FOUND';
  end if;

  select *
  into v_profile
  from public.user_profiles
  where id = v_target.user_profile_id
  for update;

  if v_profile.status <> 'disabled' then
    raise exception 'PLATFORM_MEMBERSHIP_NOT_REVOKED';
  end if;

  update public.user_profiles
  set status = 'active'
  where id = v_target.user_profile_id;

  update public.memberships
  set status = 'active'
  where id = p_membership_id;

  select id
  into v_module_id
  from public.modules
  where slug = 'platform';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    v_tenant.id, v_actor_profile_id, v_actor_auth_user_id, p_membership_id, v_module_id,
    'identity.account.access_restored', 'membership', p_membership_id, 'success', 'server_action',
    jsonb_build_object('status', 'disabled'),
    jsonb_build_object('status', 'active'),
    jsonb_build_object('description', 'Platform team member access was restored through the identity RPC.')
  );

  return query select v_target.user_profile_id;
end;
$$;

create or replace function public.remove_platform_membership(
  p_membership_id uuid
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_target public.memberships%rowtype;
  v_module_id uuid;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'PLATFORM_MEMBERSHIP_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants
  where tenant_type = 'platform'
    and deleted_at is null
  order by created_at asc
  limit 1
  for update;

  if v_tenant.id is null then
    raise exception 'PLATFORM_MEMBERSHIP_TENANT_NOT_FOUND';
  end if;

  if not public.has_tenant_permission(v_tenant.id, 'membership.manage') then
    raise exception 'PLATFORM_MEMBERSHIP_FORBIDDEN';
  end if;

  select *
  into v_target
  from public.memberships
  where id = p_membership_id
    and tenant_id = v_tenant.id
    and deleted_at is null
  for update;

  if v_target.id is null then
    raise exception 'PLATFORM_MEMBERSHIP_NOT_FOUND';
  end if;

  if v_target.user_profile_id = v_actor_profile_id then
    raise exception 'PLATFORM_MEMBERSHIP_SELF_FORBIDDEN';
  end if;

  update public.memberships
  set status = 'archived',
      deleted_at = now()
  where id = p_membership_id;

  select id
  into v_module_id
  from public.modules
  where slug = 'platform';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    v_tenant.id, v_actor_profile_id, v_actor_auth_user_id, null, v_module_id,
    'membership.removed', 'membership', p_membership_id, 'success', 'server_action',
    jsonb_build_object('status', v_target.status),
    jsonb_build_object('status', 'archived'),
    jsonb_build_object('description', 'Platform team member was removed through the identity RPC.')
  );

  return query select v_target.id;
end;
$$;

comment on function public.revoke_platform_membership_access(uuid)
is 'Disables an Platform team member''s login (user_profiles.status/memberships.status to disabled/revoked) without deleting the membership. Rejects self-revocation.';

comment on function public.restore_platform_membership_access(uuid)
is 'Exact inverse of revoke_platform_membership_access - re-enables a previously revoked Platform team member login. Rejects the call if the membership is not currently revoked.';

comment on function public.remove_platform_membership(uuid)
is 'Soft-deletes an Platform team member''s membership row entirely. Rejects self-removal.';

revoke all on function public.revoke_platform_membership_access(uuid) from public, anon, authenticated;
grant execute on function public.revoke_platform_membership_access(uuid) to authenticated;

revoke all on function public.restore_platform_membership_access(uuid) from public, anon, authenticated;
grant execute on function public.restore_platform_membership_access(uuid) to authenticated;

revoke all on function public.remove_platform_membership(uuid) from public, anon, authenticated;
grant execute on function public.remove_platform_membership(uuid) to authenticated;
