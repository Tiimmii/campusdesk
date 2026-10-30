-- S10-1 (Epic 6, Story 6.1): Configure fee categories, payment categories, and
-- fee structures.
--
-- First real story against the `finance` domain module - it exists today only
-- as a placeholder (`is_future_domain = true`, see
-- supabase/seeds/001_platform_catalog.sql). This migration makes it real,
-- mirroring 000018_student_records_foundation.sql (records) and
-- 000035_admissions_requirements_configuration.sql (admissions) exact
-- precedent for flipping a module from placeholder to real.

-- ---------------------------------------------------------------------------
-- Flip the finance module from placeholder to real
-- ---------------------------------------------------------------------------

update public.modules
set is_future_domain = false,
    updated_at = now()
where slug = 'finance';

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('finance.fees.read', 'finance', 'fees', 'read', 'Read tenant fee categories, payment categories, and fee structures.', 'standard'),
    ('finance.fees.manage', 'finance', 'fees', 'manage', 'Create, update, archive, and delete tenant fee categories, payment categories, and fee structures.', 'sensitive')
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
    ('school_administrator', 'finance.fees.read', true),
    ('school_administrator', 'finance.fees.manage', true),
    ('accountant', 'finance.fees.read', true),
    ('accountant', 'finance.fees.manage', true)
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
-- Authorization helper (mirrors resolve_admission_period_actor)
-- ---------------------------------------------------------------------------

create or replace function public.resolve_finance_actor(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  actor_profile_id uuid,
  actor_auth_user_id uuid,
  membership_id uuid,
  module_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_membership_id uuid;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'FINANCE_PROFILE_REQUIRED';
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
    raise exception 'FINANCE_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'FINANCE_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'FINANCE_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'finance') then
    raise exception 'FINANCE_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'finance.fees.manage') then
    raise exception 'FINANCE_FORBIDDEN';
  end if;

  select m.id
  into v_membership_id
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_module_id
  from public.modules mo
  where mo.slug = 'finance'
    and mo.is_active = true;

  if v_module_id is null then
    raise exception 'FINANCE_AUDIT_MODULE_NOT_FOUND';
  end if;

  return query select v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_module_id;
end;
$$;

revoke all on function public.resolve_finance_actor(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- fee_categories
-- ---------------------------------------------------------------------------

create table public.fee_categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  description text check (description is null or char_length(description) <= 2000),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fee_categories_tenant_name_key unique (tenant_id, name)
);

create index idx_fee_categories_tenant_status on public.fee_categories (tenant_id, status);
create trigger fee_categories_set_updated_at
before update on public.fee_categories
for each row execute function public.set_updated_at();

-- Required before fee_structures' tenant-scoped composite FK below can
-- reference (tenant_id, id): Postgres requires a unique index on the exact
-- referenced column set to exist first. Must be created here, ahead of
-- fee_structures, not after it.
create unique index if not exists uidx_fee_categories_tenant_id
  on public.fee_categories (tenant_id, id);

alter table public.fee_categories enable row level security;
create policy fee_categories_select_permitted
on public.fee_categories for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'finance')
  and public.has_tenant_permission(tenant_id, 'finance.fees.read')
);
revoke all on public.fee_categories from public, anon, authenticated;
grant select on public.fee_categories to authenticated;

-- ---------------------------------------------------------------------------
-- payment_categories
-- ---------------------------------------------------------------------------

create table public.payment_categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  description text check (description is null or char_length(description) <= 2000),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_categories_tenant_name_key unique (tenant_id, name)
);

create index idx_payment_categories_tenant_status on public.payment_categories (tenant_id, status);
create trigger payment_categories_set_updated_at
before update on public.payment_categories
for each row execute function public.set_updated_at();

alter table public.payment_categories enable row level security;
create policy payment_categories_select_permitted
on public.payment_categories for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'finance')
  and public.has_tenant_permission(tenant_id, 'finance.fees.read')
);
revoke all on public.payment_categories from public, anon, authenticated;
grant select on public.payment_categories to authenticated;

-- ---------------------------------------------------------------------------
-- fee_structures
--
-- Academic scope (session/term/level/department) is optional: a null value on
-- any of these columns means "applies tenant-wide" for that dimension. Simple
-- single-column FKs on delete set null, mirroring students.academic_level_id/
-- department_id's exact precedent (not the composite tenant-scoped FK pattern
-- admissions_assessments uses, since that pattern breaks "on delete set null"
-- semantics for optional multi-column scope - it would null out every scope
-- column together instead of just the deleted one). Tenant match for any
-- supplied academic-structure ID is validated inside the RPCs instead.
-- ---------------------------------------------------------------------------

create table public.fee_structures (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  fee_category_id uuid not null,
  name text not null check (char_length(trim(name)) between 1 and 160),
  amount numeric not null check (amount > 0),
  academic_session_id uuid references public.academic_sessions(id) on delete set null,
  academic_term_id uuid references public.academic_terms(id) on delete set null,
  academic_level_id uuid references public.academic_levels(id) on delete set null,
  department_id uuid references public.departments(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fee_structures_tenant_category_fk
    foreign key (tenant_id, fee_category_id)
    references public.fee_categories(tenant_id, id) on delete restrict,
  constraint fee_structures_term_requires_session
    check (academic_term_id is null or academic_session_id is not null)
);

create index idx_fee_structures_tenant_status on public.fee_structures (tenant_id, status);
create index idx_fee_structures_tenant_category on public.fee_structures (tenant_id, fee_category_id);
create index idx_fee_structures_tenant_level on public.fee_structures (tenant_id, academic_level_id);
create index idx_fee_structures_tenant_department on public.fee_structures (tenant_id, department_id);
create trigger fee_structures_set_updated_at
before update on public.fee_structures
for each row execute function public.set_updated_at();

alter table public.fee_structures enable row level security;
create policy fee_structures_select_permitted
on public.fee_structures for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'finance')
  and public.has_tenant_permission(tenant_id, 'finance.fees.read')
);
revoke all on public.fee_structures from public, anon, authenticated;
grant select on public.fee_structures to authenticated;

-- ---------------------------------------------------------------------------
-- fee_categories RPCs
-- ---------------------------------------------------------------------------

create or replace function public.create_fee_category(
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
  v_actor record;
  v_name text := nullif(trim(p_payload->>'name'), '');
  v_description text := nullif(trim(p_payload->>'description'), '');
  v_id uuid;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  if v_name is null then
    raise exception 'FINANCE_FEE_CATEGORY_NAME_REQUIRED';
  end if;

  insert into public.fee_categories (tenant_id, name, description)
  values (p_tenant_id, v_name, v_description)
  returning fee_categories.id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.fee_category.created', 'fee_category', v_id, 'success', 'server_action',
    jsonb_build_object('name', v_name, 'description', v_description),
    jsonb_build_object('description', 'Fee category was created through the finance RPC.')
  );

  return query select v_id;
exception
  when unique_violation then
    raise exception 'FINANCE_FEE_CATEGORY_DUPLICATE_NAME';
end;
$$;

create or replace function public.update_fee_category(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_existing public.fee_categories%rowtype;
  v_name text := nullif(trim(p_payload->>'name'), '');
  v_description text := nullif(trim(p_payload->>'description'), '');
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.fee_categories fc
  where fc.id = p_id and fc.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'FINANCE_FEE_CATEGORY_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'FINANCE_FEE_CATEGORY_STALE';
  end if;
  if v_name is null then
    raise exception 'FINANCE_FEE_CATEGORY_NAME_REQUIRED';
  end if;

  begin
    update public.fee_categories
    set name = v_name,
        description = v_description
    where fee_categories.id = p_id;
  exception
    when unique_violation then
      raise exception 'FINANCE_FEE_CATEGORY_DUPLICATE_NAME';
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.fee_category.updated', 'fee_category', p_id, 'success', 'server_action',
    jsonb_build_object('name', v_existing.name, 'description', v_existing.description),
    jsonb_build_object('name', v_name, 'description', v_description),
    jsonb_build_object('description', 'Fee category was updated through the finance RPC.')
  );

  return query select p_id;
end;
$$;

create or replace function public.archive_fee_category(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.fee_categories%rowtype;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.fee_categories fc
  where fc.id = p_id and fc.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'FINANCE_FEE_CATEGORY_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'FINANCE_FEE_CATEGORY_STALE';
  end if;
  if v_existing.status = 'archived' then
    raise exception 'FINANCE_FEE_CATEGORY_ALREADY_ARCHIVED';
  end if;

  update public.fee_categories
  set status = 'archived'
  where fee_categories.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.fee_category.archived', 'fee_category', p_id, 'success', 'server_action',
    jsonb_build_object('status', v_existing.status),
    jsonb_build_object('status', 'archived'),
    jsonb_build_object('description', 'Fee category was archived through the finance RPC.')
  );

  return query select p_id;
end;
$$;

-- Deletion is a hard block, not a guarded-with-confirmation action, when any
-- fee_structures reference this category: fee_structures_tenant_category_fk
-- is `on delete restrict`, and a fee structure without a category is not a
-- meaningful state, unlike Story 9.6's admission_periods (where prospects
-- safely survive with a null period reference). Archive is the only path
-- once a category is in use.
create or replace function public.delete_fee_category(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.fee_categories%rowtype;
  v_fee_structure_count integer;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.fee_categories fc
  where fc.id = p_id and fc.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'FINANCE_FEE_CATEGORY_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'FINANCE_FEE_CATEGORY_STALE';
  end if;

  select count(*) into v_fee_structure_count
  from public.fee_structures fs
  where fs.tenant_id = p_tenant_id and fs.fee_category_id = p_id;

  if v_fee_structure_count > 0 then
    raise exception 'FINANCE_FEE_CATEGORY_HAS_FEE_STRUCTURES';
  end if;

  begin
    delete from public.fee_categories where id = p_id and tenant_id = p_tenant_id;
  exception
    when foreign_key_violation then
      -- A fee structure could have been created referencing this category
      -- between the count check above and this delete (concurrent write);
      -- surface the same friendly error instead of a raw FK violation.
      raise exception 'FINANCE_FEE_CATEGORY_HAS_FEE_STRUCTURES';
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.fee_category.deleted', 'fee_category', p_id, 'success', 'server_action',
    to_jsonb(v_existing), null,
    jsonb_build_object('description', 'Fee category was deleted through the finance RPC (no fee structures referenced it).')
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- payment_categories RPCs (identical shape to fee_categories; nothing
-- references payment_categories yet in this story's scope, so delete has no
-- blocking condition today - Story 6.3's payments table will add one).
-- ---------------------------------------------------------------------------

create or replace function public.create_payment_category(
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
  v_actor record;
  v_name text := nullif(trim(p_payload->>'name'), '');
  v_description text := nullif(trim(p_payload->>'description'), '');
  v_id uuid;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  if v_name is null then
    raise exception 'FINANCE_PAYMENT_CATEGORY_NAME_REQUIRED';
  end if;

  insert into public.payment_categories (tenant_id, name, description)
  values (p_tenant_id, v_name, v_description)
  returning payment_categories.id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.payment_category.created', 'payment_category', v_id, 'success', 'server_action',
    jsonb_build_object('name', v_name, 'description', v_description),
    jsonb_build_object('description', 'Payment category was created through the finance RPC.')
  );

  return query select v_id;
exception
  when unique_violation then
    raise exception 'FINANCE_PAYMENT_CATEGORY_DUPLICATE_NAME';
end;
$$;

create or replace function public.update_payment_category(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_existing public.payment_categories%rowtype;
  v_name text := nullif(trim(p_payload->>'name'), '');
  v_description text := nullif(trim(p_payload->>'description'), '');
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.payment_categories pc
  where pc.id = p_id and pc.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'FINANCE_PAYMENT_CATEGORY_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'FINANCE_PAYMENT_CATEGORY_STALE';
  end if;
  if v_name is null then
    raise exception 'FINANCE_PAYMENT_CATEGORY_NAME_REQUIRED';
  end if;

  begin
    update public.payment_categories
    set name = v_name,
        description = v_description
    where payment_categories.id = p_id;
  exception
    when unique_violation then
      raise exception 'FINANCE_PAYMENT_CATEGORY_DUPLICATE_NAME';
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.payment_category.updated', 'payment_category', p_id, 'success', 'server_action',
    jsonb_build_object('name', v_existing.name, 'description', v_existing.description),
    jsonb_build_object('name', v_name, 'description', v_description),
    jsonb_build_object('description', 'Payment category was updated through the finance RPC.')
  );

  return query select p_id;
end;
$$;

create or replace function public.archive_payment_category(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.payment_categories%rowtype;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.payment_categories pc
  where pc.id = p_id and pc.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'FINANCE_PAYMENT_CATEGORY_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'FINANCE_PAYMENT_CATEGORY_STALE';
  end if;
  if v_existing.status = 'archived' then
    raise exception 'FINANCE_PAYMENT_CATEGORY_ALREADY_ARCHIVED';
  end if;

  update public.payment_categories
  set status = 'archived'
  where payment_categories.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.payment_category.archived', 'payment_category', p_id, 'success', 'server_action',
    jsonb_build_object('status', v_existing.status),
    jsonb_build_object('status', 'archived'),
    jsonb_build_object('description', 'Payment category was archived through the finance RPC.')
  );

  return query select p_id;
end;
$$;

create or replace function public.delete_payment_category(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.payment_categories%rowtype;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.payment_categories pc
  where pc.id = p_id and pc.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'FINANCE_PAYMENT_CATEGORY_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'FINANCE_PAYMENT_CATEGORY_STALE';
  end if;

  -- No table references payment_categories yet in this story's scope
  -- (Story 6.3's payments table will add the blocking check here).
  delete from public.payment_categories where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.payment_category.deleted', 'payment_category', p_id, 'success', 'server_action',
    to_jsonb(v_existing), null,
    jsonb_build_object('description', 'Payment category was deleted through the finance RPC.')
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- fee_structures RPCs
-- ---------------------------------------------------------------------------

-- security definer bypasses RLS, so this must gate on resolve_finance_actor
-- like every other write path in this migration - Story 9.6's review found a
-- security definer count function shipped with no tenant-authorization
-- check, and that mistake must not repeat here.
create or replace function public.fee_structure_affected_student_count(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_fee_structure public.fee_structures%rowtype;
  v_count integer;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  select * into v_fee_structure
  from public.fee_structures fs
  where fs.id = p_id and fs.tenant_id = p_tenant_id;

  if v_fee_structure.id is null then
    raise exception 'FINANCE_FEE_STRUCTURE_NOT_FOUND';
  end if;

  -- academic_session_id/academic_term_id have no corresponding column on
  -- students (a point-in-time roster has no notion of "session"), so only
  -- level/department narrow the affected-student count; a fee structure with
  -- both null applies tenant-wide.
  select count(*) into v_count
  from public.students s
  where s.tenant_id = p_tenant_id
    and s.deleted_at is null
    and (v_fee_structure.academic_level_id is null or s.academic_level_id = v_fee_structure.academic_level_id)
    and (v_fee_structure.department_id is null or s.department_id = v_fee_structure.department_id);

  return v_count;
end;
$$;

create or replace function public.create_fee_structure(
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
  v_actor record;
  v_fee_category_id uuid := nullif(p_payload->>'fee_category_id', '')::uuid;
  v_name text := nullif(trim(p_payload->>'name'), '');
  v_amount numeric := nullif(p_payload->>'amount', '')::numeric;
  v_session uuid := nullif(p_payload->>'academic_session_id', '')::uuid;
  v_term uuid := nullif(p_payload->>'academic_term_id', '')::uuid;
  v_level uuid := nullif(p_payload->>'academic_level_id', '')::uuid;
  v_department uuid := nullif(p_payload->>'department_id', '')::uuid;
  v_id uuid;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  if v_name is null then
    raise exception 'FINANCE_FEE_STRUCTURE_NAME_REQUIRED';
  end if;
  if v_amount is null or v_amount <= 0 then
    raise exception 'FINANCE_FEE_STRUCTURE_INVALID_AMOUNT';
  end if;
  if v_fee_category_id is null or not exists (
    select 1 from public.fee_categories fc
    where fc.id = v_fee_category_id and fc.tenant_id = p_tenant_id and fc.status = 'active'
  ) then
    raise exception 'FINANCE_FEE_STRUCTURE_INVALID_FEE_CATEGORY';
  end if;
  if v_term is not null and v_session is null then
    raise exception 'FINANCE_FEE_STRUCTURE_TERM_REQUIRES_SESSION';
  end if;
  if v_session is not null and not exists (
    select 1 from public.academic_sessions s where s.id = v_session and s.tenant_id = p_tenant_id
  ) then
    raise exception 'FINANCE_FEE_STRUCTURE_INVALID_ACADEMIC_CONTEXT';
  end if;
  if v_term is not null and not exists (
    select 1 from public.academic_terms t
    where t.id = v_term and t.tenant_id = p_tenant_id and t.session_id = v_session
  ) then
    raise exception 'FINANCE_FEE_STRUCTURE_INVALID_ACADEMIC_CONTEXT';
  end if;
  if v_level is not null and not exists (
    select 1 from public.academic_levels l where l.id = v_level and l.tenant_id = p_tenant_id
  ) then
    raise exception 'FINANCE_FEE_STRUCTURE_INVALID_ACADEMIC_CONTEXT';
  end if;
  if v_department is not null and not exists (
    select 1 from public.departments d where d.id = v_department and d.tenant_id = p_tenant_id
  ) then
    raise exception 'FINANCE_FEE_STRUCTURE_INVALID_ACADEMIC_CONTEXT';
  end if;

  insert into public.fee_structures (
    tenant_id, fee_category_id, name, amount,
    academic_session_id, academic_term_id, academic_level_id, department_id
  ) values (
    p_tenant_id, v_fee_category_id, v_name, v_amount,
    v_session, v_term, v_level, v_department
  ) returning fee_structures.id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.fee_structure.created', 'fee_structure', v_id, 'success', 'server_action',
    p_payload,
    jsonb_build_object('description', 'Fee structure was created through the finance RPC.')
  );

  return query select v_id;
end;
$$;

create or replace function public.update_fee_structure(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_existing public.fee_structures%rowtype;
  v_fee_category_id uuid := nullif(p_payload->>'fee_category_id', '')::uuid;
  v_name text := nullif(trim(p_payload->>'name'), '');
  v_amount numeric := nullif(p_payload->>'amount', '')::numeric;
  v_session uuid := nullif(p_payload->>'academic_session_id', '')::uuid;
  v_term uuid := nullif(p_payload->>'academic_term_id', '')::uuid;
  v_level uuid := nullif(p_payload->>'academic_level_id', '')::uuid;
  v_department uuid := nullif(p_payload->>'department_id', '')::uuid;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.fee_structures fs
  where fs.id = p_id and fs.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'FINANCE_FEE_STRUCTURE_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'FINANCE_FEE_STRUCTURE_STALE';
  end if;
  if v_name is null then
    raise exception 'FINANCE_FEE_STRUCTURE_NAME_REQUIRED';
  end if;
  if v_amount is null or v_amount <= 0 then
    raise exception 'FINANCE_FEE_STRUCTURE_INVALID_AMOUNT';
  end if;
  if v_fee_category_id is null or not exists (
    select 1 from public.fee_categories fc
    where fc.id = v_fee_category_id and fc.tenant_id = p_tenant_id and fc.status = 'active'
  ) then
    raise exception 'FINANCE_FEE_STRUCTURE_INVALID_FEE_CATEGORY';
  end if;
  if v_term is not null and v_session is null then
    raise exception 'FINANCE_FEE_STRUCTURE_TERM_REQUIRES_SESSION';
  end if;
  if v_session is not null and not exists (
    select 1 from public.academic_sessions s where s.id = v_session and s.tenant_id = p_tenant_id
  ) then
    raise exception 'FINANCE_FEE_STRUCTURE_INVALID_ACADEMIC_CONTEXT';
  end if;
  if v_term is not null and not exists (
    select 1 from public.academic_terms t
    where t.id = v_term and t.tenant_id = p_tenant_id and t.session_id = v_session
  ) then
    raise exception 'FINANCE_FEE_STRUCTURE_INVALID_ACADEMIC_CONTEXT';
  end if;
  if v_level is not null and not exists (
    select 1 from public.academic_levels l where l.id = v_level and l.tenant_id = p_tenant_id
  ) then
    raise exception 'FINANCE_FEE_STRUCTURE_INVALID_ACADEMIC_CONTEXT';
  end if;
  if v_department is not null and not exists (
    select 1 from public.departments d where d.id = v_department and d.tenant_id = p_tenant_id
  ) then
    raise exception 'FINANCE_FEE_STRUCTURE_INVALID_ACADEMIC_CONTEXT';
  end if;

  update public.fee_structures
  set fee_category_id = v_fee_category_id,
      name = v_name,
      amount = v_amount,
      academic_session_id = v_session,
      academic_term_id = v_term,
      academic_level_id = v_level,
      department_id = v_department
  where fee_structures.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.fee_structure.updated', 'fee_structure', p_id, 'success', 'server_action',
    to_jsonb(v_existing), p_payload,
    jsonb_build_object('description', 'Fee structure was updated through the finance RPC.')
  );

  return query select p_id;
end;
$$;

create or replace function public.archive_fee_structure(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.fee_structures%rowtype;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.fee_structures fs
  where fs.id = p_id and fs.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'FINANCE_FEE_STRUCTURE_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'FINANCE_FEE_STRUCTURE_STALE';
  end if;
  if v_existing.status = 'archived' then
    raise exception 'FINANCE_FEE_STRUCTURE_ALREADY_ARCHIVED';
  end if;

  update public.fee_structures
  set status = 'archived'
  where fee_structures.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.fee_structure.archived', 'fee_structure', p_id, 'success', 'server_action',
    jsonb_build_object('status', v_existing.status),
    jsonb_build_object('status', 'archived'),
    jsonb_build_object('description', 'Fee structure was archived through the finance RPC.')
  );

  return query select p_id;
end;
$$;

-- No table references fee_structures yet in this story's scope (Story 6.3's
-- payments table will); deletion is unconditional today.
create or replace function public.delete_fee_structure(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.fee_structures%rowtype;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.fee_structures fs
  where fs.id = p_id and fs.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'FINANCE_FEE_STRUCTURE_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'FINANCE_FEE_STRUCTURE_STALE';
  end if;

  delete from public.fee_structures where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.fee_structure.deleted', 'fee_structure', p_id, 'success', 'server_action',
    to_jsonb(v_existing), null,
    jsonb_build_object('description', 'Fee structure was deleted through the finance RPC.')
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function public.create_fee_category(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.update_fee_category(uuid, text, uuid, timestamptz, jsonb) from public, anon, authenticated;
revoke all on function public.archive_fee_category(uuid, text, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.delete_fee_category(uuid, text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.create_fee_category(uuid, text, jsonb) to authenticated;
grant execute on function public.update_fee_category(uuid, text, uuid, timestamptz, jsonb) to authenticated;
grant execute on function public.archive_fee_category(uuid, text, uuid, timestamptz) to authenticated;
grant execute on function public.delete_fee_category(uuid, text, uuid, timestamptz) to authenticated;

revoke all on function public.create_payment_category(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.update_payment_category(uuid, text, uuid, timestamptz, jsonb) from public, anon, authenticated;
revoke all on function public.archive_payment_category(uuid, text, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.delete_payment_category(uuid, text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.create_payment_category(uuid, text, jsonb) to authenticated;
grant execute on function public.update_payment_category(uuid, text, uuid, timestamptz, jsonb) to authenticated;
grant execute on function public.archive_payment_category(uuid, text, uuid, timestamptz) to authenticated;
grant execute on function public.delete_payment_category(uuid, text, uuid, timestamptz) to authenticated;

revoke all on function public.fee_structure_affected_student_count(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.create_fee_structure(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.update_fee_structure(uuid, text, uuid, timestamptz, jsonb) from public, anon, authenticated;
revoke all on function public.archive_fee_structure(uuid, text, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.delete_fee_structure(uuid, text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.fee_structure_affected_student_count(uuid, text, uuid) to authenticated;
grant execute on function public.create_fee_structure(uuid, text, jsonb) to authenticated;
grant execute on function public.update_fee_structure(uuid, text, uuid, timestamptz, jsonb) to authenticated;
grant execute on function public.archive_fee_structure(uuid, text, uuid, timestamptz) to authenticated;
grant execute on function public.delete_fee_structure(uuid, text, uuid, timestamptz) to authenticated;

comment on table public.fee_categories is 'Tenant-owned catalog of what a fee is for (e.g. Tuition, Transport).';
comment on table public.payment_categories is 'Tenant-owned catalog of how a payment was made (e.g. Cash, Bank Transfer). Consumed by Story 6.3.';
comment on table public.fee_structures is 'Tenant-owned chargeable fee amounts, optionally scoped to academic session/term/level/department.';
