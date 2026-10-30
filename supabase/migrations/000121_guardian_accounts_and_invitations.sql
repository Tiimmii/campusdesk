-- Epic 13, Story s13-5b: Parent/guardian accounts and dashboard.
--
-- Mirrors the student account system (000024/000027/000073/000075) almost
-- exactly, substituting guardians for students throughout. Two structural
-- differences from the student pattern, both already resolved in the story:
--
-- 1. guardians.email is nullable (unlike students, which has no equivalent
--    concept) - claim_guardian_invitation_attempt still requires a non-null
--    p_email argument (same validation as the student RPC), so the
--    TypeScript layer is responsible for never calling it when the guardian
--    record has no email on file. This mirrors resolveStudentAccountDecision
--    - the account-email validity gate lives in the Server Action, not here.
-- 2. A guardian's scope is derived from ITS LINKED STUDENTS
--    (student_guardians), not from columns on the guardian row itself -
--    exactly like has_guardian_scope (000019) already established. Every
--    guardian-scoped RPC below reuses that same three-branch shape
--    (unrestricted actor, OR no links exist yet, OR at least one linked
--    student falls within the actor's scope) rather than a flat
--    academic_level_id/department_id pair.
--
-- p_provider_error_detail is included on finalize_guardian_invitation_attempt
-- from day one (unlike the student/staff versions, which needed a follow-up
-- migration, 000027, to add it via DROP FUNCTION - see that migration's own
-- header for why CREATE OR REPLACE alone would have created a stray
-- overload instead of extending the signature).

-- ---------------------------------------------------------------------------
-- 1. guardian_accounts - mirrors student_accounts exactly.
-- ---------------------------------------------------------------------------

create table public.guardian_accounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  guardian_id uuid not null references public.guardians(id) on delete cascade,
  user_profile_id uuid not null references public.user_profiles(id) on delete restrict,
  membership_id uuid not null references public.memberships(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint guardian_accounts_guardian_id_key unique (guardian_id)
);

create index idx_guardian_accounts_tenant_id on public.guardian_accounts (tenant_id);
create index idx_guardian_accounts_user_profile_id on public.guardian_accounts (user_profile_id);
create index idx_guardian_accounts_membership_id on public.guardian_accounts (membership_id);

alter table public.guardian_accounts enable row level security;

create policy guardian_accounts_select_permitted
on public.guardian_accounts for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'records')
  and public.has_tenant_permission(tenant_id, 'records.guardian.manage')
);

-- ---------------------------------------------------------------------------
-- 2. claim_guardian_invitation_attempt / finalize_guardian_invitation_attempt
-- - service_role-only, mirrors claim_student_invitation_attempt /
-- finalize_student_invitation_attempt (as amended by 000027) exactly.
-- ---------------------------------------------------------------------------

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

create or replace function public.finalize_guardian_invitation_attempt(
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
    raise exception 'GUARDIAN_INVITATION_FINALIZE_INVALID';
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
    raise exception 'GUARDIAN_INVITATION_TARGET_UNAVAILABLE';
  end if;

  if (v_membership.metadata -> 'invitationDelivery' ->> 'lastOutcome') is distinct from 'claimed' then
    raise exception 'GUARDIAN_INVITATION_TARGET_UNAVAILABLE';
  end if;

  begin
    v_recorded_attempt_id :=
      (v_membership.metadata -> 'invitationDelivery' ->> 'attemptId')::uuid;
  exception
    when invalid_text_representation then
      raise exception 'GUARDIAN_INVITATION_ATTEMPT_STALE';
  end;

  if v_recorded_attempt_id is distinct from p_attempt_id then
    raise exception 'GUARDIAN_INVITATION_ATTEMPT_STALE';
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
    raise exception 'GUARDIAN_INVITATION_TARGET_UNAVAILABLE';
  end if;

  if p_auth_user_id is not null then
    if v_profile.auth_user_id is not null
      and v_profile.auth_user_id is distinct from p_auth_user_id then
      raise exception 'GUARDIAN_INVITATION_AUTH_USER_CONFLICT';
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

comment on function public.claim_guardian_invitation_attempt(uuid, uuid, uuid, text, text)
is 'Claims one retryable guardian account invitation attempt after records.guardian.manage and guardian-scope authorization, finding-or-creating the guardian portal profile/membership and linking it to the guardian.';

comment on function public.finalize_guardian_invitation_attempt(uuid, uuid, text, text, uuid, text, text)
is 'Finalizes a claimed guardian account Supabase Auth delivery attempt without allowing stale attempts to overwrite newer state. Stores the raw provider error detail (truncated) for failed/unknown outcomes so a repeat failure is diagnosable from stored data.';

revoke execute on function public.claim_guardian_invitation_attempt(uuid, uuid, uuid, text, text)
from public, anon, authenticated;
grant execute on function public.claim_guardian_invitation_attempt(uuid, uuid, uuid, text, text)
to service_role;

revoke execute on function public.finalize_guardian_invitation_attempt(uuid, uuid, text, text, uuid, text, text)
from public, anon, authenticated;
grant execute on function public.finalize_guardian_invitation_attempt(uuid, uuid, text, text, uuid, text, text)
to service_role;

-- ---------------------------------------------------------------------------
-- 3. has_guardian_account_management_scope - mirrors has_account_management_
-- scope (000073), but through the student_guardians join like
-- has_guardian_scope, checking identity.account.manage instead of
-- records.guardian.manage.
-- ---------------------------------------------------------------------------

create or replace function public.has_guardian_account_management_scope(
  target_tenant_id uuid,
  target_guardian_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.memberships m
    join public.user_profiles up on up.id = m.user_profile_id
    join public.role_templates rt on rt.id = m.role_template_id
    where m.tenant_id = target_tenant_id
      and up.auth_user_id = auth.uid()
      and up.status = 'active'
      and up.deleted_at is null
      and m.status = 'active'
      and m.deleted_at is null
      and (
        m.scope = '"*"'::jsonb
        or m.scope -> 'academicLevelIds' = 'true'::jsonb
        or m.scope -> 'departmentIds' = 'true'::jsonb
        or m.scope ->> 'academicLevelIds' = '*'
        or m.scope ->> 'departmentIds' = '*'
        or (
          m.scope -> 'academicLevelIds' is null
          and m.scope -> 'departmentIds' is null
          and exists (
            select 1
            from public.role_template_permissions rtp
            join public.permissions p on p.id = rtp.permission_id
            where rtp.role_template_id = rt.id
              and p.code = 'identity.account.manage'
              and rtp.granted = true
          )
        )
        or (
          not exists (
            select 1 from public.student_guardians sg where sg.guardian_id = target_guardian_id
          )
          and exists (
            select 1
            from public.role_template_permissions rtp
            join public.permissions p on p.id = rtp.permission_id
            where rtp.role_template_id = rt.id
              and p.code = 'identity.account.manage'
              and rtp.granted = true
          )
        )
        or exists (
          select 1
          from public.student_guardians sg
          join public.students s on s.id = sg.student_id
          where sg.guardian_id = target_guardian_id
            and (
              (s.academic_level_id is not null and m.scope -> 'academicLevelIds' ? s.academic_level_id::text)
              or (s.department_id is not null and m.scope -> 'departmentIds' ? s.department_id::text)
            )
        )
      )
  )
$$;

comment on function public.has_guardian_account_management_scope(uuid, uuid)
is 'Stable RLS helper: mirrors has_guardian_scope through the student_guardians join, substituting identity.account.manage for records.guardian.manage - used by the guardian account-management RPCs below.';

-- ---------------------------------------------------------------------------
-- 4. Guardian account management RPCs - mirror the student RPCs (000073)
-- exactly, keyed by guardian_id, using has_guardian_account_management_scope
-- instead of has_account_management_scope.
-- ---------------------------------------------------------------------------

create or replace function public.resolve_guardian_account_for_management(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_guardian_id uuid
)
returns table (user_profile_id uuid, auth_user_id uuid, email text, display_name text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_guardian public.guardians%rowtype;
  v_account public.guardian_accounts%rowtype;
  v_profile public.user_profiles%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ACCOUNT_MANAGEMENT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status = 'suspended' then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_SUSPENDED';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'identity.account.manage') then
    raise exception 'ACCOUNT_MANAGEMENT_FORBIDDEN';
  end if;

  select *
  into v_guardian
  from public.guardians g
  where g.id = p_guardian_id and g.tenant_id = p_tenant_id;

  if v_guardian.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_GUARDIAN_NOT_FOUND';
  end if;

  if not public.has_guardian_account_management_scope(p_tenant_id, p_guardian_id) then
    raise exception 'ACCOUNT_MANAGEMENT_SCOPE_DENIED';
  end if;

  select *
  into v_account
  from public.guardian_accounts ga
  where ga.guardian_id = p_guardian_id and ga.tenant_id = p_tenant_id;

  if v_account.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_NO_ACCOUNT';
  end if;

  if v_account.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  select *
  into v_profile
  from public.user_profiles up
  where up.id = v_account.user_profile_id;

  if v_profile.auth_user_id is null then
    raise exception 'ACCOUNT_MANAGEMENT_AUTH_USER_MISSING';
  end if;

  return query select v_profile.id, v_profile.auth_user_id, v_profile.email, v_profile.display_name;
end;
$$;

create or replace function public.confirm_guardian_account_email_change(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_guardian_id uuid,
  p_new_email text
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
  v_guardian public.guardians%rowtype;
  v_account public.guardian_accounts%rowtype;
  v_new_email text := lower(trim(p_new_email));
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ACCOUNT_MANAGEMENT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status = 'suspended' then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_SUSPENDED';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'identity.account.manage') then
    raise exception 'ACCOUNT_MANAGEMENT_FORBIDDEN';
  end if;

  if v_new_email = '' or v_new_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'ACCOUNT_MANAGEMENT_INVALID_EMAIL';
  end if;

  select *
  into v_guardian
  from public.guardians g
  where g.id = p_guardian_id and g.tenant_id = p_tenant_id;

  if v_guardian.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_GUARDIAN_NOT_FOUND';
  end if;

  if not public.has_guardian_account_management_scope(p_tenant_id, p_guardian_id) then
    raise exception 'ACCOUNT_MANAGEMENT_SCOPE_DENIED';
  end if;

  select *
  into v_account
  from public.guardian_accounts ga
  where ga.guardian_id = p_guardian_id and ga.tenant_id = p_tenant_id
  for update;

  if v_account.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_NO_ACCOUNT';
  end if;

  if v_account.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  update public.user_profiles
  set email = v_new_email
  where id = v_account.user_profile_id;

  update public.memberships
  set invitation_email = v_new_email
  where id = v_account.membership_id;

  return query select v_account.user_profile_id;
end;
$$;

create or replace function public.revoke_guardian_account_access(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_guardian_id uuid
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_actor_membership record;
  v_tenant public.tenants%rowtype;
  v_guardian public.guardians%rowtype;
  v_account public.guardian_accounts%rowtype;
  v_module_id uuid;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ACCOUNT_MANAGEMENT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status = 'suspended' then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_SUSPENDED';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'identity.account.manage') then
    raise exception 'ACCOUNT_MANAGEMENT_FORBIDDEN';
  end if;

  select *
  into v_guardian
  from public.guardians g
  where g.id = p_guardian_id and g.tenant_id = p_tenant_id;

  if v_guardian.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_GUARDIAN_NOT_FOUND';
  end if;

  if not public.has_guardian_account_management_scope(p_tenant_id, p_guardian_id) then
    raise exception 'ACCOUNT_MANAGEMENT_SCOPE_DENIED';
  end if;

  select *
  into v_account
  from public.guardian_accounts ga
  where ga.guardian_id = p_guardian_id and ga.tenant_id = p_tenant_id
  for update;

  if v_account.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_NO_ACCOUNT';
  end if;

  if v_account.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  update public.user_profiles
  set status = 'disabled'
  where id = v_account.user_profile_id;

  update public.memberships
  set status = 'revoked'
  where id = v_account.membership_id;

  select m.id
  into v_actor_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_module_id
  from public.tenant_modules tm
  join public.modules mo on mo.id = tm.module_id
  where tm.tenant_id = p_tenant_id
    and mo.slug = 'records'
    and mo.is_active = true
    and tm.status in ('active', 'trial');

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_actor_membership.id, v_module_id,
    'identity.account.access_revoked', 'guardian', p_guardian_id, 'success', 'server_action',
    jsonb_build_object('status', 'active'),
    jsonb_build_object('status', 'disabled'),
    jsonb_build_object('description', 'Guardian account access was revoked through the identity RPC.')
  );

  return query select v_account.user_profile_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Guardian account removal - mirrors 000075's student pair exactly,
-- gated to tenants whose parent_account_requirement is 'optional'.
-- ---------------------------------------------------------------------------

create or replace function public.resolve_guardian_account_for_removal(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_guardian_id uuid
)
returns table (auth_user_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_guardian public.guardians%rowtype;
  v_account public.guardian_accounts%rowtype;
  v_profile public.user_profiles%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ACCOUNT_MANAGEMENT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status = 'suspended' then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_SUSPENDED';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'identity.account.manage') then
    raise exception 'ACCOUNT_MANAGEMENT_FORBIDDEN';
  end if;

  if v_tenant.parent_account_requirement <> 'optional' then
    raise exception 'ACCOUNT_REMOVAL_NOT_OPTIONAL';
  end if;

  select *
  into v_guardian
  from public.guardians g
  where g.id = p_guardian_id and g.tenant_id = p_tenant_id;

  if v_guardian.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_GUARDIAN_NOT_FOUND';
  end if;

  if not public.has_guardian_account_management_scope(p_tenant_id, p_guardian_id) then
    raise exception 'ACCOUNT_MANAGEMENT_SCOPE_DENIED';
  end if;

  select *
  into v_account
  from public.guardian_accounts ga
  where ga.guardian_id = p_guardian_id and ga.tenant_id = p_tenant_id;

  if v_account.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_NO_ACCOUNT';
  end if;

  if v_account.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  select *
  into v_profile
  from public.user_profiles up
  where up.id = v_account.user_profile_id;

  return query select v_profile.auth_user_id;
end;
$$;

create or replace function public.finalize_guardian_account_removal(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_guardian_id uuid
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
  v_guardian public.guardians%rowtype;
  v_account public.guardian_accounts%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ACCOUNT_MANAGEMENT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status = 'suspended' then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_SUSPENDED';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'identity.account.manage') then
    raise exception 'ACCOUNT_MANAGEMENT_FORBIDDEN';
  end if;

  if v_tenant.parent_account_requirement <> 'optional' then
    raise exception 'ACCOUNT_REMOVAL_NOT_OPTIONAL';
  end if;

  select *
  into v_guardian
  from public.guardians g
  where g.id = p_guardian_id and g.tenant_id = p_tenant_id;

  if v_guardian.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_GUARDIAN_NOT_FOUND';
  end if;

  if not public.has_guardian_account_management_scope(p_tenant_id, p_guardian_id) then
    raise exception 'ACCOUNT_MANAGEMENT_SCOPE_DENIED';
  end if;

  select *
  into v_account
  from public.guardian_accounts ga
  where ga.guardian_id = p_guardian_id and ga.tenant_id = p_tenant_id
  for update;

  if v_account.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_NO_ACCOUNT';
  end if;

  if v_account.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  delete from public.guardian_accounts where id = v_account.id;
  delete from public.user_profiles where id = v_account.user_profile_id;

  return query select p_guardian_id;
end;
$$;

revoke all on function public.resolve_guardian_account_for_management(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.resolve_guardian_account_for_management(uuid, text, uuid) to authenticated;
revoke all on function public.confirm_guardian_account_email_change(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.confirm_guardian_account_email_change(uuid, text, uuid, text) to authenticated;
revoke all on function public.revoke_guardian_account_access(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.revoke_guardian_account_access(uuid, text, uuid) to authenticated;
revoke all on function public.resolve_guardian_account_for_removal(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.resolve_guardian_account_for_removal(uuid, text, uuid) to authenticated;
revoke all on function public.finalize_guardian_account_removal(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.finalize_guardian_account_removal(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. activate_initial_admin_membership - parent_guardian no longer has zero
-- account/invite mechanism (see this migration's own claim/finalize pair
-- above), so the exclusion carried over from 000111 no longer applies.
-- Byte-for-byte the same function otherwise.
-- ---------------------------------------------------------------------------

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
is 'Activates the sole invited profile/membership linked to the currently authenticated Auth user (auth.uid()). Returns outcome=''not_invited'' as a no-op for any non-invited caller (ordinary password recovery), so this RPC is safe to call unconditionally after any password update. parent_guardian is no longer excluded (000121) now that claim/finalize_guardian_invitation_attempt gives it a real invitation path.';
