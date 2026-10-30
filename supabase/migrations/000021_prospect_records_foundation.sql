-- S6.5 (Epic 4, Story 4.4): Manage prospect records.
--
-- Fourth entity in the "records" domain. The seed catalog's own module
-- description ('Student, staff, guardian, prospect, and academic records
-- domain') already settles prospects into `records`, not the still-placeholder
-- `admissions` module (is_future_domain=true) - gate everything here the same
-- way students/staff are gated, not with a new admissions-module check.
--
-- Reuses the EXISTING guardians table from 000019 rather than inventing a
-- second guardian entity - a prospect_guardians junction mirrors
-- student_guardians exactly, so a guardian on file for one prospect (or a
-- student, later) is reusable rather than re-entered, matching this
-- codebase's "one parent may be linked to multiple students" precedent and
-- setting up Epic 5's eventual prospect->student conversion to carry the
-- link forward instead of rebuilding it.
--
-- Prospects have NO scope dimension (mirrors 000020's staff table, not
-- 000018's students table) - admissions_officer/school_administrator/
-- ict_administrator are not scope-restricted roles in this codebase, so
-- there is no consuming use case for one today. The only scope check that
-- still applies is on the GUARDIAN side of the link RPCs (has_guardian_scope),
-- for the same defense-in-depth reason link_student_guardian already checks
-- it in 000019: the RPC is security definer and reads the guardian row
-- directly by id, bypassing RLS.
--
-- link_prospect_guardian/unlink_prospect_guardian are gated by
-- records.guardian.manage, not a prospect permission - mirrors
-- link_student_guardian's identical choice in 000019 (the actor must be
-- authorized to manage guardian records to create or remove a link,
-- regardless of which side is being linked). admissions_officer is granted
-- records.guardian.read/.manage below for exactly this reason.
--
-- status doubles as the soft-archive marker ('archived' is a terminal value
-- set by archive_prospect_record), exactly like guardians.status/
-- students.status already work in this codebase. eligibility_status is a
-- separate, simpler field with no workflow attached - an Admissions Officer
-- sets it directly. The richer eligibility-evaluation workflow, decision
-- history, assessment linkage, and prospect->student conversion are Epic 5's
-- job, not this story's.

create table public.prospects (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  first_name text not null,
  last_name text not null,
  email text,
  phone text,
  date_of_birth date,
  status text not null default 'inquiry'
    check (status in ('inquiry', 'applied', 'under_review', 'accepted', 'waitlisted', 'rejected', 'archived')),
  eligibility_status text not null default 'pending'
    check (eligibility_status in ('pending', 'eligible', 'ineligible')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index idx_prospects_tenant_status on public.prospects (tenant_id, status);

create trigger prospects_set_updated_at
before update on public.prospects
for each row execute function public.set_updated_at();

alter table public.prospects enable row level security;

create table public.prospect_guardians (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  guardian_id uuid not null references public.guardians(id) on delete cascade,
  relationship_label text not null,
  is_primary_contact boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint prospect_guardians_unique_link unique (prospect_id, guardian_id)
);

create index idx_prospect_guardians_tenant_prospect on public.prospect_guardians (tenant_id, prospect_id);
create index idx_prospect_guardians_tenant_guardian on public.prospect_guardians (tenant_id, guardian_id);

create trigger prospect_guardians_set_updated_at
before update on public.prospect_guardians
for each row execute function public.set_updated_at();

alter table public.prospect_guardians enable row level security;

create policy prospects_select_permitted
on public.prospects for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'records')
  and public.has_tenant_permission(tenant_id, 'records.prospect.read')
);

-- Gated by records.guardian.read, not records.prospect.read - mirrors
-- student_guardians_select_permitted's identical choice in 000019: the link
-- RPCs (link_prospect_guardian/unlink_prospect_guardian) are gated by
-- records.guardian.manage, so the read policy for the same table must agree
-- with that permission family, not the unrelated prospect one.
create policy prospect_guardians_select_permitted
on public.prospect_guardians for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'records')
  and public.has_tenant_permission(tenant_id, 'records.guardian.read')
);

-- No INSERT/UPDATE/DELETE RLS policies on either table: every write is
-- RPC-mediated below, and no direct DML grant is ever issued (000012's
-- default-privilege policy already makes new tables SELECT-only for
-- authenticated).

-- Permission catalog additions.
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('records.prospect.read', 'records', 'prospect', 'read', 'Read tenant prospect records and guardian links.', 'standard'),
    ('records.prospect.manage', 'records', 'prospect', 'manage', 'Create, update, and archive tenant prospect records.', 'sensitive')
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
    ('school_administrator', 'records.prospect.read', true),
    ('school_administrator', 'records.prospect.manage', true),
    ('ict_administrator', 'records.prospect.read', true),
    ('ict_administrator', 'records.prospect.manage', false),
    ('admissions_officer', 'records.prospect.read', true),
    ('admissions_officer', 'records.prospect.manage', true),
    ('admissions_officer', 'records.guardian.read', true),
    ('admissions_officer', 'records.guardian.manage', true)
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
-- create_prospect_record
-- ---------------------------------------------------------------------------
create or replace function public.create_prospect_record(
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
  v_date_of_birth date;
  v_status text;
  v_eligibility_status text;
  v_id uuid;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'PROSPECT_RECORD_PROFILE_REQUIRED';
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
    raise exception 'PROSPECT_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'PROSPECT_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'PROSPECT_RECORD_TENANT_NOT_ACTIVE';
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
    raise exception 'PROSPECT_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.prospect.manage') then
    raise exception 'PROSPECT_RECORD_FORBIDDEN';
  end if;

  v_first_name := nullif(trim(p_payload->>'first_name'), '');
  v_last_name := nullif(trim(p_payload->>'last_name'), '');
  v_email := nullif(trim(p_payload->>'email'), '');
  v_phone := nullif(trim(p_payload->>'phone'), '');
  v_status := coalesce(nullif(trim(p_payload->>'status'), ''), 'inquiry');
  v_eligibility_status := coalesce(nullif(trim(p_payload->>'eligibility_status'), ''), 'pending');

  if v_first_name is null or v_last_name is null then
    raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end if;

  if v_status not in ('inquiry', 'applied', 'under_review', 'accepted', 'waitlisted', 'rejected') then
    raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end if;

  if v_eligibility_status not in ('pending', 'eligible', 'ineligible') then
    raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end if;

  begin
    v_date_of_birth := public.student_payload_date(p_payload, 'date_of_birth');
  exception
    when others then
      raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end;

  select m.id, m.scope
  into v_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  begin
    insert into public.prospects (
      tenant_id,
      first_name,
      last_name,
      email,
      phone,
      date_of_birth,
      status,
      eligibility_status
    )
    values (
      p_tenant_id,
      v_first_name,
      v_last_name,
      v_email,
      v_phone,
      v_date_of_birth,
      v_status,
      v_eligibility_status
    )
    returning id into v_id;
  exception
    when data_exception then
      raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership.id, v_module_id,
    'records.prospect.created', 'prospect', v_id, 'success', 'server_action',
    null, p_payload,
    jsonb_build_object(
      'description', 'Prospect record was created through the prospect-records RPC.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.'
    )
  );

  return query select v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- update_prospect_record
-- ---------------------------------------------------------------------------
create or replace function public.update_prospect_record(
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
  v_existing public.prospects%rowtype;
  v_previous jsonb;
  v_first_name text;
  v_last_name text;
  v_email text;
  v_phone text;
  v_date_of_birth date;
  v_status text;
  v_eligibility_status text;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'PROSPECT_RECORD_PROFILE_REQUIRED';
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
    raise exception 'PROSPECT_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'PROSPECT_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'PROSPECT_RECORD_TENANT_NOT_ACTIVE';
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
    raise exception 'PROSPECT_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.prospect.manage') then
    raise exception 'PROSPECT_RECORD_FORBIDDEN';
  end if;

  select *
  into v_existing
  from public.prospects
  where id = p_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if v_existing.id is null then
    raise exception 'PROSPECT_RECORD_NOT_FOUND';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'PROSPECT_RECORD_ALREADY_ARCHIVED';
  end if;

  v_first_name := nullif(trim(p_payload->>'first_name'), '');
  v_last_name := nullif(trim(p_payload->>'last_name'), '');
  v_email := nullif(trim(p_payload->>'email'), '');
  v_phone := nullif(trim(p_payload->>'phone'), '');
  v_status := coalesce(nullif(trim(p_payload->>'status'), ''), v_existing.status);
  v_eligibility_status := coalesce(nullif(trim(p_payload->>'eligibility_status'), ''), v_existing.eligibility_status);

  if v_first_name is null or v_last_name is null then
    raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end if;

  -- 'archived' is only settable through archive_prospect_record, mirroring
  -- update_staff_record's exclusion of 'terminated' from its own payload.
  if v_status not in ('inquiry', 'applied', 'under_review', 'accepted', 'waitlisted', 'rejected') then
    raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end if;

  if v_eligibility_status not in ('pending', 'eligible', 'ineligible') then
    raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end if;

  begin
    v_date_of_birth := public.student_payload_date(p_payload, 'date_of_birth');
  exception
    when others then
      raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end;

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
    'date_of_birth', v_existing.date_of_birth,
    'status', v_existing.status,
    'eligibility_status', v_existing.eligibility_status
  );

  begin
    update public.prospects
    set first_name = v_first_name,
        last_name = v_last_name,
        email = v_email,
        phone = v_phone,
        date_of_birth = v_date_of_birth,
        status = v_status,
        eligibility_status = v_eligibility_status
    where id = p_id
      and tenant_id = p_tenant_id;
  exception
    when data_exception then
      raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership.id, v_module_id,
    'records.prospect.updated', 'prospect', p_id, 'success', 'server_action',
    v_previous, p_payload,
    jsonb_build_object(
      'description', 'Prospect record was updated through the prospect-records RPC.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- archive_prospect_record
-- ---------------------------------------------------------------------------
create or replace function public.archive_prospect_record(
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
  v_existing public.prospects%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'PROSPECT_RECORD_PROFILE_REQUIRED';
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
    raise exception 'PROSPECT_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'PROSPECT_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'PROSPECT_RECORD_TENANT_NOT_ACTIVE';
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
    raise exception 'PROSPECT_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.prospect.manage') then
    raise exception 'PROSPECT_RECORD_FORBIDDEN';
  end if;

  select *
  into v_existing
  from public.prospects
  where id = p_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if v_existing.id is null then
    raise exception 'PROSPECT_RECORD_NOT_FOUND';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'PROSPECT_RECORD_ALREADY_ARCHIVED';
  end if;

  select m.id, m.scope
  into v_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  update public.prospects
  set status = 'archived'
  where id = p_id
    and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership.id, v_module_id,
    'records.prospect.status_changed', 'prospect', p_id, 'success', 'server_action',
    jsonb_build_object('status', v_existing.status),
    jsonb_build_object('status', 'archived'),
    jsonb_build_object(
      'description', 'Prospect record was archived through the prospect-records RPC.',
      'auditContract', 'Row archive and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- link_prospect_guardian - gated by records.guardian.manage, not a prospect
-- permission, mirroring link_student_guardian's identical choice in 000019.
-- ---------------------------------------------------------------------------
create or replace function public.link_prospect_guardian(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_prospect_id uuid,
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
  v_prospect public.prospects%rowtype;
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
  into v_prospect
  from public.prospects
  where id = p_prospect_id
    and tenant_id = p_tenant_id
    and deleted_at is null;

  if v_prospect.id is null then
    raise exception 'GUARDIAN_RECORD_PROSPECT_NOT_FOUND';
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

  -- Prospects have no scope dimension (see migration header), so only the
  -- guardian side needs re-verifying here - this RPC is security definer and
  -- reads the guardian directly by id, bypassing RLS, so without this check
  -- an actor could pull an otherwise out-of-scope guardian into their own
  -- visibility by linking it to a prospect (same reasoning as
  -- link_student_guardian in 000019).
  if not public.has_guardian_scope(p_tenant_id, p_guardian_id) then
    raise exception 'GUARDIAN_RECORD_SCOPE_DENIED';
  end if;

  if v_prospect.status = 'archived' then
    raise exception 'PROSPECT_RECORD_ALREADY_ARCHIVED';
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
    insert into public.prospect_guardians (
      tenant_id,
      prospect_id,
      guardian_id,
      relationship_label,
      is_primary_contact
    )
    values (
      p_tenant_id,
      p_prospect_id,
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
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership.id, v_module_id,
    'records.guardian_link.created', 'prospect_guardian_link', v_id, 'success', 'server_action',
    null,
    jsonb_build_object(
      'prospect_id', p_prospect_id,
      'guardian_id', p_guardian_id,
      'relationship_label', v_relationship_label,
      'is_primary_contact', coalesce(p_is_primary_contact, false)
    ),
    jsonb_build_object(
      'description', 'Prospect-guardian link was created through the prospect-records RPC.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.'
    )
  );

  return query select v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- unlink_prospect_guardian
-- ---------------------------------------------------------------------------
create or replace function public.unlink_prospect_guardian(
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
  v_existing public.prospect_guardians%rowtype;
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
  from public.prospect_guardians
  where id = p_link_id
    and tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'GUARDIAN_RECORD_LINK_NOT_FOUND';
  end if;

  if not public.has_guardian_scope(p_tenant_id, v_existing.guardian_id) then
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

  delete from public.prospect_guardians
  where id = p_link_id
    and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership.id, v_module_id,
    'records.guardian_link.removed', 'prospect_guardian_link', p_link_id, 'success', 'server_action',
    jsonb_build_object(
      'prospect_id', v_existing.prospect_id,
      'guardian_id', v_existing.guardian_id,
      'relationship_label', v_existing.relationship_label,
      'is_primary_contact', v_existing.is_primary_contact
    ),
    null,
    jsonb_build_object(
      'description', 'Prospect-guardian link was removed through the prospect-records RPC.',
      'auditContract', 'Row delete and audit insert run inside one database function transaction.'
    )
  );

  return query select p_link_id;
end;
$$;

-- Narrow execute grants: authenticated only, never public/anon. These RPCs
-- run as the acting school user's own session, not service_role.
revoke execute on function public.create_prospect_record(uuid, text, jsonb) from public, anon;
revoke execute on function public.update_prospect_record(uuid, text, uuid, jsonb) from public, anon;
revoke execute on function public.archive_prospect_record(uuid, text, uuid) from public, anon;
revoke execute on function public.link_prospect_guardian(uuid, text, uuid, uuid, text, boolean) from public, anon;
revoke execute on function public.unlink_prospect_guardian(uuid, text, uuid) from public, anon;

grant execute on function public.create_prospect_record(uuid, text, jsonb) to authenticated;
grant execute on function public.update_prospect_record(uuid, text, uuid, jsonb) to authenticated;
grant execute on function public.archive_prospect_record(uuid, text, uuid) to authenticated;
grant execute on function public.link_prospect_guardian(uuid, text, uuid, uuid, text, boolean) to authenticated;
grant execute on function public.unlink_prospect_guardian(uuid, text, uuid) to authenticated;
