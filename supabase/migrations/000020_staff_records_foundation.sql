-- S6.4 (Epic 4, Story 4.3): Manage staff records, roles, and scopes.
--
-- Third entity in the "records" domain, plus the first RPC to write
-- memberships.role_template_id/scope - both columns have existed since
-- 000001 and have been READ by has_tenant_permission/has_student_scope/
-- has_guardian_scope/hasRequiredScope throughout this domain, but nothing
-- has ever written scope through a UI/RPC until now.
--
-- Two independent authorization surfaces, gated differently on purpose:
--   1. Employment/HR facts (job_title, department_id, employment_status) on
--      the new `staff` table - a records-domain, module-gated concern,
--      mirroring students/guardians exactly (records.staff.read/manage).
--   2. Role template + scope reassignment (update_membership_assignment) -
--      a platform-tier authorization concern gated by the EXISTING
--      membership.manage permission, deliberately NOT module-gated (like
--      000010's role_template_permission_overrides, authorization must
--      keep working even for a tenant with no domain modules active yet).
--
-- update_membership_assignment guards against self-lockout: an actor may
-- never reassign their own membership through this RPC (simpler and safer
-- than a "would this leave zero administrators" analysis - ask another
-- administrator to change your own access).
--
-- Discovered while smoke-testing: 000001's memberships/user_profiles select
-- RLS policies only ever let an actor see their OWN row - nothing before
-- this story ever needed to show one staff member a list of their
-- colleagues. Both tables get a second permissive select policy here,
-- gated by membership.read, since without it a staff list/role-assignment
-- UI would be structurally impossible (every query would return zero rows
-- for anyone but the viewer's own membership).

create table public.staff (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  membership_id uuid not null references public.memberships(id) on delete cascade,
  job_title text,
  department_id uuid references public.departments(id) on delete set null,
  employment_status text not null default 'active'
    check (employment_status in ('active', 'on_leave', 'terminated')),
  hire_date date,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint staff_tenant_membership_key unique (tenant_id, membership_id)
);

create index idx_staff_tenant_employment_status on public.staff (tenant_id, employment_status);
create index idx_staff_tenant_department on public.staff (tenant_id, department_id);

create trigger staff_set_updated_at
before update on public.staff
for each row execute function public.set_updated_at();

alter table public.staff enable row level security;

create policy staff_select_permitted
on public.staff for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'records')
  and public.has_tenant_permission(tenant_id, 'records.staff.read')
);

-- No INSERT/UPDATE/DELETE RLS policies: all writes are RPC-mediated and no
-- direct DML grant is ever issued (000012's default-privilege policy
-- already makes new tables SELECT-only for authenticated).

-- 000001's memberships_select_self_or_platform policy only ever let an actor
-- see their OWN membership row (or an Platform super admin see everything) -
-- nothing before this story ever needed to show one staff member a LIST of
-- their colleagues' memberships. Add a second permissive select policy
-- (RLS ORs multiple permissive policies together) so an actor holding
-- membership.read can see every membership in their own tenant - this is
-- what actually makes a staff list/role-assignment UI possible at all.
create policy memberships_select_tenant_staff
on public.memberships for select
to authenticated
using (
  deleted_at is null
  and public.has_tenant_permission(tenant_id, 'membership.read')
);

-- Same gap on user_profiles: 000001's user_profiles_select_self policy only
-- ever let an actor see their own profile row. A staff list needs to join
-- through to display names/emails for OTHER staff members' profiles.
create policy user_profiles_select_tenant_staff
on public.user_profiles for select
to authenticated
using (
  exists (
    select 1
    from public.memberships m
    where m.user_profile_id = user_profiles.id
      and m.deleted_at is null
      and public.has_tenant_permission(m.tenant_id, 'membership.read')
  )
);

create or replace function public.staff_department_is_valid(
  target_tenant_id uuid,
  target_department_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select target_department_id is null
    or exists (
      select 1
      from public.departments d
      where d.id = target_department_id
        and d.tenant_id = target_tenant_id
        and d.status = 'active'
    )
$$;

comment on function public.staff_department_is_valid(uuid, uuid)
is 'Validates that an optional staff department assignment belongs to the same tenant and is active.';

create or replace function public.membership_scope_is_valid(
  target_tenant_id uuid,
  target_scope jsonb
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_key text;
  v_id uuid;
begin
  if target_scope is null or jsonb_typeof(target_scope) is distinct from 'object' then
    return false;
  end if;

  for v_key in select jsonb_object_keys(target_scope)
  loop
    if v_key not in ('academicLevelIds', 'departmentIds') then
      return false;
    end if;
  end loop;

  if target_scope ? 'academicLevelIds' then
    if jsonb_typeof(target_scope -> 'academicLevelIds') is distinct from 'array' then
      return false;
    end if;

    -- An empty array is not the same shape as an absent key: has_student_scope
    -- treats a present-but-empty academicLevelIds/departmentIds as "no
    -- accessible levels" rather than "unrestricted". Callers must omit the
    -- key entirely for unrestricted scope, never send an empty array for it.
    if jsonb_array_length(target_scope -> 'academicLevelIds') = 0 then
      return false;
    end if;

    for v_id in select value::text::uuid from jsonb_array_elements_text(target_scope -> 'academicLevelIds') as value
    loop
      if not exists (
        select 1 from public.academic_levels al
        where al.id = v_id and al.tenant_id = target_tenant_id and al.status = 'active'
      ) then
        return false;
      end if;
    end loop;
  end if;

  if target_scope ? 'departmentIds' then
    if jsonb_typeof(target_scope -> 'departmentIds') is distinct from 'array' then
      return false;
    end if;

    if jsonb_array_length(target_scope -> 'departmentIds') = 0 then
      return false;
    end if;

    for v_id in select value::text::uuid from jsonb_array_elements_text(target_scope -> 'departmentIds') as value
    loop
      if not exists (
        select 1 from public.departments d
        where d.id = v_id and d.tenant_id = target_tenant_id and d.status = 'active'
      ) then
        return false;
      end if;
    end loop;
  end if;

  return true;
exception
  when invalid_text_representation then
    return false;
end;
$$;

comment on function public.membership_scope_is_valid(uuid, jsonb)
is 'Validates a membership scope payload: only academicLevelIds/departmentIds keys, each a JSON array of uuids belonging to the target tenant and active.';

-- Permission catalog additions (records.staff.* only - membership.read/
-- .manage already exist from 000001/seed catalog).
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('records.staff.read', 'records', 'staff', 'read', 'Read tenant staff employment records.', 'standard'),
    ('records.staff.manage', 'records', 'staff', 'manage', 'Create, update, and archive tenant staff employment records.', 'sensitive')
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
    ('school_administrator', 'records.staff.read', true),
    ('school_administrator', 'records.staff.manage', true),
    ('ict_administrator', 'records.staff.read', true),
    ('ict_administrator', 'records.staff.manage', false)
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

-- ---------------------------------------------------------------------------
-- create_staff_record
-- ---------------------------------------------------------------------------
create or replace function public.create_staff_record(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_membership_id uuid,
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
  v_target_membership public.memberships%rowtype;
  v_target_role_template public.role_templates%rowtype;
  v_job_title text;
  v_department_id uuid;
  v_employment_status text;
  v_hire_date date;
  v_id uuid;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STAFF_RECORD_PROFILE_REQUIRED';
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
    raise exception 'STAFF_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'STAFF_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STAFF_RECORD_TENANT_NOT_ACTIVE';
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
    raise exception 'STAFF_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.staff.manage') then
    raise exception 'STAFF_RECORD_FORBIDDEN';
  end if;

  select *
  into v_target_membership
  from public.memberships
  where id = p_membership_id
    and tenant_id = p_tenant_id
    and deleted_at is null;

  if v_target_membership.id is null then
    raise exception 'STAFF_RECORD_MEMBERSHIP_NOT_FOUND';
  end if;

  select *
  into v_target_role_template
  from public.role_templates
  where id = v_target_membership.role_template_id;

  if v_target_role_template.slug in ('parent_guardian', 'student') then
    raise exception 'STAFF_RECORD_MEMBERSHIP_NOT_STAFF';
  end if;

  v_job_title := nullif(trim(p_payload->>'job_title'), '');
  v_department_id := public.student_payload_uuid(p_payload, 'department_id');
  v_employment_status := coalesce(nullif(trim(p_payload->>'employment_status'), ''), 'active');
  v_hire_date := public.student_payload_date(p_payload, 'hire_date');

  if v_employment_status not in ('active', 'on_leave', 'terminated') then
    raise exception 'STAFF_RECORD_INVALID_PAYLOAD';
  end if;

  if not public.staff_department_is_valid(p_tenant_id, v_department_id) then
    raise exception 'STAFF_RECORD_INVALID_PAYLOAD';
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
    insert into public.staff (
      tenant_id,
      membership_id,
      job_title,
      department_id,
      employment_status,
      hire_date
    )
    values (
      p_tenant_id,
      p_membership_id,
      v_job_title,
      v_department_id,
      v_employment_status,
      v_hire_date
    )
    returning id into v_id;
  exception
    when unique_violation then
      raise exception 'STAFF_RECORD_ALREADY_EXISTS';
    when data_exception then
      raise exception 'STAFF_RECORD_INVALID_PAYLOAD';
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership.id, v_module_id,
    'records.staff.created', 'staff', v_id, 'success', 'server_action',
    null, p_payload,
    jsonb_build_object(
      'description', 'Staff employment record was created through the staff-records RPC.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.'
    )
  );

  return query select v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- update_staff_record
-- ---------------------------------------------------------------------------
create or replace function public.update_staff_record(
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
  v_existing public.staff%rowtype;
  v_previous jsonb;
  v_job_title text;
  v_department_id uuid;
  v_employment_status text;
  v_hire_date date;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STAFF_RECORD_PROFILE_REQUIRED';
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
    raise exception 'STAFF_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'STAFF_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STAFF_RECORD_TENANT_NOT_ACTIVE';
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
    raise exception 'STAFF_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.staff.manage') then
    raise exception 'STAFF_RECORD_FORBIDDEN';
  end if;

  select *
  into v_existing
  from public.staff
  where id = p_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if v_existing.id is null then
    raise exception 'STAFF_RECORD_NOT_FOUND';
  end if;

  if v_existing.employment_status = 'terminated' then
    raise exception 'STAFF_RECORD_ALREADY_ARCHIVED';
  end if;

  v_job_title := nullif(trim(p_payload->>'job_title'), '');
  v_department_id := public.student_payload_uuid(p_payload, 'department_id');
  v_employment_status := coalesce(nullif(trim(p_payload->>'employment_status'), ''), v_existing.employment_status);
  v_hire_date := public.student_payload_date(p_payload, 'hire_date');

  if v_employment_status not in ('active', 'on_leave') then
    raise exception 'STAFF_RECORD_INVALID_PAYLOAD';
  end if;

  if not public.staff_department_is_valid(p_tenant_id, v_department_id) then
    raise exception 'STAFF_RECORD_INVALID_PAYLOAD';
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
    'job_title', v_existing.job_title,
    'department_id', v_existing.department_id,
    'employment_status', v_existing.employment_status,
    'hire_date', v_existing.hire_date
  );

  begin
    update public.staff
    set job_title = v_job_title,
        department_id = v_department_id,
        employment_status = v_employment_status,
        hire_date = v_hire_date
    where id = p_id
      and tenant_id = p_tenant_id;
  exception
    when data_exception then
      raise exception 'STAFF_RECORD_INVALID_PAYLOAD';
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership.id, v_module_id,
    'records.staff.updated', 'staff', p_id, 'success', 'server_action',
    v_previous, p_payload,
    jsonb_build_object(
      'description', 'Staff employment record was updated through the staff-records RPC.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- archive_staff_record
-- ---------------------------------------------------------------------------
create or replace function public.archive_staff_record(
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
  v_existing public.staff%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STAFF_RECORD_PROFILE_REQUIRED';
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
    raise exception 'STAFF_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'STAFF_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STAFF_RECORD_TENANT_NOT_ACTIVE';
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
    raise exception 'STAFF_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.staff.manage') then
    raise exception 'STAFF_RECORD_FORBIDDEN';
  end if;

  select *
  into v_existing
  from public.staff
  where id = p_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if v_existing.id is null then
    raise exception 'STAFF_RECORD_NOT_FOUND';
  end if;

  if v_existing.employment_status = 'terminated' then
    raise exception 'STAFF_RECORD_ALREADY_ARCHIVED';
  end if;

  select m.id, m.scope
  into v_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  update public.staff
  set employment_status = 'terminated'
  where id = p_id
    and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership.id, v_module_id,
    'records.staff.status_changed', 'staff', p_id, 'success', 'server_action',
    jsonb_build_object('employment_status', v_existing.employment_status),
    jsonb_build_object('employment_status', 'terminated'),
    jsonb_build_object(
      'description', 'Staff employment record was archived (terminated) through the staff-records RPC.',
      'auditContract', 'Row archive and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- update_membership_assignment - platform-tier, NOT module-gated.
-- ---------------------------------------------------------------------------
create or replace function public.update_membership_assignment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_membership_id uuid,
  p_role_template_id uuid,
  p_scope jsonb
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
  v_actor_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_target public.memberships%rowtype;
  v_role_template public.role_templates%rowtype;
  v_previous jsonb;
  v_scope jsonb;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'MEMBERSHIP_ASSIGNMENT_PROFILE_REQUIRED';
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
    raise exception 'MEMBERSHIP_ASSIGNMENT_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'MEMBERSHIP_ASSIGNMENT_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'MEMBERSHIP_ASSIGNMENT_TENANT_NOT_ACTIVE';
  end if;

  -- Deliberately NOT module-gated: membership.manage is platform-tier
  -- authorization, like role_template_permission.manage in 000010, and must
  -- keep working regardless of which domain modules are active.
  if not public.has_tenant_permission(p_tenant_id, 'membership.manage') then
    raise exception 'MEMBERSHIP_ASSIGNMENT_FORBIDDEN';
  end if;

  select *
  into v_target
  from public.memberships
  where id = p_membership_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if v_target.id is null then
    raise exception 'MEMBERSHIP_ASSIGNMENT_NOT_FOUND';
  end if;

  if v_target.status not in ('active', 'invited') then
    raise exception 'MEMBERSHIP_ASSIGNMENT_TARGET_NOT_ACTIVE';
  end if;

  if v_target.user_profile_id = v_actor_profile_id then
    raise exception 'MEMBERSHIP_ASSIGNMENT_SELF_FORBIDDEN';
  end if;

  select *
  into v_role_template
  from public.role_templates
  where id = p_role_template_id;

  if v_role_template.id is null
    or v_role_template.template_scope is distinct from 'tenant'
    or v_role_template.slug in ('parent_guardian', 'student')
  then
    raise exception 'MEMBERSHIP_ASSIGNMENT_INVALID_ROLE';
  end if;

  v_scope := coalesce(p_scope, '{}'::jsonb);

  if not public.membership_scope_is_valid(p_tenant_id, v_scope) then
    raise exception 'MEMBERSHIP_ASSIGNMENT_INVALID_SCOPE';
  end if;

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
  where mo.slug = 'platform';

  v_previous := jsonb_build_object(
    'role_template_id', v_target.role_template_id,
    'scope', v_target.scope
  );

  update public.memberships
  set role_template_id = p_role_template_id,
      scope = v_scope
  where id = p_membership_id
    and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_actor_membership.id, v_module_id,
    'membership.updated', 'membership', p_membership_id, 'success', 'server_action',
    v_previous,
    jsonb_build_object('role_template_id', p_role_template_id, 'scope', v_scope),
    jsonb_build_object(
      'description', 'Membership role template and scope were reassigned through the staff-management RPC.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select p_membership_id;
end;
$$;

-- Narrow execute grants: authenticated only, never public/anon. These RPCs
-- run as the acting school user's own session, not service_role.
revoke execute on function public.create_staff_record(uuid, text, uuid, jsonb) from public, anon;
revoke execute on function public.update_staff_record(uuid, text, uuid, jsonb) from public, anon;
revoke execute on function public.archive_staff_record(uuid, text, uuid) from public, anon;
revoke execute on function public.update_membership_assignment(uuid, text, uuid, uuid, jsonb) from public, anon;

grant execute on function public.create_staff_record(uuid, text, uuid, jsonb) to authenticated;
grant execute on function public.update_staff_record(uuid, text, uuid, jsonb) to authenticated;
grant execute on function public.archive_staff_record(uuid, text, uuid) to authenticated;
grant execute on function public.update_membership_assignment(uuid, text, uuid, uuid, jsonb) to authenticated;
