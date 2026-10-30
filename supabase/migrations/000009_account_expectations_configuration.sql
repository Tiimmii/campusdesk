-- S4.3: Parent and student account expectations (tenant-level policy setting).
-- Write pattern: security-definer RPC with in-transaction audit insert (S4.1's
-- pattern), not S4.2's direct-RLS-write pattern, since this is a single row's
-- worth of policy fields per tenant, not a list of independently-creatable
-- records. Granted to school_administrator only (not ict_administrator),
-- matching institution_profile.manage's precedent: this is an
-- institution-identity-level decision, not day-to-day operational
-- configuration.

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('account_expectations.manage', 'platform', 'account_expectations', 'manage', 'Configure whether parent and student accounts are required, optional, or disabled for the school tenant.', 'sensitive')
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
    ('school_administrator', 'account_expectations.manage', true)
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

alter table public.tenants
  add column parent_account_requirement text not null default 'optional'
    check (parent_account_requirement in ('required', 'optional', 'disabled')),
  add column student_account_requirement text not null default 'optional'
    check (student_account_requirement in ('required', 'optional', 'disabled'));

create or replace function public.update_tenant_account_expectations(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_parent_account_requirement text,
  p_student_account_requirement text
)
returns table (
  tenant_id uuid,
  tenant_slug text,
  parent_account_requirement text,
  student_account_requirement text,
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
  v_target_tenant public.tenants%rowtype;
  v_allowed_requirements text[] := array['required', 'optional', 'disabled'];
  v_parent_requirement text := lower(nullif(trim(coalesce(p_parent_account_requirement, '')), ''));
  v_student_requirement text := lower(nullif(trim(coalesce(p_student_account_requirement, '')), ''));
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
    raise exception 'ACCOUNT_EXPECTATIONS_PROFILE_REQUIRED';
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
    raise exception 'ACCOUNT_EXPECTATIONS_TENANT_NOT_FOUND';
  end if;

  if v_target_tenant.status = 'suspended' then
    raise exception 'ACCOUNT_EXPECTATIONS_TENANT_SUSPENDED';
  end if;

  if v_target_tenant.status not in ('setup', 'active') then
    raise exception 'ACCOUNT_EXPECTATIONS_TENANT_NOT_ACTIVE';
  end if;

  select m.id
  into v_membership_id
  from public.memberships m
  join public.role_templates rt on rt.id = m.role_template_id
  join public.role_template_permissions rtp on rtp.role_template_id = rt.id
  join public.permissions p on p.id = rtp.permission_id
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
    and p.code = 'account_expectations.manage'
    and rtp.granted = true
  limit 1;

  if v_membership_id is null then
    raise exception 'ACCOUNT_EXPECTATIONS_FORBIDDEN';
  end if;

  if v_parent_requirement is null or not v_parent_requirement = any(v_allowed_requirements) then
    raise exception 'ACCOUNT_EXPECTATIONS_INVALID_PARENT_REQUIREMENT';
  end if;

  if v_student_requirement is null or not v_student_requirement = any(v_allowed_requirements) then
    raise exception 'ACCOUNT_EXPECTATIONS_INVALID_STUDENT_REQUIREMENT';
  end if;

  if v_parent_requirement = v_target_tenant.parent_account_requirement
     and v_student_requirement = v_target_tenant.student_account_requirement then
    return query
    select
      p_tenant_id,
      p_tenant_slug,
      v_target_tenant.parent_account_requirement,
      v_target_tenant.student_account_requirement,
      v_target_tenant.updated_at,
      null::uuid;
    return;
  end if;

  select m.id
  into v_platform_module_id
  from public.modules m
  where m.slug = 'platform'
    and m.is_active = true;

  if v_platform_module_id is null then
    raise exception 'ACCOUNT_EXPECTATIONS_AUDIT_MODULE_NOT_FOUND';
  end if;

  v_previous_values := jsonb_build_object(
    'parentAccountRequirement', v_target_tenant.parent_account_requirement,
    'studentAccountRequirement', v_target_tenant.student_account_requirement
  );

  update public.tenants
  set parent_account_requirement = v_parent_requirement,
      student_account_requirement = v_student_requirement,
      updated_at = v_updated_at
  where id = p_tenant_id;

  v_new_values := jsonb_build_object(
    'parentAccountRequirement', v_parent_requirement,
    'studentAccountRequirement', v_student_requirement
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
    'account_expectations.updated',
    'tenant',
    p_tenant_id,
    'success',
    'server_action',
    v_previous_values,
    v_new_values,
    jsonb_build_object(
      'description', 'School tenant parent/student account expectations were updated by a school administrator.',
      'auditContract', 'Settings update and audit insert run inside one database function transaction.'
    )
  )
  returning id into v_audit_event_id;

  return query
  select
    p_tenant_id,
    p_tenant_slug,
    v_parent_requirement,
    v_student_requirement,
    v_updated_at,
    v_audit_event_id;
end;
$$;

revoke execute on function public.update_tenant_account_expectations(uuid, text, text, text)
from public;

revoke execute on function public.update_tenant_account_expectations(uuid, text, text, text)
from anon;

grant execute on function public.update_tenant_account_expectations(uuid, text, text, text)
to authenticated;
