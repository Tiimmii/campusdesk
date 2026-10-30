create or replace function public.provision_school_tenant_from_access_request(
  p_request_id uuid,
  p_tenant_display_name text,
  p_tenant_legal_name text,
  p_tenant_slug text,
  p_tenant_status text,
  p_subscription_status text,
  p_school_type text,
  p_country_code text,
  p_time_zone text,
  p_module_slugs text[],
  p_branding_accent_color text,
  p_initial_admin_name text,
  p_initial_admin_email text,
  p_initial_admin_phone text,
  p_actor_profile_id uuid
)
returns table (
  request_id uuid,
  tenant_id uuid,
  tenant_slug text,
  tenant_status text,
  selected_modules text[],
  initial_admin_profile_id uuid,
  initial_admin_membership_id uuid,
  invitation_status text,
  provisioned_at timestamptz,
  previous_access_request_status text,
  previous_access_request_tenant_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.access_requests%rowtype;
  v_tenant public.tenants%rowtype;
  v_profile_id uuid;
  v_membership public.memberships%rowtype;
  v_role_template_id uuid;
  v_module_count integer;
  v_requested_module_count integer;
  v_module_status text;
  v_now timestamptz := now();
begin
  select *
  into v_request
  from public.access_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'ACCESS_REQUEST_NOT_FOUND';
  end if;

  if v_request.tenant_id is not null or v_request.status = 'provisioned' then
    raise exception 'ACCESS_REQUEST_ALREADY_PROVISIONED';
  end if;

  if v_request.status <> 'approved' then
    raise exception 'ACCESS_REQUEST_NOT_APPROVED';
  end if;

  if exists (
    select 1
    from public.tenants
    where slug = p_tenant_slug
      and deleted_at is null
  ) then
    raise exception 'TENANT_SLUG_CONFLICT';
  end if;

  select count(distinct module_slug)
  into v_requested_module_count
  from unnest(p_module_slugs) as requested(module_slug);

  if v_requested_module_count = 0 then
    raise exception 'MODULES_REQUIRED';
  end if;

  if exists (
    select 1
    from unnest(p_module_slugs) as requested(module_slug)
    where not (requested.module_slug = any(v_request.modules_of_interest))
  ) then
    raise exception 'MODULE_NOT_REQUESTED';
  end if;

  select count(distinct m.slug)
  into v_module_count
  from public.modules m
  where m.slug = any(p_module_slugs)
    and m.is_active = true;

  if v_module_count <> v_requested_module_count then
    raise exception 'MODULE_NOT_AVAILABLE';
  end if;

  select id
  into v_role_template_id
  from public.role_templates
  where slug = 'school_administrator'
    and template_scope = 'tenant'
  limit 1;

  if v_role_template_id is null then
    raise exception 'SCHOOL_ADMIN_ROLE_TEMPLATE_NOT_FOUND';
  end if;

  insert into public.tenants (
    slug,
    display_name,
    legal_name,
    tenant_type,
    school_type,
    status,
    country_code,
    time_zone,
    subscription_status,
    metadata
  ) values (
    p_tenant_slug,
    p_tenant_display_name,
    nullif(p_tenant_legal_name, ''),
    'school',
    nullif(coalesce(p_school_type, v_request.school_type, ''), ''),
    p_tenant_status,
    nullif(p_country_code, ''),
    p_time_zone,
    p_subscription_status,
    jsonb_build_object(
      'provisionedFromAccessRequestId', v_request.id,
      'baselineBranding', jsonb_build_object(
        'accentColor', nullif(p_branding_accent_color, '')
      )
    )
  )
  returning * into v_tenant;

  select id
  into v_profile_id
  from public.user_profiles
  where lower(email) = lower(p_initial_admin_email)
    and deleted_at is null
  order by created_at asc
  limit 1;

  if v_profile_id is null then
    insert into public.user_profiles (
      email,
      display_name,
      phone,
      status,
      metadata
    ) values (
      p_initial_admin_email,
      p_initial_admin_name,
      nullif(p_initial_admin_phone, ''),
      'invited',
      jsonb_build_object(
        'provisionedFromAccessRequestId', v_request.id,
        'invitationDelivery', 'not_implemented_s2_3'
      )
    )
    returning id into v_profile_id;
  end if;

  insert into public.memberships (
    tenant_id,
    user_profile_id,
    role_template_id,
    status,
    invitation_email,
    invitation_status,
    invited_by_profile_id,
    invited_at,
    metadata
  ) values (
    v_tenant.id,
    v_profile_id,
    v_role_template_id,
    'invited',
    p_initial_admin_email,
    'not_sent',
    p_actor_profile_id,
    v_now,
    jsonb_build_object(
      'provisionedFromAccessRequestId', v_request.id,
      'invitationDelivery', 'not_implemented_s2_3'
    )
  )
  returning * into v_membership;

  v_module_status := case
    when p_subscription_status = 'active' then 'active'
    else 'trial'
  end;

  insert into public.tenant_modules (
    tenant_id,
    module_id,
    status,
    enabled_at,
    configured_by_profile_id,
    metadata
  )
  select
    v_tenant.id,
    m.id,
    v_module_status,
    v_now,
    p_actor_profile_id,
    jsonb_build_object(
      'provisionedFromAccessRequestId', v_request.id,
      'initialProvisioning', true,
      'moduleSlug', m.slug
    )
  from public.modules m
  where m.slug = any(p_module_slugs)
    and m.is_active = true;

  update public.access_requests
  set
    tenant_id = v_tenant.id,
    status = 'provisioned',
    updated_at = v_now
  where id = v_request.id;

  return query
  select
    v_request.id,
    v_tenant.id,
    v_tenant.slug,
    v_tenant.status,
    array(
      select distinct module_slug
      from unnest(p_module_slugs) as requested(module_slug)
      order by module_slug
    ),
    v_profile_id,
    v_membership.id,
    v_membership.invitation_status,
    v_now,
    v_request.status,
    v_request.tenant_id;
end;
$$;

comment on function public.provision_school_tenant_from_access_request(
  uuid,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text[],
  text,
  text,
  text,
  text,
  uuid
) is 'Atomically provisions a school tenant from one approved, unlinked access request. Intended for narrow server-side Platform provisioning use after platform authorization.';

revoke execute on function public.provision_school_tenant_from_access_request(
  uuid,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text[],
  text,
  text,
  text,
  text,
  uuid
) from public;

revoke execute on function public.provision_school_tenant_from_access_request(
  uuid,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text[],
  text,
  text,
  text,
  text,
  uuid
) from anon;

revoke execute on function public.provision_school_tenant_from_access_request(
  uuid,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text[],
  text,
  text,
  text,
  text,
  uuid
) from authenticated;

grant execute on function public.provision_school_tenant_from_access_request(
  uuid,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text,
  text[],
  text,
  text,
  text,
  text,
  uuid
) to service_role;
