-- The staff/student invitation finalize RPCs classify a failed provider call
-- as 'failed' or 'unknown' but discard the actual error the provider (Resend
-- SMTP relay via Supabase Auth) returned - once an attempt lands in
-- 'unknown', there is no way to tell afterward whether it was a rate limit,
-- an outage, a bad address, or something else. Adds an optional trailing
-- p_provider_error_detail parameter, stored verbatim (truncated) alongside
-- the existing invitationDelivery fields, so a repeat occurrence is
-- diagnosable from stored data instead of needing a live repro.
--
-- DROP FUNCTION first, not just CREATE OR REPLACE: adding a new trailing
-- parameter via CREATE OR REPLACE creates a NEW overload rather than
-- replacing the existing 6-arg signature (same pitfall hit and documented
-- earlier in this project's migrations).

drop function if exists public.finalize_staff_invitation_attempt(uuid, uuid, text, text, uuid, text);
drop function if exists public.finalize_student_invitation_attempt(uuid, uuid, text, text, uuid, text);

create or replace function public.finalize_staff_invitation_attempt(
  p_membership_id uuid,
  p_attempt_id uuid,
  p_outcome text,
  p_delivery_path text,
  p_auth_user_id uuid default null,
  p_failure_category text default null,
  p_provider_error_detail text default null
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
        'lastErrorDetail', case
          when p_outcome in ('failed', 'unknown') then left(p_provider_error_detail, 500)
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

comment on function public.finalize_staff_invitation_attempt(uuid, uuid, text, text, uuid, text, text)
is 'Finalizes a claimed staff invitation Supabase Auth delivery attempt without allowing stale attempts to overwrite newer state. Stores the raw provider error detail (truncated) for failed/unknown outcomes so a repeat failure is diagnosable from stored data.';

revoke execute on function public.finalize_staff_invitation_attempt(uuid, uuid, text, text, uuid, text, text)
from public;
revoke execute on function public.finalize_staff_invitation_attempt(uuid, uuid, text, text, uuid, text, text)
from anon;
revoke execute on function public.finalize_staff_invitation_attempt(uuid, uuid, text, text, uuid, text, text)
from authenticated;
grant execute on function public.finalize_staff_invitation_attempt(uuid, uuid, text, text, uuid, text, text)
to service_role;

create or replace function public.finalize_student_invitation_attempt(
  p_membership_id uuid,
  p_attempt_id uuid,
  p_outcome text,
  p_delivery_path text,
  p_auth_user_id uuid default null,
  p_failure_category text default null,
  p_provider_error_detail text default null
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
    raise exception 'STUDENT_INVITATION_FINALIZE_INVALID';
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
    raise exception 'STUDENT_INVITATION_TARGET_UNAVAILABLE';
  end if;

  if (v_membership.metadata -> 'invitationDelivery' ->> 'lastOutcome') is distinct from 'claimed' then
    raise exception 'STUDENT_INVITATION_TARGET_UNAVAILABLE';
  end if;

  begin
    v_recorded_attempt_id :=
      (v_membership.metadata -> 'invitationDelivery' ->> 'attemptId')::uuid;
  exception
    when invalid_text_representation then
      raise exception 'STUDENT_INVITATION_ATTEMPT_STALE';
  end;

  if v_recorded_attempt_id is distinct from p_attempt_id then
    raise exception 'STUDENT_INVITATION_ATTEMPT_STALE';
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
    raise exception 'STUDENT_INVITATION_TARGET_UNAVAILABLE';
  end if;

  if p_auth_user_id is not null then
    if v_profile.auth_user_id is not null
      and v_profile.auth_user_id is distinct from p_auth_user_id then
      raise exception 'STUDENT_INVITATION_AUTH_USER_CONFLICT';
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
        'lastErrorDetail', case
          when p_outcome in ('failed', 'unknown') then left(p_provider_error_detail, 500)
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

comment on function public.finalize_student_invitation_attempt(uuid, uuid, text, text, uuid, text, text)
is 'Finalizes a claimed student invitation Supabase Auth delivery attempt without allowing stale attempts to overwrite newer state. Stores the raw provider error detail (truncated) for failed/unknown outcomes so a repeat failure is diagnosable from stored data.';

revoke execute on function public.finalize_student_invitation_attempt(uuid, uuid, text, text, uuid, text, text)
from public;
revoke execute on function public.finalize_student_invitation_attempt(uuid, uuid, text, text, uuid, text, text)
from anon;
revoke execute on function public.finalize_student_invitation_attempt(uuid, uuid, text, text, uuid, text, text)
from authenticated;
grant execute on function public.finalize_student_invitation_attempt(uuid, uuid, text, text, uuid, text, text)
to service_role;
