-- S6.3 (Epic 4, Story 4.2): Manage parent and guardian records with links.
--
-- Second entity in the "records" domain. Mirrors 000018's students pattern
-- exactly: audited RPCs, has_tenant_permission + a scope helper in RLS, no
-- direct DML grant (000012's default-privilege policy already makes new
-- tables SELECT-only for authenticated).
--
-- Two things new here beyond 000018's pattern:
--   1. The first genuine many-to-many relationship in this codebase
--      (student_guardians - named per architecture.md's own join-table
--      naming convention). Guardian-row visibility is gated THROUGH the
--      join rather than via columns on the guardian row itself
--      (has_guardian_scope).
--   2. 000018's has_student_scope had to be patched in code review to
--      handle an unplaced/unlinked entity (an actor holding .manage must
--      see a target with nothing to be "out of scope" of yet, regardless of
--      their own scope restriction). has_guardian_scope builds that branch
--      in from day one instead of needing a second pass.
--
-- No auth_user_id/portal-login linkage on guardians - see this story's Dev
-- Notes for why (parent-portal sign-in is explicitly future scope; this
-- migration only builds the explicit-relationship data model/RLS invariant
-- a future parent-portal story will depend on: a guardian and a student are
-- only ever associated through an explicit student_guardians row, never
-- implied by shared tenant membership).

create table public.guardians (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  first_name text not null,
  last_name text not null,
  email text,
  phone text,
  status text not null default 'active'
    check (status in ('active', 'inactive', 'archived')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index idx_guardians_tenant_status on public.guardians (tenant_id, status);

create trigger guardians_set_updated_at
before update on public.guardians
for each row execute function public.set_updated_at();

alter table public.guardians enable row level security;

create table public.student_guardians (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  guardian_id uuid not null references public.guardians(id) on delete cascade,
  relationship_label text not null,
  is_primary_contact boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint student_guardians_unique_link unique (student_id, guardian_id)
);

create index idx_student_guardians_tenant_student on public.student_guardians (tenant_id, student_id);
create index idx_student_guardians_tenant_guardian on public.student_guardians (tenant_id, guardian_id);

create trigger student_guardians_set_updated_at
before update on public.student_guardians
for each row execute function public.set_updated_at();

alter table public.student_guardians enable row level security;

create or replace function public.guardian_placement_is_valid(
  target_tenant_id uuid,
  target_student_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.students s
    where s.id = target_student_id
      and s.tenant_id = target_tenant_id
      and s.deleted_at is null
  )
$$;

comment on function public.guardian_placement_is_valid(uuid, uuid)
is 'Validates that a student_id passed to a guardian-link RPC belongs to the same tenant and is not soft-deleted.';

-- has_guardian_scope: mirrors has_student_scope's shape through the join. A
-- guardian's scope is derived from its LINKED STUDENTS' placement, not from
-- columns on the guardian row itself - a guardian with no links yet has
-- nothing to derive scope from, so any actor holding records.guardian.manage
-- sees/manages it regardless of their own scope restriction (see header
-- comment - this is 000018's day-two fix, built in from day one here).
create or replace function public.has_guardian_scope(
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
              and p.code = 'records.guardian.manage'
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
              and p.code = 'records.guardian.manage'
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

comment on function public.has_guardian_scope(uuid, uuid)
is 'Stable RLS helper: mirrors has_student_scope through the student_guardians join - a guardian is visible/manageable if the actor is unrestricted, holds records.guardian.manage and the guardian has no links yet, or at least one linked student falls within the actor''s assigned academic scope.';

create policy guardians_select_permitted
on public.guardians for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'records')
  and public.has_tenant_permission(tenant_id, 'records.guardian.read')
  and public.has_guardian_scope(tenant_id, id)
);

create policy student_guardians_select_permitted
on public.student_guardians for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'records')
  and public.has_tenant_permission(tenant_id, 'records.guardian.read')
  and exists (
    select 1
    from public.students s
    where s.id = student_guardians.student_id
      and s.tenant_id = student_guardians.tenant_id
      and public.has_student_scope(tenant_id, s.academic_level_id, s.department_id)
  )
);

-- No INSERT/UPDATE/DELETE RLS policies on either table: every write,
-- including link removal (a genuine DELETE - a link either exists or
-- doesn't, there is no archived-link state), is RPC-mediated below, and no
-- direct DML grant is ever issued (000012's default-privilege policy already
-- makes new tables SELECT-only for authenticated).

-- Permission catalog additions (mirrors 000018's convention).
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('records.guardian.read', 'records', 'guardian', 'read', 'Read tenant parent/guardian records and student links within assigned scope.', 'standard'),
    ('records.guardian.manage', 'records', 'guardian', 'manage', 'Create, update, and archive tenant parent/guardian records, and create/remove student links.', 'sensitive')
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
    ('school_administrator', 'records.guardian.read', true),
    ('school_administrator', 'records.guardian.manage', true),
    ('ict_administrator', 'records.guardian.read', true),
    ('ict_administrator', 'records.guardian.manage', false),
    ('teacher', 'records.guardian.read', true),
    ('hod', 'records.guardian.read', true)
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
-- create_guardian_record
-- ---------------------------------------------------------------------------
create or replace function public.create_guardian_record(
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
  v_email text;
  v_phone text;
  v_id uuid;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'GUARDIAN_RECORD_PROFILE_REQUIRED';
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
    raise exception 'GUARDIAN_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'GUARDIAN_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'GUARDIAN_RECORD_TENANT_NOT_ACTIVE';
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
    raise exception 'GUARDIAN_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.guardian.manage') then
    raise exception 'GUARDIAN_RECORD_FORBIDDEN';
  end if;

  v_first_name := nullif(trim(p_payload->>'first_name'), '');
  v_last_name := nullif(trim(p_payload->>'last_name'), '');
  v_email := nullif(trim(p_payload->>'email'), '');
  v_phone := nullif(trim(p_payload->>'phone'), '');

  if v_first_name is null or v_last_name is null then
    raise exception 'GUARDIAN_RECORD_INVALID_PAYLOAD';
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
    insert into public.guardians (
      tenant_id,
      first_name,
      last_name,
      email,
      phone
    )
    values (
      p_tenant_id,
      v_first_name,
      v_last_name,
      v_email,
      v_phone
    )
    returning id into v_id;
  exception
    when data_exception then
      raise exception 'GUARDIAN_RECORD_INVALID_PAYLOAD';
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
    'records.guardian.created',
    'guardian',
    v_id,
    'success',
    'server_action',
    null,
    p_payload,
    jsonb_build_object(
      'description', 'Guardian record was created through the parent-guardian RPC.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.'
    )
  );

  return query select v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- update_guardian_record
-- ---------------------------------------------------------------------------
create or replace function public.update_guardian_record(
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
  v_existing public.guardians%rowtype;
  v_previous jsonb;
  v_first_name text;
  v_last_name text;
  v_email text;
  v_phone text;
  v_status text;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'GUARDIAN_RECORD_PROFILE_REQUIRED';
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
    raise exception 'GUARDIAN_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'GUARDIAN_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'GUARDIAN_RECORD_TENANT_NOT_ACTIVE';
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
    raise exception 'GUARDIAN_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.guardian.manage') then
    raise exception 'GUARDIAN_RECORD_FORBIDDEN';
  end if;

  select *
  into v_existing
  from public.guardians
  where id = p_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if v_existing.id is null then
    raise exception 'GUARDIAN_RECORD_NOT_FOUND';
  end if;

  -- Check scope before archived status, consistent with
  -- archive_guardian_record's ordering - otherwise an out-of-scope actor
  -- could learn a record's archived status before being told they lack
  -- scope to it at all.
  if not public.has_guardian_scope(p_tenant_id, p_id) then
    raise exception 'GUARDIAN_RECORD_SCOPE_DENIED';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'GUARDIAN_RECORD_ALREADY_ARCHIVED';
  end if;

  v_first_name := nullif(trim(p_payload->>'first_name'), '');
  v_last_name := nullif(trim(p_payload->>'last_name'), '');
  v_email := nullif(trim(p_payload->>'email'), '');
  v_phone := nullif(trim(p_payload->>'phone'), '');
  v_status := coalesce(nullif(trim(p_payload->>'status'), ''), v_existing.status);

  if v_first_name is null or v_last_name is null then
    raise exception 'GUARDIAN_RECORD_INVALID_PAYLOAD';
  end if;

  if v_status not in ('active', 'inactive') then
    raise exception 'GUARDIAN_RECORD_INVALID_PAYLOAD';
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
    'first_name', v_existing.first_name,
    'last_name', v_existing.last_name,
    'email', v_existing.email,
    'phone', v_existing.phone,
    'status', v_existing.status
  );

  begin
    update public.guardians
    set first_name = v_first_name,
        last_name = v_last_name,
        email = v_email,
        phone = v_phone,
        status = v_status
    where id = p_id
      and tenant_id = p_tenant_id;
  exception
    when data_exception then
      raise exception 'GUARDIAN_RECORD_INVALID_PAYLOAD';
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
    'records.guardian.updated',
    'guardian',
    p_id,
    'success',
    'server_action',
    v_previous,
    p_payload,
    jsonb_build_object(
      'description', 'Guardian record was updated through the parent-guardian RPC.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- archive_guardian_record
-- ---------------------------------------------------------------------------
create or replace function public.archive_guardian_record(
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
  v_existing public.guardians%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'GUARDIAN_RECORD_PROFILE_REQUIRED';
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
    raise exception 'GUARDIAN_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'GUARDIAN_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'GUARDIAN_RECORD_TENANT_NOT_ACTIVE';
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
    raise exception 'GUARDIAN_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.guardian.manage') then
    raise exception 'GUARDIAN_RECORD_FORBIDDEN';
  end if;

  select *
  into v_existing
  from public.guardians
  where id = p_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if v_existing.id is null then
    raise exception 'GUARDIAN_RECORD_NOT_FOUND';
  end if;

  if not public.has_guardian_scope(p_tenant_id, p_id) then
    raise exception 'GUARDIAN_RECORD_SCOPE_DENIED';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'GUARDIAN_RECORD_ALREADY_ARCHIVED';
  end if;

  select m.id, m.scope
  into v_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  update public.guardians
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
    'records.guardian.status_changed',
    'guardian',
    p_id,
    'success',
    'server_action',
    jsonb_build_object('status', v_existing.status),
    jsonb_build_object('status', 'archived'),
    jsonb_build_object(
      'description', 'Guardian record was archived through the parent-guardian RPC.',
      'auditContract', 'Row archive and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- link_student_guardian
-- ---------------------------------------------------------------------------
create or replace function public.link_student_guardian(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid,
  p_guardian_id uuid,
  p_relationship_label text,
  p_is_primary_contact boolean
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
  v_student public.students%rowtype;
  v_guardian public.guardians%rowtype;
  v_relationship_label text;
  v_id uuid;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'GUARDIAN_RECORD_PROFILE_REQUIRED';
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
    raise exception 'GUARDIAN_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'GUARDIAN_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'GUARDIAN_RECORD_TENANT_NOT_ACTIVE';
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
    raise exception 'GUARDIAN_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.guardian.manage') then
    raise exception 'GUARDIAN_RECORD_FORBIDDEN';
  end if;

  select *
  into v_student
  from public.students
  where id = p_student_id
    and tenant_id = p_tenant_id
    and deleted_at is null;

  if v_student.id is null then
    raise exception 'GUARDIAN_RECORD_STUDENT_NOT_FOUND';
  end if;

  select *
  into v_guardian
  from public.guardians
  where id = p_guardian_id
    and tenant_id = p_tenant_id
    and deleted_at is null;

  if v_guardian.id is null then
    raise exception 'GUARDIAN_RECORD_NOT_FOUND';
  end if;

  -- Re-verify scope against BOTH sides before revealing any other state
  -- about either row. The student side (has_student_scope) covers the
  -- student being linked. The guardian side (has_guardian_scope) is also
  -- required: this RPC is security definer and reads the guardian directly
  -- by id, bypassing RLS entirely, so without this check a scope-restricted
  -- actor who obtains an out-of-scope guardian's id (one otherwise
  -- invisible to them, e.g. linked only to other out-of-scope students)
  -- could link it to an in-scope student and pull a guardian they should
  -- never have had access to into their own visible/manageable scope.
  if not public.has_student_scope(p_tenant_id, v_student.academic_level_id, v_student.department_id)
    or not public.has_guardian_scope(p_tenant_id, p_guardian_id)
  then
    raise exception 'GUARDIAN_RECORD_SCOPE_DENIED';
  end if;

  if v_guardian.status = 'archived' then
    raise exception 'GUARDIAN_RECORD_ALREADY_ARCHIVED';
  end if;

  v_relationship_label := nullif(trim(p_relationship_label), '');

  if v_relationship_label is null then
    raise exception 'GUARDIAN_RECORD_INVALID_PAYLOAD';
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
    insert into public.student_guardians (
      tenant_id,
      student_id,
      guardian_id,
      relationship_label,
      is_primary_contact
    )
    values (
      p_tenant_id,
      p_student_id,
      p_guardian_id,
      v_relationship_label,
      coalesce(p_is_primary_contact, false)
    )
    returning id into v_id;
  exception
    when unique_violation then
      raise exception 'GUARDIAN_RECORD_LINK_ALREADY_EXISTS';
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
    'records.guardian_link.created',
    'student_guardian_link',
    v_id,
    'success',
    'server_action',
    null,
    jsonb_build_object(
      'student_id', p_student_id,
      'guardian_id', p_guardian_id,
      'relationship_label', v_relationship_label,
      'is_primary_contact', coalesce(p_is_primary_contact, false)
    ),
    jsonb_build_object(
      'description', 'Student-guardian link was created through the parent-guardian RPC.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.'
    )
  );

  return query select v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- unlink_student_guardian
-- ---------------------------------------------------------------------------
create or replace function public.unlink_student_guardian(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_link_id uuid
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
  v_existing public.student_guardians%rowtype;
  v_student public.students%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'GUARDIAN_RECORD_PROFILE_REQUIRED';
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
    raise exception 'GUARDIAN_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'GUARDIAN_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'GUARDIAN_RECORD_TENANT_NOT_ACTIVE';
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
    raise exception 'GUARDIAN_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.guardian.manage') then
    raise exception 'GUARDIAN_RECORD_FORBIDDEN';
  end if;

  select *
  into v_existing
  from public.student_guardians
  where id = p_link_id
    and tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'GUARDIAN_RECORD_LINK_NOT_FOUND';
  end if;

  select *
  into v_student
  from public.students
  where id = v_existing.student_id
    and tenant_id = p_tenant_id;

  if not public.has_student_scope(p_tenant_id, v_student.academic_level_id, v_student.department_id) then
    raise exception 'GUARDIAN_RECORD_SCOPE_DENIED';
  end if;

  select m.id, m.scope
  into v_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  delete from public.student_guardians
  where id = p_link_id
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
    'records.guardian_link.removed',
    'student_guardian_link',
    p_link_id,
    'success',
    'server_action',
    jsonb_build_object(
      'student_id', v_existing.student_id,
      'guardian_id', v_existing.guardian_id,
      'relationship_label', v_existing.relationship_label,
      'is_primary_contact', v_existing.is_primary_contact
    ),
    null,
    jsonb_build_object(
      'description', 'Student-guardian link was removed through the parent-guardian RPC.',
      'auditContract', 'Row delete and audit insert run inside one database function transaction.'
    )
  );

  return query select p_link_id;
end;
$$;

-- Narrow execute grants: authenticated only, never public/anon. These RPCs
-- run as the acting school user's own session, not service_role.
revoke execute on function public.create_guardian_record(uuid, text, jsonb) from public, anon;
revoke execute on function public.update_guardian_record(uuid, text, uuid, jsonb) from public, anon;
revoke execute on function public.archive_guardian_record(uuid, text, uuid) from public, anon;
revoke execute on function public.link_student_guardian(uuid, text, uuid, uuid, text, boolean) from public, anon;
revoke execute on function public.unlink_student_guardian(uuid, text, uuid) from public, anon;

grant execute on function public.create_guardian_record(uuid, text, jsonb) to authenticated;
grant execute on function public.update_guardian_record(uuid, text, uuid, jsonb) to authenticated;
grant execute on function public.archive_guardian_record(uuid, text, uuid) to authenticated;
grant execute on function public.link_student_guardian(uuid, text, uuid, uuid, text, boolean) to authenticated;
grant execute on function public.unlink_student_guardian(uuid, text, uuid) to authenticated;
