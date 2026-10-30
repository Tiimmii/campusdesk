-- Epic 4, Story 4.8 (s7-3): Optional student accounts and bulk student import.
--
-- This migration is deliberately additive. It does not edit 000018's
-- authenticated student-record RPCs and does not reuse 000022's staff
-- invitation RPCs: a student account is tied to an existing students row and
-- authorized through records.student.manage plus student scope, not through
-- membership.manage or a staff-eligible role template.
--
-- The Inngest bulk-import function receives student_account_requirement and
-- active academic placement option snapshots from the authenticated Server
-- Action that queues the job. That avoids direct service-role reads of
-- tenants/academic_levels/departments in application code; service-role work
-- here is kept behind narrow RPCs.

create table public.student_accounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  user_profile_id uuid not null references public.user_profiles(id) on delete restrict,
  membership_id uuid not null references public.memberships(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint student_accounts_student_id_key unique (student_id)
);

create index idx_student_accounts_tenant_id on public.student_accounts (tenant_id);
create index idx_student_accounts_user_profile_id on public.student_accounts (user_profile_id);
create index idx_student_accounts_membership_id on public.student_accounts (membership_id);

alter table public.student_accounts enable row level security;

create policy student_accounts_select_permitted
on public.student_accounts for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'records')
  and public.has_tenant_permission(tenant_id, 'records.student.manage')
);

create table public.student_bulk_imports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  initiated_by_profile_id uuid not null references public.user_profiles(id) on delete restrict,
  file_path text not null,
  file_name text not null,
  status text not null default 'queued' check (status in ('queued', 'processing', 'completed', 'failed')),
  total_rows integer not null check (total_rows >= 0),
  created_count integer not null default 0,
  accounts_created_count integer not null default 0,
  skipped_count integer not null default 0,
  failed_count integer not null default 0,
  row_results jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create trigger student_bulk_imports_set_updated_at
before update on public.student_bulk_imports
for each row execute function public.set_updated_at();

alter table public.student_bulk_imports enable row level security;

create policy student_bulk_imports_select_permitted
on public.student_bulk_imports for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'records')
  and public.has_tenant_permission(tenant_id, 'records.student.manage')
);

-- ---------------------------------------------------------------------------
-- claim_student_invitation_attempt - service_role-only. Finds or creates the
-- student portal profile/membership and links it to exactly one student.
-- ---------------------------------------------------------------------------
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

create or replace function public.finalize_student_invitation_attempt(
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

-- ---------------------------------------------------------------------------
-- create_student_record_for_import - service_role-only sibling of
-- create_student_record. It repeats the short validation/insert/audit body so
-- the already-shipped authenticated RPC in 000018 stays untouched.
-- ---------------------------------------------------------------------------
create or replace function public.create_student_record_for_import(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_actor_profile_id uuid,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_first_name text;
  v_last_name text;
  v_admission_number text;
  v_date_of_birth date;
  v_academic_level_id uuid;
  v_department_id uuid;
  v_status text;
  v_id uuid;
begin
  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_tenant.id is null then
    raise exception 'STUDENT_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'STUDENT_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STUDENT_RECORD_TENANT_NOT_ACTIVE';
  end if;

  select mo.id
  into v_module_id
  from public.tenant_modules tm
  join public.modules mo on mo.id = tm.module_id
  where tm.tenant_id = p_tenant_id
    and mo.slug = 'records'
    and mo.is_active = true
    and tm.status in ('active', 'trial');

  if v_module_id is null then
    raise exception 'STUDENT_RECORD_MODULE_DISABLED';
  end if;

  v_first_name := nullif(trim(p_payload->>'first_name'), '');
  v_last_name := nullif(trim(p_payload->>'last_name'), '');
  v_admission_number := nullif(trim(p_payload->>'admission_number'), '');
  v_date_of_birth := public.student_payload_date(p_payload, 'date_of_birth');
  v_academic_level_id := public.student_payload_uuid(p_payload, 'academic_level_id');
  v_department_id := public.student_payload_uuid(p_payload, 'department_id');
  v_status := coalesce(nullif(trim(p_payload->>'status'), ''), 'active');

  if v_first_name is null or v_last_name is null then
    raise exception 'STUDENT_RECORD_INVALID_PAYLOAD';
  end if;

  if v_status not in ('active', 'inactive', 'graduated', 'withdrawn') then
    raise exception 'STUDENT_RECORD_INVALID_PAYLOAD';
  end if;

  if not public.student_placement_is_valid(p_tenant_id, v_academic_level_id, v_department_id) then
    raise exception 'STUDENT_RECORD_INVALID_PLACEMENT';
  end if;

  select m.id, m.scope
  into v_membership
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
        v_academic_level_id is not null
        and m.scope -> 'academicLevelIds' ? v_academic_level_id::text
      )
      or (
        v_department_id is not null
        and m.scope -> 'departmentIds' ? v_department_id::text
      )
      or (
        v_academic_level_id is null
        and v_department_id is null
      )
    )
  limit 1;

  if v_membership.id is null then
    raise exception 'STUDENT_RECORD_FORBIDDEN';
  end if;

  begin
    insert into public.students (
      tenant_id,
      admission_number,
      first_name,
      last_name,
      date_of_birth,
      gender,
      academic_level_id,
      department_id,
      status
    )
    values (
      p_tenant_id,
      v_admission_number,
      v_first_name,
      v_last_name,
      v_date_of_birth,
      nullif(trim(p_payload->>'gender'), ''),
      v_academic_level_id,
      v_department_id,
      v_status
    )
    returning id into v_id;
  exception
    when unique_violation then
      raise exception 'STUDENT_RECORD_DUPLICATE_ADMISSION_NUMBER';
    when data_exception then
      raise exception 'STUDENT_RECORD_INVALID_PAYLOAD';
  end;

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
    p_tenant_id,
    p_actor_profile_id,
    null,
    v_membership.id,
    v_module_id,
    'records.student.created',
    'student',
    v_id,
    'success',
    'system',
    null,
    p_payload,
    jsonb_build_object(
      'description', 'Student record was created by the student bulk-import RPC.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.',
      'source', 'student_bulk_import'
    )
  );

  return query select v_id;
end;
$$;

create or replace function public.create_student_bulk_import_job(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_file_path text,
  p_file_name text,
  p_total_rows integer
)
returns table (id uuid, student_account_requirement text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_actor_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_id uuid;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STUDENT_BULK_IMPORT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_tenant.id is null then
    raise exception 'STUDENT_BULK_IMPORT_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'STUDENT_BULK_IMPORT_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STUDENT_BULK_IMPORT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'records') then
    raise exception 'STUDENT_BULK_IMPORT_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.student.manage') then
    raise exception 'STUDENT_BULK_IMPORT_FORBIDDEN';
  end if;

  if p_total_rows < 0 then
    raise exception 'STUDENT_BULK_IMPORT_INVALID_ROW_COUNT';
  end if;

  insert into public.student_bulk_imports (
    tenant_id,
    initiated_by_profile_id,
    file_path,
    file_name,
    total_rows
  )
  values (
    p_tenant_id,
    v_actor_profile_id,
    p_file_path,
    p_file_name,
    p_total_rows
  )
  returning student_bulk_imports.id into v_id;

  select m.id, m.scope
  into v_actor_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_module_id
  from public.modules mo
  where mo.slug = 'records';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_actor_membership.id, v_module_id,
    'records.student_bulk_import.started', 'student', v_id, 'pending', 'server_action',
    null,
    jsonb_build_object('status', 'queued', 'totalRows', p_total_rows),
    jsonb_build_object(
      'description', 'A student bulk-import job was queued.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.',
      'fileName', p_file_name
    )
  );

  return query select v_id, v_tenant.student_account_requirement;
end;
$$;

create or replace function public.complete_student_bulk_import_job(
  p_import_id uuid,
  p_status text,
  p_total_rows integer,
  p_created_count integer,
  p_accounts_created_count integer,
  p_skipped_count integer,
  p_failed_count integer,
  p_row_results jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_import public.student_bulk_imports%rowtype;
  v_module_id uuid;
begin
  if p_status not in ('completed', 'failed') then
    raise exception 'STUDENT_BULK_IMPORT_COMPLETE_INVALID_STATUS';
  end if;

  if p_total_rows < 0 then
    raise exception 'STUDENT_BULK_IMPORT_INVALID_ROW_COUNT';
  end if;

  select *
  into v_import
  from public.student_bulk_imports
  where id = p_import_id
  for update;

  if v_import.id is null then
    raise exception 'STUDENT_BULK_IMPORT_NOT_FOUND';
  end if;

  if v_import.status in ('completed', 'failed') then
    raise exception 'STUDENT_BULK_IMPORT_ALREADY_COMPLETE';
  end if;

  update public.student_bulk_imports
  set
    status = p_status,
    total_rows = p_total_rows,
    created_count = p_created_count,
    accounts_created_count = p_accounts_created_count,
    skipped_count = p_skipped_count,
    failed_count = p_failed_count,
    row_results = coalesce(p_row_results, '[]'::jsonb),
    completed_at = now()
  where id = p_import_id;

  select mo.id
  into v_module_id
  from public.modules mo
  where mo.slug = 'records';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    v_import.tenant_id, v_import.initiated_by_profile_id, null, null, v_module_id,
    'records.student_bulk_import.completed', 'student', p_import_id,
    case when p_status = 'completed' then 'success' else 'failure' end,
    'system',
    jsonb_build_object('status', v_import.status),
    jsonb_build_object(
      'status', p_status,
      'totalRows', p_total_rows,
      'createdCount', p_created_count,
      'accountsCreatedCount', p_accounts_created_count,
      'skippedCount', p_skipped_count,
      'failedCount', p_failed_count
    ),
    jsonb_build_object(
      'description', 'A student bulk-import job finished processing.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select p_import_id;
end;
$$;

comment on function public.claim_student_invitation_attempt(uuid, uuid, uuid, text, text)
is 'Claims one retryable student account invitation attempt after records.student.manage and student-scope authorization, finding-or-creating the student portal profile/membership and linking it to the student.';

comment on function public.finalize_student_invitation_attempt(uuid, uuid, text, text, uuid, text)
is 'Finalizes a claimed student account Supabase Auth delivery attempt without allowing stale attempts to overwrite newer state.';

comment on function public.create_student_record_for_import(uuid, text, uuid, jsonb)
is 'Creates a student record from the trusted bulk-import worker using an explicit actor profile id, leaving the authenticated create_student_record RPC untouched.';

comment on function public.create_student_bulk_import_job(uuid, text, text, text, integer)
is 'Queues a student bulk-import job after server-side records.student.manage authorization and returns the tenant student account requirement snapshot for the worker payload.';

comment on function public.complete_student_bulk_import_job(uuid, text, integer, integer, integer, integer, integer, jsonb)
is 'Records a student bulk-import job''s final per-row outcome summary. Called by the Inngest function that performed the actual row processing, never by an end-user session.';

revoke execute on function public.claim_student_invitation_attempt(uuid, uuid, uuid, text, text)
from public;
revoke execute on function public.claim_student_invitation_attempt(uuid, uuid, uuid, text, text)
from anon;
revoke execute on function public.claim_student_invitation_attempt(uuid, uuid, uuid, text, text)
from authenticated;
grant execute on function public.claim_student_invitation_attempt(uuid, uuid, uuid, text, text)
to service_role;

revoke execute on function public.finalize_student_invitation_attempt(uuid, uuid, text, text, uuid, text)
from public;
revoke execute on function public.finalize_student_invitation_attempt(uuid, uuid, text, text, uuid, text)
from anon;
revoke execute on function public.finalize_student_invitation_attempt(uuid, uuid, text, text, uuid, text)
from authenticated;
grant execute on function public.finalize_student_invitation_attempt(uuid, uuid, text, text, uuid, text)
to service_role;

revoke execute on function public.create_student_record_for_import(uuid, text, uuid, jsonb)
from public;
revoke execute on function public.create_student_record_for_import(uuid, text, uuid, jsonb)
from anon;
revoke execute on function public.create_student_record_for_import(uuid, text, uuid, jsonb)
from authenticated;
grant execute on function public.create_student_record_for_import(uuid, text, uuid, jsonb)
to service_role;

revoke execute on function public.create_student_bulk_import_job(uuid, text, text, text, integer) from public, anon;
grant execute on function public.create_student_bulk_import_job(uuid, text, text, text, integer) to authenticated;

revoke execute on function public.complete_student_bulk_import_job(uuid, text, integer, integer, integer, integer, integer, jsonb)
from public;
revoke execute on function public.complete_student_bulk_import_job(uuid, text, integer, integer, integer, integer, integer, jsonb)
from anon;
revoke execute on function public.complete_student_bulk_import_job(uuid, text, integer, integer, integer, integer, integer, jsonb)
from authenticated;
grant execute on function public.complete_student_bulk_import_job(uuid, text, integer, integer, integer, integer, integer, jsonb)
to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'student-imports',
  'student-imports',
  false,
  5242880,
  '{application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv}'
)
on conflict (id) do nothing;

create policy student_imports_select_permitted
on storage.objects for select
to authenticated
using (
  bucket_id = 'student-imports'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'records.student.manage'
  )
);

create policy student_imports_insert_permitted
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'student-imports'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'records.student.manage'
  )
);
