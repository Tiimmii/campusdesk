create or replace function public.update_tenant_module_activation(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_module_slug text,
  p_enabled boolean
)
returns table (
  tenant_id uuid,
  tenant_slug text,
  module_slug text,
  previous_state text,
  new_state text,
  changed_at timestamptz,
  audit_event_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_profile_id uuid;
  v_actor_auth_user_id uuid := auth.uid();
  v_platform_membership_id uuid;
  v_target_tenant public.tenants%rowtype;
  v_module public.modules%rowtype;
  v_platform_module_id uuid;
  v_existing public.tenant_modules%rowtype;
  v_previous_state text := 'inactive';
  v_new_state text := case when p_enabled then 'active' else 'inactive' end;
  v_changed_at timestamptz := now();
  v_audit_event_id uuid;
begin
  if not public.has_platform_role('platform_super_admin') then
    raise exception 'TENANT_MODULE_ACTIVATION_FORBIDDEN';
  end if;

  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = auth.uid()
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'TENANT_MODULE_ACTIVATION_PROFILE_REQUIRED';
  end if;

  select m.id
  into v_platform_membership_id
  from public.memberships m
  join public.role_templates rt on rt.id = m.role_template_id
  join public.tenants t on t.id = m.tenant_id
  where m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
    and rt.slug = 'platform_super_admin'
    and t.tenant_type = 'platform'
    and t.status = 'active'
    and t.deleted_at is null
  limit 1;

  if v_platform_membership_id is null then
    raise exception 'TENANT_MODULE_ACTIVATION_FORBIDDEN';
  end if;

  select *
  into v_target_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.status in ('setup', 'active', 'suspended')
    and t.deleted_at is null;

  if v_target_tenant.id is null then
    raise exception 'TENANT_MODULE_ACTIVATION_TENANT_NOT_FOUND';
  end if;

  select *
  into v_module
  from public.modules m
  where m.slug = p_module_slug
    and m.is_active = true;

  if v_module.id is null then
    raise exception 'TENANT_MODULE_ACTIVATION_MODULE_NOT_FOUND';
  end if;

  select m.id
  into v_platform_module_id
  from public.modules m
  where m.slug = 'platform'
    and m.is_active = true;

  if v_platform_module_id is null then
    raise exception 'TENANT_MODULE_ACTIVATION_AUDIT_MODULE_NOT_FOUND';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_tenant_id::text || ':' || v_module.id::text, 0)
  );

  select *
  into v_existing
  from public.tenant_modules tm
  where tm.tenant_id = p_tenant_id
    and tm.module_id = v_module.id
  for update;

  if v_existing.id is not null then
    v_previous_state := v_existing.status;

    update public.tenant_modules
    set
      status = v_new_state,
      enabled_at = case when p_enabled then v_changed_at else null end,
      disabled_at = case when p_enabled then null else v_changed_at end,
      configured_by_profile_id = v_actor_profile_id,
      updated_at = v_changed_at
    where id = v_existing.id;
  else
    insert into public.tenant_modules (
      tenant_id,
      module_id,
      status,
      enabled_at,
      disabled_at,
      configured_by_profile_id
    )
    values (
      p_tenant_id,
      v_module.id,
      v_new_state,
      case when p_enabled then v_changed_at else null end,
      case when p_enabled then null else v_changed_at end,
      v_actor_profile_id
    );
  end if;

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
    v_platform_membership_id,
    v_platform_module_id,
    'module_activation.updated',
    'module_activation',
    p_tenant_id,
    'success',
    'server_action',
    jsonb_build_object('moduleSlug', p_module_slug, 'status', v_previous_state),
    jsonb_build_object('moduleSlug', p_module_slug, 'status', v_new_state),
    jsonb_build_object(
      'targetModuleSlug', p_module_slug,
      'dashboardImplications', 'Disabled modules are hidden from tenant users.',
      'description', 'Tenant module activation was updated by Platform.'
    )
  )
  returning id into v_audit_event_id;

  return query
  select
    p_tenant_id,
    p_tenant_slug,
    p_module_slug,
    v_previous_state,
    v_new_state,
    v_changed_at,
    v_audit_event_id;
end;
$$;

revoke execute on function public.update_tenant_module_activation(uuid, text, text, boolean)
from public;

revoke execute on function public.update_tenant_module_activation(uuid, text, text, boolean)
from anon;

grant execute on function public.update_tenant_module_activation(uuid, text, text, boolean)
to authenticated;
