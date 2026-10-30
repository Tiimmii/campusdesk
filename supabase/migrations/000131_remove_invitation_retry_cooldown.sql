-- Live feedback: the 15-minute/24-hour retry-cooldown windows on
-- claim_student_invitation_attempt/claim_staff_invitation_attempt/
-- claim_guardian_invitation_attempt/claim_platform_invitation_attempt made
-- testing painful ("This invitation is already pending, accepted, or
-- unavailable" for up to 24 hours after one successful send) and added
-- little real protection: Supabase Auth's own max_frequency setting
-- (1 minute between emails to the same address, supabase/config.toml
-- [auth.email]) already provides a hard floor against rapid re-sends at
-- the infrastructure level, completely independent of anything in this
-- app. Retry is now blocked only once the invitation has actually been
-- accepted (memberships.invitation_status = 'accepted') - a person who
-- already completed onboarding can't sensibly be "re-invited" anyway, that
-- case is unrelated to cooldown timing. Every other status
-- (not_sent/pending/failed/expired) is immediately retryable. Same-
-- signature, body-only change on all four functions - no drop needed.

create or replace function public.claim_student_invitation_attempt(
  p_tenant_id uuid,
  p_actor_profile_id uuid,
  p_student_id uuid,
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
  v_student public.students%rowtype;
  v_student_role_template public.role_templates%rowtype;
  v_existing_account public.student_accounts%rowtype;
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
    raise exception 'STUDENT_INVITATION_INVALID_EMAIL';
  end if;

  if v_display_name is null then
    raise exception 'STUDENT_INVITATION_INVALID_DISPLAY_NAME';
  end if;

  select *
  into v_tenant
  from public.tenants
  where id = p_tenant_id
    and tenant_type = 'school'
    and deleted_at is null
  for update;

  if not found then
    raise exception 'STUDENT_INVITATION_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'STUDENT_INVITATION_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STUDENT_INVITATION_TENANT_NOT_ACTIVE';
  end if;

  if v_tenant.student_account_requirement = 'disabled' then
    raise exception 'STUDENT_ACCOUNT_DISABLED';
  end if;

  select *
  into v_student
  from public.students
  where id = p_student_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if not found then
    raise exception 'STUDENT_INVITATION_STUDENT_NOT_FOUND';
  end if;

  if v_student.status = 'archived' then
    raise exception 'STUDENT_INVITATION_STUDENT_ARCHIVED';
  end if;

  if not exists (
    select 1
    from public.tenant_modules tm
    join public.modules mo on mo.id = tm.module_id
    where tm.tenant_id = p_tenant_id
      and mo.slug = 'records'
      and mo.is_active = true
      and tm.status in ('active', 'trial')
  ) then
    raise exception 'STUDENT_INVITATION_MODULE_DISABLED';
  end if;

  if not exists (
    select 1
    from public.memberships m
    join public.role_template_permissions rtp on rtp.role_template_id = m.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where m.tenant_id = p_tenant_id
      and m.user_profile_id = p_actor_profile_id
      and m.status = 'active'
      and m.deleted_at is null
      and p.code = 'records.student.manage'
      and rtp.granted = true
      and (
        m.scope = '"*"'::jsonb
        or m.scope -> 'academicLevelIds' = 'true'::jsonb
        or m.scope -> 'departmentIds' = 'true'::jsonb
        or m.scope ->> 'academicLevelIds' = '*'
        or m.scope ->> 'departmentIds' = '*'
        or (
          m.scope -> 'academicLevelIds' is null
          and m.scope -> 'departmentIds' is null
        )
        or (
          v_student.academic_level_id is not null
          and m.scope -> 'academicLevelIds' ? v_student.academic_level_id::text
        )
        or (
          v_student.department_id is not null
          and m.scope -> 'departmentIds' ? v_student.department_id::text
        )
        or (
          v_student.academic_level_id is null
          and v_student.department_id is null
        )
      )
  ) then
    raise exception 'STUDENT_INVITATION_FORBIDDEN';
  end if;

  select *
  into v_student_role_template
  from public.role_templates
  where slug = 'student'
    and template_scope = 'tenant'
    and is_assignable = true;

  if not found then
    raise exception 'STUDENT_INVITATION_ROLE_NOT_FOUND';
  end if;

  perform pg_advisory_xact_lock(hashtext('claim_student_invitation:' || v_email));

  select *
  into v_existing_account
  from public.student_accounts
  where student_id = p_student_id
  for update;

  if found then
    select *
    into v_membership
    from public.memberships
    where id = v_existing_account.membership_id
      and tenant_id = p_tenant_id
      and deleted_at is null
    for update;

    if not found then
      raise exception 'STUDENT_INVITATION_TARGET_UNAVAILABLE';
    end if;

    select *
    into v_profile
    from public.user_profiles
    where id = v_existing_account.user_profile_id
      and deleted_at is null
    for update;

    if not found then
      raise exception 'STUDENT_INVITATION_TARGET_UNAVAILABLE';
    end if;
  else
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
      raise exception 'STUDENT_INVITATION_PROFILE_UNAVAILABLE';
    end if;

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
        v_student_role_template.id,
        v_email,
        '{}'::jsonb
      )
      returning * into v_membership;
    end if;

    insert into public.student_accounts (
      tenant_id,
      student_id,
      user_profile_id,
      membership_id
    )
    values (
      p_tenant_id,
      p_student_id,
      v_profile.id,
      v_membership.id
    );
  end if;

  if v_membership.status <> 'invited' then
    raise exception 'STUDENT_INVITATION_NOT_RETRYABLE';
  end if;

  if v_membership.role_template_id is distinct from v_student_role_template.id then
    raise exception 'STUDENT_INVITATION_INVALID_ROLE';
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

  -- No cooldown window - see this migration's header comment.
  if v_membership.invitation_status = 'accepted' then
    raise exception 'STUDENT_INVITATION_NOT_RETRYABLE';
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
    invitation_email = coalesce(public.memberships.invitation_email, lower(v_profile.email), v_email),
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
  where id = v_membership.id
  returning * into v_membership;

  return query
  select
    v_membership.id,
    v_profile.id,
    coalesce(v_membership.invitation_email, lower(v_profile.email), v_email),
    coalesce(v_profile.display_name, v_display_name, v_email),
    v_profile.auth_user_id,
    v_previous_status,
    v_attempt_id,
    v_attempt_number,
    v_attempted_at;
end;
$$;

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

  -- No cooldown window - see this migration's header comment.
  if v_membership.invitation_status = 'accepted' then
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

create or replace function public.claim_guardian_invitation_attempt(
  p_tenant_id uuid,
  p_actor_profile_id uuid,
  p_guardian_id uuid,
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
  v_guardian public.guardians%rowtype;
  v_guardian_role_template public.role_templates%rowtype;
  v_existing_account public.guardian_accounts%rowtype;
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
    raise exception 'GUARDIAN_INVITATION_INVALID_EMAIL';
  end if;

  if v_display_name is null then
    raise exception 'GUARDIAN_INVITATION_INVALID_DISPLAY_NAME';
  end if;

  select *
  into v_tenant
  from public.tenants
  where id = p_tenant_id
    and tenant_type = 'school'
    and deleted_at is null
  for update;

  if not found then
    raise exception 'GUARDIAN_INVITATION_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'GUARDIAN_INVITATION_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'GUARDIAN_INVITATION_TENANT_NOT_ACTIVE';
  end if;

  if v_tenant.parent_account_requirement = 'disabled' then
    raise exception 'GUARDIAN_ACCOUNT_DISABLED';
  end if;

  select *
  into v_guardian
  from public.guardians
  where id = p_guardian_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if not found then
    raise exception 'GUARDIAN_INVITATION_GUARDIAN_NOT_FOUND';
  end if;

  if v_guardian.status = 'archived' then
    raise exception 'GUARDIAN_INVITATION_GUARDIAN_ARCHIVED';
  end if;

  if not exists (
    select 1
    from public.tenant_modules tm
    join public.modules mo on mo.id = tm.module_id
    where tm.tenant_id = p_tenant_id
      and mo.slug = 'records'
      and mo.is_active = true
      and tm.status in ('active', 'trial')
  ) then
    raise exception 'GUARDIAN_INVITATION_MODULE_DISABLED';
  end if;

  -- Actor scope check mirrors has_guardian_scope's three-branch shape
  -- (000019), substituting an explicit p_actor_profile_id lookup for
  -- auth.uid() since this RPC runs as service_role with no caller session.
  if not exists (
    select 1
    from public.memberships m
    join public.role_templates rt on rt.id = m.role_template_id
    join public.role_template_permissions rtp on rtp.role_template_id = rt.id
    join public.permissions p on p.id = rtp.permission_id
    where m.tenant_id = p_tenant_id
      and m.user_profile_id = p_actor_profile_id
      and m.status = 'active'
      and m.deleted_at is null
      and p.code = 'records.guardian.manage'
      and rtp.granted = true
      and (
        m.scope = '"*"'::jsonb
        or m.scope -> 'academicLevelIds' = 'true'::jsonb
        or m.scope -> 'departmentIds' = 'true'::jsonb
        or m.scope ->> 'academicLevelIds' = '*'
        or m.scope ->> 'departmentIds' = '*'
        or (
          m.scope -> 'academicLevelIds' is null
          and m.scope -> 'departmentIds' is null
        )
        or not exists (
          select 1 from public.student_guardians sg where sg.guardian_id = p_guardian_id
        )
        or exists (
          select 1
          from public.student_guardians sg
          join public.students s on s.id = sg.student_id
          where sg.guardian_id = p_guardian_id
            and (
              (s.academic_level_id is not null and m.scope -> 'academicLevelIds' ? s.academic_level_id::text)
              or (s.department_id is not null and m.scope -> 'departmentIds' ? s.department_id::text)
            )
        )
      )
  ) then
    raise exception 'GUARDIAN_INVITATION_FORBIDDEN';
  end if;

  select *
  into v_guardian_role_template
  from public.role_templates
  where slug = 'parent_guardian'
    and template_scope = 'tenant'
    and is_assignable = true;

  if not found then
    raise exception 'GUARDIAN_INVITATION_ROLE_NOT_FOUND';
  end if;

  perform pg_advisory_xact_lock(hashtext('claim_guardian_invitation:' || v_email));

  select *
  into v_existing_account
  from public.guardian_accounts
  where guardian_id = p_guardian_id
  for update;

  if found then
    select *
    into v_membership
    from public.memberships
    where id = v_existing_account.membership_id
      and tenant_id = p_tenant_id
      and deleted_at is null
    for update;

    if not found then
      raise exception 'GUARDIAN_INVITATION_TARGET_UNAVAILABLE';
    end if;

    select *
    into v_profile
    from public.user_profiles
    where id = v_existing_account.user_profile_id
      and deleted_at is null
    for update;

    if not found then
      raise exception 'GUARDIAN_INVITATION_TARGET_UNAVAILABLE';
    end if;
  else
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
      raise exception 'GUARDIAN_INVITATION_PROFILE_UNAVAILABLE';
    end if;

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
        v_guardian_role_template.id,
        v_email,
        '{}'::jsonb
      )
      returning * into v_membership;
    end if;

    insert into public.guardian_accounts (
      tenant_id,
      guardian_id,
      user_profile_id,
      membership_id
    )
    values (
      p_tenant_id,
      p_guardian_id,
      v_profile.id,
      v_membership.id
    );
  end if;

  if v_membership.status <> 'invited' then
    raise exception 'GUARDIAN_INVITATION_NOT_RETRYABLE';
  end if;

  if v_membership.role_template_id is distinct from v_guardian_role_template.id then
    raise exception 'GUARDIAN_INVITATION_INVALID_ROLE';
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

  -- No cooldown window - see this migration's header comment.
  if v_membership.invitation_status = 'accepted' then
    raise exception 'GUARDIAN_INVITATION_NOT_RETRYABLE';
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
    invitation_email = coalesce(public.memberships.invitation_email, lower(v_profile.email), v_email),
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
  where id = v_membership.id
  returning * into v_membership;

  return query
  select
    v_membership.id,
    v_profile.id,
    coalesce(v_membership.invitation_email, lower(v_profile.email), v_email),
    coalesce(v_profile.display_name, v_display_name, v_email),
    v_profile.auth_user_id,
    v_previous_status,
    v_attempt_id,
    v_attempt_number,
    v_attempted_at;
end;
$$;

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

  -- No cooldown window - see this migration's header comment.
  if v_membership.invitation_status = 'accepted' then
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
