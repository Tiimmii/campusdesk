with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('institution_profile.manage', 'platform', 'institution_profile', 'manage', 'Configure the school tenant institution profile and type model.', 'sensitive')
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
    ('school_administrator', 'institution_profile.manage', true)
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

create or replace function public.update_tenant_institution_profile(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_display_name text,
  p_legal_name text,
  p_institution_types text[],
  p_primary_institution_type text,
  p_country_code text,
  p_time_zone text
)
returns table (
  tenant_id uuid,
  tenant_slug text,
  display_name text,
  legal_name text,
  school_type text,
  institution_types text[],
  primary_institution_type text,
  country_code text,
  time_zone text,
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
  v_platform_module_id uuid;
  v_display_name text := nullif(trim(coalesce(p_display_name, '')), '');
  v_legal_name text := nullif(trim(coalesce(p_legal_name, '')), '');
  v_country_code text := upper(nullif(trim(coalesce(p_country_code, '')), ''));
  v_time_zone text := nullif(trim(coalesce(p_time_zone, '')), '');
  v_allowed_types text[] := array[
    'nursery',
    'primary',
    'secondary',
    'boarding',
    'day',
    'university',
    'online',
    'hybrid'
  ];
  v_institution_types text[];
  v_primary_institution_type text;
  v_metadata jsonb;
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
    raise exception 'INSTITUTION_PROFILE_PROFILE_REQUIRED';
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
    raise exception 'INSTITUTION_PROFILE_TENANT_NOT_FOUND';
  end if;

  if v_target_tenant.status = 'suspended' then
    raise exception 'INSTITUTION_PROFILE_TENANT_SUSPENDED';
  end if;

  if v_target_tenant.status not in ('setup', 'active') then
    raise exception 'INSTITUTION_PROFILE_TENANT_NOT_ACTIVE';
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
    and p.code = 'institution_profile.manage'
    and rtp.granted = true
  limit 1;

  if v_membership_id is null then
    raise exception 'INSTITUTION_PROFILE_FORBIDDEN';
  end if;

  if v_display_name is null or length(v_display_name) < 2 or length(v_display_name) > 160 then
    raise exception 'INSTITUTION_PROFILE_INVALID_DISPLAY_NAME';
  end if;

  if v_legal_name is not null and length(v_legal_name) > 200 then
    raise exception 'INSTITUTION_PROFILE_INVALID_LEGAL_NAME';
  end if;

  select coalesce(array_agg(distinct normalized_type order by normalized_type), '{}'::text[])
  into v_institution_types
  from (
    select lower(trim(value)) as normalized_type
    from unnest(coalesce(p_institution_types, '{}'::text[])) as value
    where nullif(trim(value), '') is not null
  ) normalized;

  if cardinality(v_institution_types) = 0 then
    raise exception 'INSTITUTION_PROFILE_TYPES_REQUIRED';
  end if;

  if exists (
    select 1
    from unnest(v_institution_types) as institution_type
    where not institution_type = any(v_allowed_types)
  ) then
    raise exception 'INSTITUTION_PROFILE_INVALID_TYPES';
  end if;

  v_primary_institution_type := lower(nullif(trim(coalesce(p_primary_institution_type, '')), ''));

  if v_primary_institution_type is null then
    v_primary_institution_type := v_institution_types[1];
  end if;

  if not v_primary_institution_type = any(v_institution_types) then
    raise exception 'INSTITUTION_PROFILE_INVALID_PRIMARY_TYPE';
  end if;

  if v_country_code is not null and v_country_code !~ '^[A-Z]{2}$' then
    raise exception 'INSTITUTION_PROFILE_INVALID_COUNTRY';
  end if;

  if v_time_zone is null then
    v_time_zone := coalesce(v_target_tenant.time_zone, 'Africa/Lagos');
  end if;

  if length(v_time_zone) > 64
    or v_time_zone !~ '^UTC$|^[A-Za-z]+(?:[_-][A-Za-z]+)?/[A-Za-z0-9_+.-]+(?:/[A-Za-z0-9_+.-]+)?$'
  then
    raise exception 'INSTITUTION_PROFILE_INVALID_TIME_ZONE';
  end if;

  select m.id
  into v_platform_module_id
  from public.modules m
  where m.slug = 'platform'
    and m.is_active = true;

  if v_platform_module_id is null then
    raise exception 'INSTITUTION_PROFILE_AUDIT_MODULE_NOT_FOUND';
  end if;

  v_previous_values := jsonb_build_object(
    'displayName', v_target_tenant.display_name,
    'legalName', v_target_tenant.legal_name,
    'schoolType', v_target_tenant.school_type,
    'institutionTypes', coalesce(
      v_target_tenant.metadata #> '{institution_profile,institutionTypes}',
      to_jsonb(array[]::text[])
    ),
    'primaryInstitutionType', v_target_tenant.metadata #>> '{institution_profile,primaryInstitutionType}',
    'countryCode', v_target_tenant.country_code,
    'timeZone', v_target_tenant.time_zone
  );

  v_metadata := jsonb_set(
    coalesce(v_target_tenant.metadata, '{}'::jsonb),
    '{institution_profile}',
    jsonb_build_object(
      'institutionTypes', to_jsonb(v_institution_types),
      'primaryInstitutionType', v_primary_institution_type,
      'updatedAt', v_updated_at
    ),
    true
  );

  update public.tenants
  set display_name = v_display_name,
      legal_name = v_legal_name,
      school_type = v_primary_institution_type,
      country_code = v_country_code,
      time_zone = v_time_zone,
      metadata = v_metadata,
      updated_at = v_updated_at
  where id = p_tenant_id;

  v_new_values := jsonb_build_object(
    'displayName', v_display_name,
    'legalName', v_legal_name,
    'schoolType', v_primary_institution_type,
    'institutionTypes', to_jsonb(v_institution_types),
    'primaryInstitutionType', v_primary_institution_type,
    'countryCode', v_country_code,
    'timeZone', v_time_zone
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
    'institution_profile.updated',
    'tenant',
    p_tenant_id,
    'success',
    'server_action',
    v_previous_values,
    v_new_values,
    jsonb_build_object(
      'description', 'School tenant institution profile was updated by a school administrator.',
      'auditContract', 'Profile update and audit insert run inside one database function transaction.'
    )
  )
  returning id into v_audit_event_id;

  return query
  select
    p_tenant_id,
    p_tenant_slug,
    v_display_name,
    v_legal_name,
    v_primary_institution_type,
    v_institution_types,
    v_primary_institution_type,
    v_country_code,
    v_time_zone,
    v_updated_at,
    v_audit_event_id;
end;
$$;

revoke execute on function public.update_tenant_institution_profile(uuid, text, text, text, text[], text, text, text)
from public;

revoke execute on function public.update_tenant_institution_profile(uuid, text, text, text, text[], text, text, text)
from anon;

grant execute on function public.update_tenant_institution_profile(uuid, text, text, text, text[], text, text, text)
to authenticated;
