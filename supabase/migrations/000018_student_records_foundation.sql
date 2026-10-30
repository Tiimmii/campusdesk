-- S6.2 (Epic 4, Story 4.1): Manage student records.
--
-- First entity in the "records" domain (previously seeded as a placeholder
-- module: 'Student, staff, guardian, prospect, and academic records domain
-- placeholder.', is_future_domain=true). This migration turns it into a real,
-- active domain and establishes the pattern every later record-domain story
-- (parent/guardian, staff, prospect) will follow:
--   1. A tenant-owned students table referencing the already-built academic
--      structure (academic_levels, departments) - "classes" is aliased to
--      academic_levels, mirroring s4-2's courses->subjects alias, not a new
--      table.
--   2. A brand-new scope dimension: unlike academic-structure (tenant-wide
--      read/manage), students are additionally gated by assigned academic
--      scope (memberships.scope, already present but unused everywhere until
--      now) so a teacher/HOD only sees students in their assigned levels or
--      departments. has_student_scope() is a new RLS helper alongside the
--      existing has_tenant_permission().
--   3. Per the Write-Pattern Policy, this is an audited mutation from day
--      one: writes go through security definer RPCs (create/update/archive)
--      with the audit insert in the same transaction - the mistake s4-2 made
--      with academic-structure (direct writes + separate audit call, fixed
--      retroactively in s6-support) is not repeated here. Because 000012's
--      default-privilege policy already makes new tables SELECT-only for
--      authenticated, no direct INSERT/UPDATE grant is ever added and no
--      follow-up "revoke the emergency grant" migration is needed.

create table public.students (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  admission_number text,
  first_name text not null,
  last_name text not null,
  date_of_birth date,
  gender text,
  academic_level_id uuid references public.academic_levels(id) on delete set null,
  department_id uuid references public.departments(id) on delete set null,
  status text not null default 'active'
    check (status in ('active', 'inactive', 'graduated', 'withdrawn', 'archived')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint students_tenant_admission_number_key unique (tenant_id, admission_number)
);

create index idx_students_tenant_status on public.students (tenant_id, status);
create index idx_students_tenant_academic_level on public.students (tenant_id, academic_level_id);
create index idx_students_tenant_department on public.students (tenant_id, department_id);

create trigger students_set_updated_at
before update on public.students
for each row execute function public.set_updated_at();

alter table public.students enable row level security;

create or replace function public.has_active_tenant_module(
  target_tenant_id uuid,
  target_module_slug text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.tenant_modules tm
    join public.modules mo on mo.id = tm.module_id
    where tm.tenant_id = target_tenant_id
      and mo.slug = target_module_slug
      and mo.is_active = true
      and tm.status in ('active', 'trial')
  )
$$;

comment on function public.has_active_tenant_module(uuid, text)
is 'Stable RLS/RPC helper: true when a tenant has the requested active/trial module enabled.';

create or replace function public.student_payload_uuid(
  p_payload jsonb,
  p_key text
)
returns uuid
language plpgsql
stable
set search_path = public
as $$
declare
  v_raw text := nullif(trim(p_payload->>p_key), '');
begin
  if v_raw is null then
    return null;
  end if;

  begin
    return v_raw::uuid;
  exception
    when invalid_text_representation then
      raise exception 'STUDENT_RECORD_INVALID_PAYLOAD';
  end;
end;
$$;

create or replace function public.student_payload_date(
  p_payload jsonb,
  p_key text
)
returns date
language plpgsql
stable
set search_path = public
as $$
declare
  v_raw text := nullif(trim(p_payload->>p_key), '');
begin
  if v_raw is null then
    return null;
  end if;

  begin
    return v_raw::date;
  exception
    when datetime_field_overflow or invalid_datetime_format then
      raise exception 'STUDENT_RECORD_INVALID_PAYLOAD';
  end;
end;
$$;

create or replace function public.student_placement_is_valid(
  target_tenant_id uuid,
  target_academic_level_id uuid,
  target_department_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (
    target_academic_level_id is null
    or exists (
      select 1
      from public.academic_levels al
      where al.id = target_academic_level_id
        and al.tenant_id = target_tenant_id
        and al.status = 'active'
    )
  )
  and (
    target_department_id is null
    or exists (
      select 1
      from public.departments d
      where d.id = target_department_id
        and d.tenant_id = target_tenant_id
        and d.status = 'active'
    )
  )
$$;

comment on function public.student_placement_is_valid(uuid, uuid, uuid)
is 'Validates that optional student academic placement rows belong to the same tenant and are active.';

-- New scope dimension alongside the existing has_tenant_permission(): an
-- actor's memberships.scope jsonb (already on the table, unused everywhere
-- until now) may carry {"academicLevelIds": [...], "departmentIds": [...]}.
-- Absent/empty scope keys mean unrestricted only for roles that also hold
-- records.student.manage (school_administrator / ict_administrator). A
-- populated scope array restricts visibility to exactly those
-- levels/departments, and an explicit "*" or true scope grants all rows.
create or replace function public.has_student_scope(
  target_tenant_id uuid,
  target_academic_level_id uuid,
  target_department_id uuid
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
              and p.code = 'records.student.manage'
              and rtp.granted = true
          )
        )
        or (
          target_academic_level_id is not null
          and m.scope -> 'academicLevelIds' ? target_academic_level_id::text
        )
        or (
          target_department_id is not null
          and m.scope -> 'departmentIds' ? target_department_id::text
        )
        or (
          target_academic_level_id is null
          and target_department_id is null
          and exists (
            select 1
            from public.role_template_permissions rtp
            join public.permissions p on p.id = rtp.permission_id
            where rtp.role_template_id = rt.id
              and p.code = 'records.student.manage'
              and rtp.granted = true
          )
        )
      )
  )
$$;

comment on function public.has_student_scope(uuid, uuid, uuid)
is 'Stable RLS helper: true if the authenticated actor''s membership scope for target_tenant_id is unrestricted (no academicLevelIds/departmentIds populated) or explicitly includes the target student''s academic_level_id or department_id. An unplaced student (both target ids null) is visible/manageable to any actor holding records.student.manage regardless of scope restriction, since there is no placement to be out of scope of. Used alongside has_tenant_permission() for row-level student visibility - the first scope-restricted (not just tenant-restricted) RLS policy in this codebase.';

create policy students_select_permitted
on public.students for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'records')
  and public.has_tenant_permission(tenant_id, 'records.student.read')
  and public.has_student_scope(tenant_id, academic_level_id, department_id)
);

-- No INSERT/UPDATE RLS policies: all writes are RPC-mediated (see below) and
-- no direct DML grant is ever issued, so a base-grant-gated policy would
-- never be reachable. DELETE is never used - status moves to 'archived'.

-- Permission catalog additions (mirrors 000008's convention for a fresh
-- domain module; upserted here so a migration replay seeds them without
-- depending on seed re-run order).
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('records.student.read', 'records', 'student', 'read', 'Read tenant student records within assigned scope.', 'standard'),
    ('records.student.manage', 'records', 'student', 'manage', 'Create, update, and archive tenant student records.', 'sensitive')
)
insert into public.permissions (code, module_id, area, action, description, sensitivity)
select pr.code, m.id, pr.area, pr.action, pr.description, pr.sensitivity
from permission_rows pr
join public.modules m on m.slug = pr.module_slug
on conflict (code) do update
set module_id = excluded.module_id,
    area = excluded.area,
    action = excluded.action,
    description = excluded.description,
    sensitivity = excluded.sensitivity,
    updated_at = now();

with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'records.student.read', true),
    ('school_administrator', 'records.student.manage', true),
    ('ict_administrator', 'records.student.read', true),
    ('ict_administrator', 'records.student.manage', false),
    ('teacher', 'records.student.read', true),
    ('hod', 'records.student.read', true)
)
insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select rt.id, p.id, true, mr.locked
from mapping_rows mr
join public.role_templates rt on rt.slug = mr.role_slug
join public.permissions p on p.code = mr.permission_code
on conflict (role_template_id, permission_id) do update
set granted = excluded.granted,
    locked = excluded.locked,
    updated_at = now();

-- The 'records' module was seeded as a future/placeholder domain
-- (is_future_domain=true). This story is what makes it real.
update public.modules
set is_future_domain = false,
    updated_at = now()
where slug = 'records';

-- ---------------------------------------------------------------------------
-- create_student_record
-- ---------------------------------------------------------------------------
create or replace function public.create_student_record(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_payload jsonb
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
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STUDENT_RECORD_PROFILE_REQUIRED';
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

  if not public.has_tenant_permission(p_tenant_id, 'records.student.manage') then
    raise exception 'STUDENT_RECORD_FORBIDDEN';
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

  -- A definer function bypasses RLS, so scope must be re-verified here too -
  -- has_tenant_permission alone does not account for the actor's assigned
  -- academic scope.
  if not public.has_student_scope(
    p_tenant_id,
    v_academic_level_id,
    v_department_id
  ) then
    raise exception 'STUDENT_RECORD_SCOPE_DENIED';
  end if;

  select m.id, m.scope
  into v_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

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
    v_actor_profile_id,
    v_actor_auth_user_id,
    v_membership.id,
    v_module_id,
    'records.student.created',
    'student',
    v_id,
    'success',
    'server_action',
    null,
    p_payload,
    jsonb_build_object(
      'description', 'Student record was created through the student-records RPC.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.'
    )
  );

  return query select v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- update_student_record
-- ---------------------------------------------------------------------------
create or replace function public.update_student_record(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_payload jsonb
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
  v_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_existing public.students%rowtype;
  v_previous jsonb;
  v_first_name text;
  v_last_name text;
  v_admission_number text;
  v_date_of_birth date;
  v_academic_level_id uuid;
  v_department_id uuid;
  v_status text;
  v_audit_action text;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STUDENT_RECORD_PROFILE_REQUIRED';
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

  if not public.has_tenant_permission(p_tenant_id, 'records.student.manage') then
    raise exception 'STUDENT_RECORD_FORBIDDEN';
  end if;

  select *
  into v_existing
  from public.students
  where id = p_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if v_existing.id is null then
    raise exception 'STUDENT_RECORD_NOT_FOUND';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'STUDENT_RECORD_ALREADY_ARCHIVED';
  end if;

  v_first_name := nullif(trim(p_payload->>'first_name'), '');
  v_last_name := nullif(trim(p_payload->>'last_name'), '');
  v_admission_number := nullif(trim(p_payload->>'admission_number'), '');
  v_date_of_birth := public.student_payload_date(p_payload, 'date_of_birth');
  v_academic_level_id := public.student_payload_uuid(p_payload, 'academic_level_id');
  v_department_id := public.student_payload_uuid(p_payload, 'department_id');
  v_status := coalesce(nullif(trim(p_payload->>'status'), ''), v_existing.status);

  if v_first_name is null or v_last_name is null then
    raise exception 'STUDENT_RECORD_INVALID_PAYLOAD';
  end if;

  if v_status not in ('active', 'inactive', 'graduated', 'withdrawn') then
    raise exception 'STUDENT_RECORD_INVALID_PAYLOAD';
  end if;

  if not public.student_placement_is_valid(p_tenant_id, v_academic_level_id, v_department_id) then
    raise exception 'STUDENT_RECORD_INVALID_PLACEMENT';
  end if;

  -- Re-verify scope against BOTH the existing row's placement and the
  -- requested new placement - an out-of-scope actor must not be able to
  -- move a student into or out of their own scope either.
  if not public.has_student_scope(p_tenant_id, v_existing.academic_level_id, v_existing.department_id)
    or not public.has_student_scope(
      p_tenant_id,
      v_academic_level_id,
      v_department_id
    )
  then
    raise exception 'STUDENT_RECORD_SCOPE_DENIED';
  end if;

  select m.id, m.scope
  into v_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  v_previous := jsonb_build_object(
    'admission_number', v_existing.admission_number,
    'first_name', v_existing.first_name,
    'last_name', v_existing.last_name,
    'date_of_birth', v_existing.date_of_birth,
    'gender', v_existing.gender,
    'academic_level_id', v_existing.academic_level_id,
    'department_id', v_existing.department_id,
    'status', v_existing.status
  );

  v_audit_action := case
    when v_status is distinct from v_existing.status
      then 'records.student.status_changed'
    else 'records.student.updated'
  end;

  begin
    update public.students
    set admission_number = v_admission_number,
        first_name = v_first_name,
        last_name = v_last_name,
        date_of_birth = v_date_of_birth,
        gender = nullif(trim(p_payload->>'gender'), ''),
        academic_level_id = v_academic_level_id,
        department_id = v_department_id,
        status = v_status
    where id = p_id
      and tenant_id = p_tenant_id;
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
    v_actor_profile_id,
    v_actor_auth_user_id,
    v_membership.id,
    v_module_id,
    v_audit_action,
    'student',
    p_id,
    'success',
    'server_action',
    v_previous,
    p_payload,
    jsonb_build_object(
      'description', 'Student record was updated through the student-records RPC.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- archive_student_record
-- ---------------------------------------------------------------------------
create or replace function public.archive_student_record(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid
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
  v_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_existing public.students%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STUDENT_RECORD_PROFILE_REQUIRED';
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

  if not public.has_tenant_permission(p_tenant_id, 'records.student.manage') then
    raise exception 'STUDENT_RECORD_FORBIDDEN';
  end if;

  select *
  into v_existing
  from public.students
  where id = p_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if v_existing.id is null then
    raise exception 'STUDENT_RECORD_NOT_FOUND';
  end if;

  if not public.has_student_scope(p_tenant_id, v_existing.academic_level_id, v_existing.department_id) then
    raise exception 'STUDENT_RECORD_SCOPE_DENIED';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'STUDENT_RECORD_ALREADY_ARCHIVED';
  end if;

  select m.id, m.scope
  into v_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  update public.students
  set status = 'archived'
  where id = p_id
    and tenant_id = p_tenant_id;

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
    v_actor_profile_id,
    v_actor_auth_user_id,
    v_membership.id,
    v_module_id,
    'records.student.status_changed',
    'student',
    p_id,
    'success',
    'server_action',
    jsonb_build_object('status', v_existing.status),
    jsonb_build_object('status', 'archived'),
    jsonb_build_object(
      'description', 'Student record was archived through the student-records RPC.',
      'auditContract', 'Row archive and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

-- Narrow execute grants: authenticated only, never public/anon. These RPCs
-- run as the acting school user's own session, not service_role.
revoke execute on function public.create_student_record(uuid, text, jsonb) from public, anon;
revoke execute on function public.update_student_record(uuid, text, uuid, jsonb) from public, anon;
revoke execute on function public.archive_student_record(uuid, text, uuid) from public, anon;

grant execute on function public.create_student_record(uuid, text, jsonb) to authenticated;
grant execute on function public.update_student_record(uuid, text, uuid, jsonb) to authenticated;
grant execute on function public.archive_student_record(uuid, text, uuid) to authenticated;
