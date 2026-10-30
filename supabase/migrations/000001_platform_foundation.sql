create extension if not exists pgcrypto with schema extensions;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.user_profiles (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  email text,
  display_name text,
  first_name text,
  last_name text,
  phone text,
  avatar_url text,
  status text not null default 'active' check (status in ('active', 'invited', 'disabled', 'archived')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  display_name text not null,
  legal_name text,
  tenant_type text not null default 'school' check (tenant_type in ('platform', 'school')),
  school_type text,
  status text not null default 'setup' check (status in ('setup', 'active', 'suspended', 'archived')),
  country_code text,
  time_zone text not null default 'Africa/Lagos',
  subscription_status text not null default 'trial' check (subscription_status in ('trial', 'active', 'past_due', 'suspended', 'cancelled')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint tenants_slug_format check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$')
);

create table public.modules (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  display_name text not null,
  description text,
  category text not null default 'platform',
  is_active boolean not null default true,
  is_future_domain boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint modules_slug_format check (slug ~ '^[a-z0-9]+(?:_[a-z0-9]+)*$|^[a-z0-9]+(?:-[a-z0-9]+)*$')
);

create table public.role_templates (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  display_name text not null,
  description text,
  template_scope text not null check (template_scope in ('platform', 'tenant')),
  is_system_template boolean not null default true,
  is_assignable boolean not null default true,
  display_order integer not null default 0,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint role_templates_slug_format check (slug ~ '^[a-z0-9]+(?:_[a-z0-9]+)*$')
);

create table public.permissions (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  module_id uuid references public.modules(id) on delete restrict,
  area text not null,
  action text not null,
  description text not null,
  sensitivity text not null default 'standard' check (sensitivity in ('standard', 'sensitive', 'critical')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint permissions_code_format check (code ~ '^[a-z0-9_]+(?:\.[a-z0-9_]+)+$')
);

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_profile_id uuid not null references public.user_profiles(id) on delete cascade,
  role_template_id uuid not null references public.role_templates(id) on delete restrict,
  status text not null default 'invited' check (status in ('invited', 'active', 'suspended', 'revoked', 'archived')),
  invitation_email text,
  invitation_status text not null default 'not_sent' check (invitation_status in ('not_sent', 'pending', 'accepted', 'failed', 'expired')),
  invited_by_profile_id uuid references public.user_profiles(id) on delete set null,
  invited_at timestamptz,
  activated_at timestamptz,
  scope jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.role_template_permissions (
  id uuid primary key default gen_random_uuid(),
  role_template_id uuid not null references public.role_templates(id) on delete cascade,
  permission_id uuid not null references public.permissions(id) on delete cascade,
  granted boolean not null default true,
  locked boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.tenant_modules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  module_id uuid not null references public.modules(id) on delete restrict,
  status text not null default 'inactive' check (status in ('trial', 'active', 'inactive', 'suspended')),
  enabled_at timestamptz,
  disabled_at timestamptz,
  configured_by_profile_id uuid references public.user_profiles(id) on delete set null,
  configuration jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.access_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id) on delete set null,
  school_name text not null,
  contact_name text not null,
  contact_email text not null,
  contact_phone text,
  school_type text,
  estimated_student_count integer check (estimated_student_count is null or estimated_student_count >= 0),
  modules_of_interest text[] not null default '{}'::text[],
  status text not null default 'pending' check (status in ('pending', 'reviewing', 'approved', 'declined', 'provisioned', 'archived')),
  source_metadata jsonb not null default '{}'::jsonb,
  notes text,
  reviewed_by_profile_id uuid references public.user_profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id) on delete set null,
  actor_profile_id uuid references public.user_profiles(id) on delete set null,
  actor_auth_user_id uuid,
  membership_id uuid references public.memberships(id) on delete set null,
  module_id uuid references public.modules(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  outcome text not null check (outcome in ('success', 'failure', 'denied', 'pending')),
  request_id text,
  ip_address inet,
  user_agent text,
  source text,
  source_metadata jsonb not null default '{}'::jsonb,
  previous_values jsonb,
  new_values jsonb,
  data jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint audit_events_action_format check (action ~ '^[a-z0-9_]+(?:\.[a-z0-9_]+)+$')
);

create unique index uidx_tenants_slug on public.tenants(slug);
create unique index uidx_modules_slug on public.modules(slug);
create unique index uidx_role_templates_slug on public.role_templates(slug);
create unique index uidx_permissions_code on public.permissions(code);
create unique index uidx_memberships_tenant_user_role on public.memberships(tenant_id, user_profile_id, role_template_id);
create unique index uidx_role_template_permissions_pair on public.role_template_permissions(role_template_id, permission_id);
create unique index uidx_tenant_modules_tenant_module on public.tenant_modules(tenant_id, module_id);

create index idx_user_profiles_auth_user_id on public.user_profiles(auth_user_id);
create index idx_tenants_status on public.tenants(status);
create index idx_memberships_tenant_id on public.memberships(tenant_id);
create index idx_memberships_user_profile_id on public.memberships(user_profile_id);
create index idx_memberships_role_template_id on public.memberships(role_template_id);
create index idx_permissions_module_id on public.permissions(module_id);
create index idx_role_template_permissions_permission_id on public.role_template_permissions(permission_id);
create index idx_tenant_modules_tenant_id on public.tenant_modules(tenant_id);
create index idx_tenant_modules_module_id on public.tenant_modules(module_id);
create index idx_access_requests_status on public.access_requests(status);
create index idx_access_requests_tenant_id on public.access_requests(tenant_id);
create index idx_audit_events_tenant_id_occurred_at on public.audit_events(tenant_id, occurred_at desc);
create index idx_audit_events_actor_profile_id on public.audit_events(actor_profile_id);
create index idx_audit_events_entity on public.audit_events(entity_type, entity_id);
create index idx_audit_events_module_id on public.audit_events(module_id);

create trigger user_profiles_set_updated_at
before update on public.user_profiles
for each row execute function public.set_updated_at();

create trigger tenants_set_updated_at
before update on public.tenants
for each row execute function public.set_updated_at();

create trigger modules_set_updated_at
before update on public.modules
for each row execute function public.set_updated_at();

create trigger role_templates_set_updated_at
before update on public.role_templates
for each row execute function public.set_updated_at();

create trigger permissions_set_updated_at
before update on public.permissions
for each row execute function public.set_updated_at();

create trigger memberships_set_updated_at
before update on public.memberships
for each row execute function public.set_updated_at();

create trigger role_template_permissions_set_updated_at
before update on public.role_template_permissions
for each row execute function public.set_updated_at();

create trigger tenant_modules_set_updated_at
before update on public.tenant_modules
for each row execute function public.set_updated_at();

create trigger access_requests_set_updated_at
before update on public.access_requests
for each row execute function public.set_updated_at();

create or replace function public.current_user_profile_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id
  from public.user_profiles
  where auth_user_id = auth.uid()
    and status = 'active'
    and deleted_at is null
  limit 1
$$;

create or replace function public.is_active_member_of_tenant(target_tenant_id uuid)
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
    where m.tenant_id = target_tenant_id
      and up.auth_user_id = auth.uid()
      and up.status = 'active'
      and up.deleted_at is null
      and m.status = 'active'
      and m.deleted_at is null
  )
$$;

create or replace function public.has_platform_role(target_role_slug text)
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
    join public.tenants t on t.id = m.tenant_id
    where up.auth_user_id = auth.uid()
      and up.status = 'active'
      and up.deleted_at is null
      and m.status = 'active'
      and m.deleted_at is null
      and t.tenant_type = 'platform'
      and rt.slug = target_role_slug
  )
$$;

alter table public.user_profiles enable row level security;
alter table public.tenants enable row level security;
alter table public.modules enable row level security;
alter table public.role_templates enable row level security;
alter table public.permissions enable row level security;
alter table public.memberships enable row level security;
alter table public.role_template_permissions enable row level security;
alter table public.tenant_modules enable row level security;
alter table public.access_requests enable row level security;
alter table public.audit_events enable row level security;

create policy user_profiles_select_self
on public.user_profiles for select
to authenticated
using (auth_user_id = auth.uid());

create policy user_profiles_update_self
on public.user_profiles for update
to authenticated
using (auth_user_id = auth.uid())
with check (auth_user_id = auth.uid());

create policy tenants_select_authenticated_member
on public.tenants for select
to authenticated
using (
  public.is_active_member_of_tenant(id)
  or public.has_platform_role('platform_super_admin')
);

create policy modules_select_authenticated_catalog
on public.modules for select
to authenticated
using (is_active = true);

create policy role_templates_select_authenticated_catalog
on public.role_templates for select
to authenticated
using (is_system_template = true);

create policy permissions_select_authenticated_catalog
on public.permissions for select
to authenticated
using (true);

create policy memberships_select_self_or_platform
on public.memberships for select
to authenticated
using (
  user_profile_id = public.current_user_profile_id()
  or public.has_platform_role('platform_super_admin')
);

create policy role_template_permissions_select_authenticated_catalog
on public.role_template_permissions for select
to authenticated
using (true);

create policy tenant_modules_select_authenticated_member
on public.tenant_modules for select
to authenticated
using (
  public.is_active_member_of_tenant(tenant_id)
  or public.has_platform_role('platform_super_admin')
);

create policy access_requests_select_platform
on public.access_requests for select
to authenticated
using (public.has_platform_role('platform_super_admin'));

create policy audit_events_select_authenticated_member
on public.audit_events for select
to authenticated
using (
  (tenant_id is not null and public.is_active_member_of_tenant(tenant_id))
  or public.has_platform_role('platform_super_admin')
);

comment on table public.modules is 'Platform module catalog. Future domain modules attach through tenant_modules without creating domain workflow tables in Sprint 1.';
comment on table public.audit_events is 'Shared audit foundation for platform and future tenant domains. Domain events attach by tenant_id, module_id, entity_type, and entity_id.';
comment on table public.access_requests is 'Public intake persistence target. Request-access UI and route handler are implemented in a later Sprint 1 story.';
