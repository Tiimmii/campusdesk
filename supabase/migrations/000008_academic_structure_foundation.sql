-- S4.2: Academic structure foundation (sessions, terms, levels, departments, subjects).
-- "Courses" (epic/PRD wording) is implemented as a label alias of subjects, not a separate table.
-- Write pattern: direct RLS-protected writes (Option A from the story), not a per-entity RPC,
-- since these are simple tenant-scoped list-row creates/updates rather than a single critical
-- profile field. Audit is recorded non-transactionally via recordAuditEvent() from the Server
-- Action layer, matching the existing access_requests decision pattern.

create or replace function public.has_tenant_permission(
  target_tenant_id uuid,
  target_permission_code text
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
    join public.role_template_permissions rtp on rtp.role_template_id = rt.id
    join public.permissions p on p.id = rtp.permission_id
    where m.tenant_id = target_tenant_id
      and up.auth_user_id = auth.uid()
      and up.status = 'active'
      and up.deleted_at is null
      and m.status = 'active'
      and m.deleted_at is null
      and p.code = target_permission_code
      and rtp.granted = true
  )
$$;

comment on function public.has_tenant_permission(uuid, text)
is 'Stable, reusable RLS helper: true if the authenticated actor has an active membership in target_tenant_id that grants target_permission_code. Mirrors has_platform_role()/is_active_member_of_tenant(). Intended for reuse by S4.3-S4.5 and beyond - keep name/signature stable.';

create table public.academic_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  start_date date,
  end_date date,
  status text not null default 'upcoming'
    check (status in ('upcoming', 'active', 'closed', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint academic_sessions_tenant_name_key unique (tenant_id, name)
);

create table public.academic_terms (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  session_id uuid not null references public.academic_sessions(id) on delete restrict,
  name text not null,
  sequence smallint not null,
  start_date date,
  end_date date,
  status text not null default 'upcoming'
    check (status in ('upcoming', 'active', 'closed', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint academic_terms_tenant_session_sequence_key unique (tenant_id, session_id, sequence)
);

create table public.academic_levels (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  category text,
  sequence integer not null default 0,
  status text not null default 'active'
    check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint academic_levels_tenant_name_key unique (tenant_id, name)
);

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  status text not null default 'active'
    check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint departments_tenant_name_key unique (tenant_id, name)
);

create table public.subjects (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  department_id uuid references public.departments(id) on delete set null,
  status text not null default 'active'
    check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subjects_tenant_name_key unique (tenant_id, name)
);

create index academic_terms_tenant_session_idx on public.academic_terms (tenant_id, session_id);
create index subjects_tenant_department_idx on public.subjects (tenant_id, department_id);

create trigger academic_sessions_set_updated_at
before update on public.academic_sessions
for each row execute function public.set_updated_at();

create trigger academic_terms_set_updated_at
before update on public.academic_terms
for each row execute function public.set_updated_at();

create trigger academic_levels_set_updated_at
before update on public.academic_levels
for each row execute function public.set_updated_at();

create trigger departments_set_updated_at
before update on public.departments
for each row execute function public.set_updated_at();

create trigger subjects_set_updated_at
before update on public.subjects
for each row execute function public.set_updated_at();

alter table public.academic_sessions enable row level security;
alter table public.academic_terms enable row level security;
alter table public.academic_levels enable row level security;
alter table public.departments enable row level security;
alter table public.subjects enable row level security;

-- academic_sessions policies
create policy academic_sessions_select_permitted
on public.academic_sessions for select
to authenticated
using (public.has_tenant_permission(tenant_id, 'academic_structure.read'));

create policy academic_sessions_insert_permitted
on public.academic_sessions for insert
to authenticated
with check (public.has_tenant_permission(tenant_id, 'academic_structure.manage'));

create policy academic_sessions_update_permitted
on public.academic_sessions for update
to authenticated
using (public.has_tenant_permission(tenant_id, 'academic_structure.manage'))
with check (public.has_tenant_permission(tenant_id, 'academic_structure.manage'));

-- academic_terms policies
create policy academic_terms_select_permitted
on public.academic_terms for select
to authenticated
using (public.has_tenant_permission(tenant_id, 'academic_structure.read'));

create policy academic_terms_insert_permitted
on public.academic_terms for insert
to authenticated
with check (public.has_tenant_permission(tenant_id, 'academic_structure.manage'));

create policy academic_terms_update_permitted
on public.academic_terms for update
to authenticated
using (public.has_tenant_permission(tenant_id, 'academic_structure.manage'))
with check (public.has_tenant_permission(tenant_id, 'academic_structure.manage'));

-- academic_levels policies
create policy academic_levels_select_permitted
on public.academic_levels for select
to authenticated
using (public.has_tenant_permission(tenant_id, 'academic_structure.read'));

create policy academic_levels_insert_permitted
on public.academic_levels for insert
to authenticated
with check (public.has_tenant_permission(tenant_id, 'academic_structure.manage'));

create policy academic_levels_update_permitted
on public.academic_levels for update
to authenticated
using (public.has_tenant_permission(tenant_id, 'academic_structure.manage'))
with check (public.has_tenant_permission(tenant_id, 'academic_structure.manage'));

-- departments policies
create policy departments_select_permitted
on public.departments for select
to authenticated
using (public.has_tenant_permission(tenant_id, 'academic_structure.read'));

create policy departments_insert_permitted
on public.departments for insert
to authenticated
with check (public.has_tenant_permission(tenant_id, 'academic_structure.manage'));

create policy departments_update_permitted
on public.departments for update
to authenticated
using (public.has_tenant_permission(tenant_id, 'academic_structure.manage'))
with check (public.has_tenant_permission(tenant_id, 'academic_structure.manage'));

-- subjects policies
create policy subjects_select_permitted
on public.subjects for select
to authenticated
using (public.has_tenant_permission(tenant_id, 'academic_structure.read'));

create policy subjects_insert_permitted
on public.subjects for insert
to authenticated
with check (public.has_tenant_permission(tenant_id, 'academic_structure.manage'));

create policy subjects_update_permitted
on public.subjects for update
to authenticated
using (public.has_tenant_permission(tenant_id, 'academic_structure.manage'))
with check (public.has_tenant_permission(tenant_id, 'academic_structure.manage'));

-- Permission catalog additions (mirrors supabase/seeds/001_platform_catalog.sql conventions;
-- also upserted here so a fresh migration replay seeds them without depending on seed re-run order).
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('academic_structure.read', 'platform', 'academic_structure', 'read', 'Read tenant academic structure (sessions, terms, levels, departments, subjects).', 'standard'),
    ('academic_structure.manage', 'platform', 'academic_structure', 'manage', 'Create, update, and archive tenant academic structure records.', 'sensitive')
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
    ('school_administrator', 'academic_structure.read', true),
    ('school_administrator', 'academic_structure.manage', true),
    ('ict_administrator', 'academic_structure.read', true),
    ('ict_administrator', 'academic_structure.manage', false)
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
