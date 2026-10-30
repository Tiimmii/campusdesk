-- S4.4: Configure standard role-template permissions (tenant-level override layer).
-- public.role_templates / public.role_template_permissions are a GLOBAL catalog with no
-- tenant_id. This story must never mutate those shared rows directly - doing so would change
-- a role template's permissions for every tenant in the system. Instead, a school's restriction
-- is stored as a tenant-scoped override row that the application layer (src/lib/tenant/context.ts)
-- consults on top of the shared default. Write pattern: security-definer RPC with in-transaction
-- audit insert (S4.1/S4.3's pattern), since this is a single guarded toggle, not a list of
-- independently-creatable records.

create table public.tenant_role_permission_overrides (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  role_template_id uuid not null references public.role_templates(id) on delete cascade,
  permission_id uuid not null references public.permissions(id) on delete cascade,
  granted boolean not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_role_permission_overrides_unique unique (tenant_id, role_template_id, permission_id)
);

create trigger tenant_role_permission_overrides_set_updated_at
before update on public.tenant_role_permission_overrides
for each row execute function public.set_updated_at();

alter table public.tenant_role_permission_overrides enable row level security;

-- SELECT only - all writes go through update_role_template_permission_override() below.
-- Two permitted paths:
-- 1. Admin actors (school_administrator / ict_administrator) who hold .read or .manage may
--    read all override rows for their tenant (matrix UI and audit).
-- 2. Any active tenant member may read override rows for their own role template so that
--    context.ts can resolve their effective permissions correctly. Without this clause,
--    non-admin roles (teacher, HOD, etc.) would receive zero rows and their overrides
--    would be silently ignored during permission resolution.
create policy tenant_role_permission_overrides_select_permitted
on public.tenant_role_permission_overrides for select
to authenticated
using (
  public.has_tenant_permission(tenant_id, 'role_template_permission.read')
  or public.has_tenant_permission(tenant_id, 'role_template_permission.manage')
  or exists (
    select 1
    from public.memberships m
    join public.user_profiles up on up.id = m.user_profile_id
    where m.tenant_id = tenant_role_permission_overrides.tenant_id
      and m.role_template_id = tenant_role_permission_overrides.role_template_id
      and up.auth_user_id = auth.uid()
      and up.status = 'active'
      and up.deleted_at is null
      and m.status = 'active'
      and m.deleted_at is null
  )
);

create or replace function public.update_role_template_permission_override(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_role_template_slug text,
  p_permission_code text,
  p_granted boolean
)
returns table (
  tenant_id uuid,
  tenant_slug text,
  role_template_slug text,
  permission_code text,
  granted boolean,
  updated_at timestamptz,
  audit_event_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_profile_id uuid;
  v_actor_auth_user_id uuid := auth.uid();
  v_membership_id uuid;
  v_actor_role_template_id uuid;
  v_target_tenant public.tenants%rowtype;
  v_role_template public.role_templates%rowtype;
  v_permission public.permissions%rowtype;
  v_mapping public.role_template_permissions%rowtype;
  v_existing_override public.tenant_role_permission_overrides%rowtype;
  v_current_effective_granted boolean;
  v_platform_module_id uuid;
  v_updated_at timestamptz := now();
  v_previous_values jsonb;
  v_new_values jsonb;
  v_audit_event_id uuid;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = auth.uid()
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ROLE_TEMPLATE_PERMISSION_PROFILE_REQUIRED';
  end if;

  select *
  into v_target_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_target_tenant.id is null then
    raise exception 'ROLE_TEMPLATE_PERMISSION_TENANT_NOT_FOUND';
  end if;

  if v_target_tenant.status = 'suspended' then
    raise exception 'ROLE_TEMPLATE_PERMISSION_TENANT_SUSPENDED';
  end if;

  if v_target_tenant.status not in ('setup', 'active') then
    raise exception 'ROLE_TEMPLATE_PERMISSION_TENANT_NOT_ACTIVE';
  end if;

  select m.id, m.role_template_id
  into v_membership_id, v_actor_role_template_id
  from public.memberships m
  join public.role_templates rt on rt.id = m.role_template_id
  join public.role_template_permissions rtp on rtp.role_template_id = rt.id
  join public.permissions p on p.id = rtp.permission_id
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
    and p.code = 'role_template_permission.manage'
    and rtp.granted = true
  limit 1;

  if v_membership_id is null then
    raise exception 'ROLE_TEMPLATE_PERMISSION_FORBIDDEN';
  end if;

  select *
  into v_role_template
  from public.role_templates rt
  where rt.slug = p_role_template_slug
    and rt.template_scope = 'tenant';

  if v_role_template.id is null then
    raise exception 'ROLE_TEMPLATE_PERMISSION_ROLE_TEMPLATE_NOT_FOUND';
  end if;

  select *
  into v_permission
  from public.permissions p
  where p.code = p_permission_code;

  if v_permission.id is null then
    raise exception 'ROLE_TEMPLATE_PERMISSION_PERMISSION_NOT_FOUND';
  end if;

  select *
  into v_mapping
  from public.role_template_permissions rtp
  where rtp.role_template_id = v_role_template.id
    and rtp.permission_id = v_permission.id;

  if v_mapping.id is null then
    raise exception 'ROLE_TEMPLATE_PERMISSION_MAPPING_NOT_FOUND';
  end if;

  if v_mapping.locked then
    raise exception 'ROLE_TEMPLATE_PERMISSION_LOCKED';
  end if;

  select *
  into v_existing_override
  from public.tenant_role_permission_overrides o
  where o.tenant_id = p_tenant_id
    and o.role_template_id = v_role_template.id
    and o.permission_id = v_permission.id;

  v_current_effective_granted := coalesce(v_existing_override.granted, v_mapping.granted);

  if p_granted = v_current_effective_granted then
    return query
    select
      p_tenant_id,
      p_tenant_slug,
      p_role_template_slug,
      p_permission_code,
      v_current_effective_granted,
      coalesce(v_existing_override.updated_at, v_target_tenant.updated_at),
      null::uuid;
    return;
  end if;

  if v_actor_role_template_id = v_role_template.id
     and p_permission_code = 'role_template_permission.manage'
     and p_granted = false then
    raise exception 'ROLE_TEMPLATE_PERMISSION_SELF_LOCKOUT';
  end if;

  select m.id
  into v_platform_module_id
  from public.modules m
  where m.slug = 'platform'
    and m.is_active = true;

  if v_platform_module_id is null then
    raise exception 'ROLE_TEMPLATE_PERMISSION_AUDIT_MODULE_NOT_FOUND';
  end if;

  v_previous_values := jsonb_build_object(
    'roleTemplateSlug', p_role_template_slug,
    'permissionCode', p_permission_code,
    'granted', v_current_effective_granted
  );

  insert into public.tenant_role_permission_overrides (
    tenant_id,
    role_template_id,
    permission_id,
    granted,
    updated_at
  )
  values (
    p_tenant_id,
    v_role_template.id,
    v_permission.id,
    p_granted,
    v_updated_at
  )
  on conflict on constraint tenant_role_permission_overrides_unique do update
  set granted = excluded.granted,
      updated_at = excluded.updated_at;

  v_new_values := jsonb_build_object(
    'roleTemplateSlug', p_role_template_slug,
    'permissionCode', p_permission_code,
    'granted', p_granted
  );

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
    v_membership_id,
    v_platform_module_id,
    'role_template_permission.updated',
    'role_template_permission',
    v_role_template.id,
    'success',
    'server_action',
    v_previous_values,
    v_new_values,
    jsonb_build_object(
      'description', 'School tenant role-template permission override was updated by a school administrator.',
      'auditContract', 'Override write and audit insert run inside one database function transaction.'
    )
  )
  returning id into v_audit_event_id;

  return query
  select
    p_tenant_id,
    p_tenant_slug,
    p_role_template_slug,
    p_permission_code,
    p_granted,
    v_updated_at,
    v_audit_event_id;
end;
$$;

revoke execute on function public.update_role_template_permission_override(uuid, text, text, text, boolean)
from public;

revoke execute on function public.update_role_template_permission_override(uuid, text, text, text, boolean)
from anon;

grant execute on function public.update_role_template_permission_override(uuid, text, text, text, boolean)
to authenticated;
