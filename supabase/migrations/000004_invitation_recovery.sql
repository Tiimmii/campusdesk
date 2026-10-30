create or replace function public.claim_initial_admin_invitation_attempt(
  p_request_id uuid,
  p_tenant_id uuid,
  p_membership_id uuid,
  p_actor_profile_id uuid
)
returns table (
  request_id uuid,
  tenant_id uuid,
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
  v_request public.access_requests%rowtype;
  v_tenant public.tenants%rowtype;
  v_membership public.memberships%rowtype;
  v_profile public.user_profiles%rowtype;
  v_matching_membership_count integer;
  v_previous_status text;
  v_delivery_metadata jsonb;
  v_last_outcome text;
  v_last_attempt_at timestamptz;
  v_attempt_id uuid := gen_random_uuid();
  v_attempt_number integer;
  v_attempted_at timestamptz := now();
begin
  select *
  into v_request
  from public.access_requests
  where id = p_request_id
  for update;

  if not found
    or v_request.status <> 'provisioned'
    or v_request.tenant_id is distinct from p_tenant_id then
    raise exception 'INVITATION_TARGET_UNAVAILABLE';
  end if;

  select *
  into v_tenant
  from public.tenants
  where id = p_tenant_id
    and tenant_type = 'school'
    and status in ('setup', 'active')
    and deleted_at is null
  for update;

  if not found then
    raise exception 'INVITATION_TARGET_UNAVAILABLE';
  end if;

  select count(*)::integer
  into v_matching_membership_count
  from public.memberships m
  join public.role_templates rt on rt.id = m.role_template_id
  where m.tenant_id = p_tenant_id
    and m.deleted_at is null
    and rt.slug = 'school_administrator'
    and m.metadata ->> 'provisionedFromAccessRequestId' = p_request_id::text;

  if v_matching_membership_count <> 1 then
    raise exception 'INVITATION_TARGET_AMBIGUOUS';
  end if;

  select m.*
  into v_membership
  from public.memberships m
  join public.role_templates rt on rt.id = m.role_template_id
  where m.id = p_membership_id
    and m.tenant_id = p_tenant_id
    and m.deleted_at is null
    and rt.slug = 'school_administrator'
    and m.metadata ->> 'provisionedFromAccessRequestId' = p_request_id::text
  for update of m;

  if not found
    or v_membership.status <> 'invited' then
    raise exception 'INVITATION_TARGET_UNAVAILABLE';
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
    or v_membership.invitation_email is null
    or v_profile.email is null
    or lower(v_membership.invitation_email) <> lower(v_profile.email) then
    raise exception 'INVITATION_TARGET_UNAVAILABLE';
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
    raise exception 'INVITATION_NOT_RETRYABLE';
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
    v_request.id,
    v_tenant.id,
    v_membership.id,
    v_profile.id,
    lower(v_membership.invitation_email),
    coalesce(v_profile.display_name, lower(v_membership.invitation_email)),
    v_profile.auth_user_id,
    v_previous_status,
    v_attempt_id,
    v_attempt_number,
    v_attempted_at;
end;
$$;

create or replace function public.finalize_initial_admin_invitation_attempt(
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
  v_request public.access_requests%rowtype;
  v_tenant public.tenants%rowtype;
  v_request_id text;
  v_last_outcome text;
  v_recorded_attempt_id uuid;
  v_matching_membership_count integer;
  v_attempt_number integer;
  v_attempted_at timestamptz;
  v_status text;
begin
  if p_outcome not in ('pending', 'failed', 'unknown')
    or p_delivery_path not in ('invite', 'recovery') then
    raise exception 'INVITATION_FINALIZE_INVALID';
  end if;

  select m.*
  into v_membership
  from public.memberships m
  join public.role_templates rt on rt.id = m.role_template_id
  where m.id = p_membership_id
    and m.deleted_at is null
    and rt.slug = 'school_administrator'
  for update of m;

  if not found
    or v_membership.status <> 'invited'
    or v_membership.invitation_status <> 'pending' then
    raise exception 'INVITATION_TARGET_UNAVAILABLE';
  end if;

  v_request_id := v_membership.metadata ->> 'provisionedFromAccessRequestId';
  v_last_outcome := v_membership.metadata -> 'invitationDelivery' ->> 'lastOutcome';

  if v_request_id is null
    or v_last_outcome is distinct from 'claimed' then
    raise exception 'INVITATION_TARGET_UNAVAILABLE';
  end if;

  select *
  into v_request
  from public.access_requests
  where id::text = v_request_id
    and status = 'provisioned'
    and tenant_id = v_membership.tenant_id
  for update;

  if not found then
    raise exception 'INVITATION_TARGET_UNAVAILABLE';
  end if;

  select count(*)::integer
  into v_matching_membership_count
  from public.memberships m
  join public.role_templates rt on rt.id = m.role_template_id
  where m.tenant_id = v_membership.tenant_id
    and m.deleted_at is null
    and rt.slug = 'school_administrator'
    and m.metadata ->> 'provisionedFromAccessRequestId' = v_request_id;

  if v_matching_membership_count <> 1 then
    raise exception 'INVITATION_TARGET_AMBIGUOUS';
  end if;

  select *
  into v_tenant
  from public.tenants
  where id = v_membership.tenant_id
    and tenant_type = 'school'
    and status in ('setup', 'active')
    and deleted_at is null
  for update;

  if not found then
    raise exception 'INVITATION_TARGET_UNAVAILABLE';
  end if;

  begin
    v_recorded_attempt_id :=
      (v_membership.metadata -> 'invitationDelivery' ->> 'attemptId')::uuid;
  exception
    when invalid_text_representation then
      raise exception 'INVITATION_ATTEMPT_STALE';
  end;

  if v_recorded_attempt_id is distinct from p_attempt_id then
    raise exception 'INVITATION_ATTEMPT_STALE';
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
    raise exception 'INVITATION_TARGET_UNAVAILABLE';
  end if;

  if p_auth_user_id is not null then
    if v_profile.auth_user_id is not null
      and v_profile.auth_user_id is distinct from p_auth_user_id then
      raise exception 'INVITATION_AUTH_USER_CONFLICT';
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

comment on function public.claim_initial_admin_invitation_attempt(uuid, uuid, uuid, uuid)
is 'Claims one retryable initial school administrator invitation attempt after server-side Platform authorization.';

comment on function public.finalize_initial_admin_invitation_attempt(uuid, uuid, text, text, uuid, text)
is 'Finalizes a claimed Supabase Auth invitation attempt without allowing stale attempts to overwrite newer state.';

revoke execute on function public.claim_initial_admin_invitation_attempt(uuid, uuid, uuid, uuid)
from public;
revoke execute on function public.claim_initial_admin_invitation_attempt(uuid, uuid, uuid, uuid)
from anon;
revoke execute on function public.claim_initial_admin_invitation_attempt(uuid, uuid, uuid, uuid)
from authenticated;
grant execute on function public.claim_initial_admin_invitation_attempt(uuid, uuid, uuid, uuid)
to service_role;

revoke execute on function public.finalize_initial_admin_invitation_attempt(uuid, uuid, text, text, uuid, text)
from public;
revoke execute on function public.finalize_initial_admin_invitation_attempt(uuid, uuid, text, text, uuid, text)
from anon;
revoke execute on function public.finalize_initial_admin_invitation_attempt(uuid, uuid, text, text, uuid, text)
from authenticated;
grant execute on function public.finalize_initial_admin_invitation_attempt(uuid, uuid, text, text, uuid, text)
to service_role;
