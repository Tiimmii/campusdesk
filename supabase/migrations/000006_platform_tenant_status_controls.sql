with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('tenant_status.manage', 'platform', 'tenant_status', 'manage', 'Suspend and reactivate school tenants.', 'critical')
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
    ('platform_super_admin', 'tenant_status.manage', true)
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

create or replace function public.update_tenant_status(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_next_status text,
  p_reason text
)
returns table (
  tenant_id uuid,
  tenant_slug text,
  previous_status text,
  new_status text,
  reason text,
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
  v_platform_module_id uuid;
  v_previous_status text;
  v_changed_at timestamptz := now();
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_audit_event_id uuid;
begin
  if not public.has_platform_role('platform_super_admin') then
    raise exception 'TENANT_STATUS_UPDATE_FORBIDDEN';
  end if;

  if p_next_status not in ('active', 'suspended') then
    raise exception 'TENANT_STATUS_UPDATE_INVALID_TRANSITION';
  end if;

  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = auth.uid()
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'TENANT_STATUS_UPDATE_PROFILE_REQUIRED';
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
    raise exception 'TENANT_STATUS_UPDATE_FORBIDDEN';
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
    raise exception 'TENANT_STATUS_UPDATE_TENANT_NOT_FOUND';
  end if;

  v_previous_status := v_target_tenant.status;

  if v_previous_status = p_next_status then
    raise exception 'TENANT_STATUS_UPDATE_NOOP';
  end if;

  if not (
    (p_next_status = 'suspended' and v_previous_status in ('setup', 'active'))
    or (p_next_status = 'active' and v_previous_status = 'suspended')
  ) then
    raise exception 'TENANT_STATUS_UPDATE_INVALID_TRANSITION';
  end if;

  if p_next_status = 'suspended' and length(coalesce(v_reason, '')) < 8 then
    raise exception 'TENANT_STATUS_UPDATE_INVALID_TRANSITION';
  end if;

  select m.id
  into v_platform_module_id
  from public.modules m
  where m.slug = 'platform'
    and m.is_active = true;

  if v_platform_module_id is null then
    raise exception 'TENANT_STATUS_UPDATE_AUDIT_MODULE_NOT_FOUND';
  end if;

  update public.tenants
  set status = p_next_status,
      updated_at = v_changed_at
  where id = p_tenant_id;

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
    'tenant_status.updated',
    'tenant',
    p_tenant_id,
    'success',
    'server_action',
    jsonb_build_object('status', v_previous_status),
    jsonb_build_object('status', p_next_status),
    jsonb_build_object(
      'reason', coalesce(v_reason, 'Reactivated by Platform.'),
      'description', 'Tenant status was updated by Platform.'
    )
  )
  returning id into v_audit_event_id;

  return query
  select
    p_tenant_id,
    p_tenant_slug,
    v_previous_status,
    p_next_status,
    coalesce(v_reason, 'Reactivated by Platform.'),
    v_changed_at,
    v_audit_event_id;
end;
$$;

revoke execute on function public.update_tenant_status(uuid, text, text, text)
from public;

revoke execute on function public.update_tenant_status(uuid, text, text, text)
from anon;

grant execute on function public.update_tenant_status(uuid, text, text, text)
to authenticated;
