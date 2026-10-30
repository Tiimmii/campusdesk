-- S9-1 (Epic 5, Story 5.0): Manage admission periods and lifecycle.
--
-- This migration introduces the admission-period foundation without yet
-- refactoring the completed Sprint 8 public route, requirements, review,
-- assessment, or conversion flows. Story 9.2+ will attach those existing
-- records directly to periods. Until then, this table provides the tenant
-- scoped intake/lifecycle model and backfills a safe default period for
-- tenants that already have tenant-global admissions data.

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

create table public.admission_periods (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  title text not null,
  slug text not null,
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'open', 'closed', 'archived')),
  opens_at timestamptz,
  closes_at timestamptz,
  configuration jsonb not null default '{}'::jsonb,
  created_by uuid references public.user_profiles(id) on delete set null,
  updated_by uuid references public.user_profiles(id) on delete set null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admission_periods_title_not_blank check (char_length(btrim(title)) >= 2),
  constraint admission_periods_slug_route_safe check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  constraint admission_periods_date_window_valid check (
    opens_at is null or closes_at is null or opens_at <= closes_at
  ),
  constraint admission_periods_archived_at_matches_status check (
    (status = 'archived' and archived_at is not null)
    or (status <> 'archived' and archived_at is null)
  )
);

create unique index uidx_admission_periods_tenant_slug_active
  on public.admission_periods (tenant_id, slug);

create index idx_admission_periods_tenant_status_dates
  on public.admission_periods (tenant_id, status, opens_at, closes_at);

create trigger admission_periods_set_updated_at
before update on public.admission_periods
for each row execute function public.set_updated_at();

alter table public.admission_periods enable row level security;

create policy admission_periods_select_permitted
on public.admission_periods for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'admissions')
  and (
    public.has_tenant_permission(tenant_id, 'admissions.periods.read')
    or public.has_tenant_permission(tenant_id, 'admissions.periods.manage')
  )
);

revoke insert, update, delete on public.admission_periods from authenticated;

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('admissions.periods.read', 'admissions', 'periods', 'read', 'Read tenant admission periods.', 'standard'),
    ('admissions.periods.manage', 'admissions', 'periods', 'manage', 'Create, update, close, and archive tenant admission periods.', 'sensitive')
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
    ('school_administrator', 'admissions.periods.read', true),
    ('school_administrator', 'admissions.periods.manage', true),
    ('admissions_officer', 'admissions.periods.read', true),
    ('admissions_officer', 'admissions.periods.manage', true)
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
-- Backfill one default period for existing tenant-global admissions data.
-- ---------------------------------------------------------------------------
-- Backfill one default period for every school tenant that already has
-- admissions_requirements rows or public-admissions prospects. Story 9.2+ will
-- attach records directly to a period; this bridge preserves a visible current
-- intake identity without breaking Sprint 8 screens.

insert into public.admission_periods (tenant_id, title, slug, status, configuration)
select distinct tenant_id, 'Current Admissions', 'current-admissions', 'open',
  jsonb_build_object(
    'backfill', true,
    'source', 'sprint-9-admission-period-foundation',
    'notes', 'Created to bridge existing tenant-global Sprint 8 admissions data into the Admission Period model.'
  )
from (
  select ar.tenant_id
  from public.admissions_requirements ar
  union
  select p.tenant_id
  from public.prospects p
  where p.source_metadata->>'route' = '/api/public-admissions'
) existing_admissions_tenants
on conflict (tenant_id, slug) do nothing;

-- ---------------------------------------------------------------------------
-- Accepting state helper
-- ---------------------------------------------------------------------------

create or replace function public.admission_period_accepting_state(
  p_status text,
  p_opens_at timestamptz,
  p_closes_at timestamptz,
  p_now timestamptz default now()
)
returns table (
  accepting boolean,
  code text,
  message text
)
language sql
stable
set search_path = public
as $$
  select
    case
      when p_status <> 'open' then false
      when p_opens_at is not null and p_now < p_opens_at then false
      when p_closes_at is not null and p_now > p_closes_at then false
      else true
    end as accepting,
    case
      when p_status = 'draft' then 'NOT_OPEN'
      when p_status = 'scheduled' then 'NOT_YET_OPEN'
      when p_status = 'closed' then 'CLOSED'
      when p_status = 'archived' then 'ARCHIVED'
      when p_opens_at is not null and p_now < p_opens_at then 'NOT_YET_OPEN'
      when p_closes_at is not null and p_now > p_closes_at then 'CLOSED'
      else 'ACCEPTING'
    end as code,
    case
      when p_status = 'open'
        and (p_opens_at is null or p_now >= p_opens_at)
        and (p_closes_at is null or p_now <= p_closes_at)
        then 'Public applications open.'
      else 'Public applications unavailable for this admission period.'
    end as message;
$$;

-- ---------------------------------------------------------------------------
-- resolve_admission_period_actor
-- ---------------------------------------------------------------------------

create or replace function public.resolve_admission_period_actor(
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
    raise exception 'ADMISSION_PERIOD_PROFILE_REQUIRED';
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
    raise exception 'ADMISSION_PERIOD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'ADMISSION_PERIOD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ADMISSION_PERIOD_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'admissions') then
    raise exception 'ADMISSION_PERIOD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'admissions.periods.manage') then
    raise exception 'ADMISSION_PERIOD_FORBIDDEN';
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
  where mo.slug = 'admissions'
    and mo.is_active = true;

  if v_module_id is null then
    raise exception 'ADMISSION_PERIOD_AUDIT_MODULE_NOT_FOUND';
  end if;

  return query select v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_module_id;
end;
$$;

revoke all on function public.resolve_admission_period_actor(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Validation helper
-- ---------------------------------------------------------------------------

create or replace function public.normalize_admission_period_payload(
  p_payload jsonb
)
returns table (
  title text,
  slug text,
  status text,
  opens_at timestamptz,
  closes_at timestamptz,
  configuration jsonb
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_title text := btrim(coalesce(p_payload->>'title', ''));
  v_slug text := lower(btrim(coalesce(p_payload->>'slug', '')));
  v_status text := coalesce(nullif(p_payload->>'status', ''), 'draft');
  v_opens_at timestamptz;
  v_closes_at timestamptz;
  v_configuration jsonb;
begin
  if char_length(v_title) < 2 then
    raise exception 'ADMISSION_PERIOD_TITLE_REQUIRED';
  end if;

  if v_slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' then
    raise exception 'ADMISSION_PERIOD_INVALID_SLUG';
  end if;

  if v_status not in ('draft', 'scheduled', 'open', 'closed', 'archived') then
    raise exception 'ADMISSION_PERIOD_INVALID_STATUS';
  end if;

  if v_status = 'archived' then
    raise exception 'ADMISSION_PERIOD_INVALID_STATUS';
  end if;

  begin
    v_opens_at := nullif(p_payload->>'opens_at', '')::timestamptz;
    v_closes_at := nullif(p_payload->>'closes_at', '')::timestamptz;
  exception
    when others then
      raise exception 'ADMISSION_PERIOD_INVALID_DATES';
  end;

  if v_opens_at is not null and v_closes_at is not null and v_opens_at > v_closes_at then
    raise exception 'ADMISSION_PERIOD_INVALID_DATES';
  end if;

  if p_payload ? 'configuration' then
    v_configuration := coalesce(p_payload->'configuration', '{}'::jsonb);
  else
    v_configuration := null;
  end if;

  if v_configuration is not null and jsonb_typeof(v_configuration) <> 'object' then
    raise exception 'ADMISSION_PERIOD_INVALID_CONFIGURATION';
  end if;

  return query select v_title, v_slug, v_status, v_opens_at, v_closes_at, v_configuration;
end;
$$;

revoke all on function public.normalize_admission_period_payload(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- create_admission_period
-- ---------------------------------------------------------------------------

create or replace function public.create_admission_period(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_payload record;
  v_id uuid;
begin
  select * into v_actor
  from public.resolve_admission_period_actor(p_tenant_id, p_tenant_slug);

  select * into v_payload
  from public.normalize_admission_period_payload(p_payload);

  begin
    insert into public.admission_periods (
      tenant_id, title, slug, status, opens_at, closes_at, configuration,
      created_by, updated_by
    )
    values (
      p_tenant_id, v_payload.title, v_payload.slug, v_payload.status,
      v_payload.opens_at, v_payload.closes_at, coalesce(v_payload.configuration, '{}'::jsonb),
      v_actor.actor_profile_id, v_actor.actor_profile_id
    )
    returning admission_periods.id into v_id;
  exception
    when unique_violation then
      raise exception 'ADMISSION_PERIOD_DUPLICATE_SLUG';
    when check_violation then
      raise exception 'ADMISSION_PERIOD_INVALID_PAYLOAD';
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admission_period.created', 'admission_period', v_id, 'success', 'server_action', null,
    jsonb_build_object(
      'title', v_payload.title,
      'slug', v_payload.slug,
      'status', v_payload.status,
      'opensAt', v_payload.opens_at,
      'closesAt', v_payload.closes_at
    ),
    jsonb_build_object(
      'description', 'Admission period was created through the admission-period RPC.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.'
    )
  );

  return query select v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- update_admission_period
-- ---------------------------------------------------------------------------

create or replace function public.update_admission_period(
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
declare
  v_actor record;
  v_payload record;
  v_existing public.admission_periods%rowtype;
begin
  select * into v_actor
  from public.resolve_admission_period_actor(p_tenant_id, p_tenant_slug);

  select *
  into v_existing
  from public.admission_periods ap
  where ap.id = p_id
    and ap.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'ADMISSION_PERIOD_NOT_FOUND';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'ADMISSION_PERIOD_ALREADY_ARCHIVED';
  end if;

  if p_expected_updated_at is not null and v_existing.updated_at <> p_expected_updated_at then
    raise exception 'ADMISSION_PERIOD_STALE';
  end if;

  select * into v_payload
  from public.normalize_admission_period_payload(p_payload);

  begin
    update public.admission_periods
    set title = v_payload.title,
        slug = v_payload.slug,
        status = v_payload.status,
        opens_at = v_payload.opens_at,
        closes_at = v_payload.closes_at,
        configuration = coalesce(v_payload.configuration, v_existing.configuration),
        updated_by = v_actor.actor_profile_id
    where admission_periods.id = p_id;
  exception
    when unique_violation then
      raise exception 'ADMISSION_PERIOD_DUPLICATE_SLUG';
    when check_violation then
      raise exception 'ADMISSION_PERIOD_INVALID_PAYLOAD';
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admission_period.updated', 'admission_period', p_id, 'success', 'server_action',
    jsonb_build_object(
      'title', v_existing.title,
      'slug', v_existing.slug,
      'status', v_existing.status,
      'opensAt', v_existing.opens_at,
      'closesAt', v_existing.closes_at
    ),
    jsonb_build_object(
      'title', v_payload.title,
      'slug', v_payload.slug,
      'status', v_payload.status,
      'opensAt', v_payload.opens_at,
      'closesAt', v_payload.closes_at,
      'configuration', coalesce(v_payload.configuration, v_existing.configuration)
    ),
    jsonb_build_object(
      'description', 'Admission period was updated through the admission-period RPC.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- archive_admission_period
-- ---------------------------------------------------------------------------

create or replace function public.archive_admission_period(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz default null
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.admission_periods%rowtype;
begin
  select * into v_actor
  from public.resolve_admission_period_actor(p_tenant_id, p_tenant_slug);

  select *
  into v_existing
  from public.admission_periods ap
  where ap.id = p_id
    and ap.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'ADMISSION_PERIOD_NOT_FOUND';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'ADMISSION_PERIOD_ALREADY_ARCHIVED';
  end if;

  if p_expected_updated_at is not null and v_existing.updated_at <> p_expected_updated_at then
    raise exception 'ADMISSION_PERIOD_STALE';
  end if;

  update public.admission_periods
  set status = 'archived',
      archived_at = now(),
      updated_by = v_actor.actor_profile_id
  where admission_periods.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admission_period.archived', 'admission_period', p_id, 'success', 'server_action',
    jsonb_build_object('status', v_existing.status, 'archivedAt', v_existing.archived_at),
    jsonb_build_object('status', 'archived', 'archivedAt', now()),
    jsonb_build_object(
      'description', 'Admission period was archived through the admission-period RPC.',
      'auditContract', 'Archive and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

revoke all on function public.create_admission_period(uuid, text, jsonb) from public, anon;
revoke all on function public.update_admission_period(uuid, text, uuid, timestamptz, jsonb) from public, anon;
revoke all on function public.archive_admission_period(uuid, text, uuid, timestamptz) from public, anon;
grant execute on function public.create_admission_period(uuid, text, jsonb) to authenticated;
grant execute on function public.update_admission_period(uuid, text, uuid, timestamptz, jsonb) to authenticated;
grant execute on function public.archive_admission_period(uuid, text, uuid, timestamptz) to authenticated;
grant execute on function public.admission_period_accepting_state(text, timestamptz, timestamptz, timestamptz) to authenticated, anon;

comment on table public.admission_periods is
  'Tenant-owned admissions intake periods with lifecycle, public-link slug identity, date window, and audit-backed management.';
