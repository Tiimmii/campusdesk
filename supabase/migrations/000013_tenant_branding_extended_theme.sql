-- S5.x: Extended tenant branding — multi-color theme + font selection.
-- Replaces the single-color update_tenant_branding(uuid,text,text,text) RPC
-- with a multi-color variant storing navColor (accentColor alias), primaryColor,
-- highlightColor, notificationColor, and fontFamily in metadata.branding.
-- Backward compat: existing records keep accentColor in the same JSONB key.

-- Drop old function first; signature changes from 4 to 8 params.
drop function if exists public.update_tenant_branding(uuid, text, text, text);

create or replace function public.update_tenant_branding(
  p_tenant_id          uuid,
  p_tenant_slug        text,
  p_logo_path          text,
  p_accent_color       text,         -- nav / brand color (stored as accentColor)
  p_primary_color      text,         -- button and link color
  p_highlight_color    text,         -- selected / active state background
  p_notification_color text,         -- badge and alert accent
  p_font_family        text          -- typography family
)
returns table (
  tenant_id          uuid,
  tenant_slug        text,
  logo_path          text,
  accent_color       text,
  primary_color      text,
  highlight_color    text,
  notification_color text,
  font_family        text,
  updated_at         timestamptz,
  audit_event_id     uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_profile_id    uuid;
  v_actor_auth_user_id  uuid := auth.uid();
  v_membership_id       uuid;
  v_target_tenant       public.tenants%rowtype;
  v_platform_module_id  uuid;
  v_updated_at          timestamptz := now();
  v_logo_path           text := nullif(trim(coalesce(p_logo_path, '')), '');
  v_accent_color        text := upper(nullif(trim(coalesce(p_accent_color, '')), ''));
  v_primary_color       text := upper(nullif(trim(coalesce(p_primary_color, '')), ''));
  v_highlight_color     text := upper(nullif(trim(coalesce(p_highlight_color, '')), ''));
  v_notification_color  text := upper(nullif(trim(coalesce(p_notification_color, '')), ''));
  v_font_family         text := nullif(trim(coalesce(p_font_family, '')), '');
  v_previous_values     jsonb;
  v_new_values          jsonb;
  v_new_metadata        jsonb;
  v_audit_event_id      uuid;
  hex_pattern           text := '^#[0-9A-F]{6}$';
begin
  -- Auth: active user profile required.
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = auth.uid()
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'TENANT_BRANDING_PROFILE_REQUIRED';
  end if;

  -- Target tenant: must be an active school tenant.
  select *
  into v_target_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_target_tenant.id is null then
    raise exception 'TENANT_BRANDING_TENANT_NOT_FOUND';
  end if;

  if v_target_tenant.status = 'suspended' then
    raise exception 'TENANT_BRANDING_TENANT_SUSPENDED';
  end if;

  if v_target_tenant.status not in ('setup', 'active') then
    raise exception 'TENANT_BRANDING_TENANT_NOT_ACTIVE';
  end if;

  -- Permission: actor must hold tenant_branding.manage at this tenant.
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
    and p.code = 'tenant_branding.manage'
    and rtp.granted = true
  limit 1;

  if v_membership_id is null then
    raise exception 'TENANT_BRANDING_FORBIDDEN';
  end if;

  -- Validate logo path.
  if v_logo_path is not null
     and v_logo_path not like 'tenants/' || p_tenant_id::text || '/%' then
    raise exception 'TENANT_BRANDING_INVALID_LOGO_PATH';
  end if;

  -- Validate hex colors.
  if v_accent_color is not null and v_accent_color !~ hex_pattern then
    raise exception 'TENANT_BRANDING_INVALID_ACCENT_COLOR';
  end if;
  if v_primary_color is not null and v_primary_color !~ hex_pattern then
    raise exception 'TENANT_BRANDING_INVALID_PRIMARY_COLOR';
  end if;
  if v_highlight_color is not null and v_highlight_color !~ hex_pattern then
    raise exception 'TENANT_BRANDING_INVALID_HIGHLIGHT_COLOR';
  end if;
  if v_notification_color is not null and v_notification_color !~ hex_pattern then
    raise exception 'TENANT_BRANDING_INVALID_NOTIFICATION_COLOR';
  end if;

  -- Validate font family against curated list.
  if v_font_family is not null and v_font_family not in (
    'Inter', 'Lato', 'Poppins', 'Nunito', 'Raleway',
    'Open Sans', 'Merriweather', 'Playfair Display'
  ) then
    raise exception 'TENANT_BRANDING_INVALID_FONT_FAMILY';
  end if;

  -- Capture previous branding sub-key for audit and no-op check.
  v_previous_values := coalesce(v_target_tenant.metadata -> 'branding', '{}'::jsonb);

  -- Build candidate new values.
  v_new_values := jsonb_build_object(
    'logoPath',          v_logo_path,
    'accentColor',       v_accent_color,
    'primaryColor',      v_primary_color,
    'highlightColor',    v_highlight_color,
    'notificationColor', v_notification_color,
    'fontFamily',        v_font_family
  );

  -- No-op short-circuit: skip write and audit when values are unchanged.
  if v_previous_values = v_new_values then
    return query
    select
      p_tenant_id,
      p_tenant_slug,
      coalesce(v_logo_path, ''),
      coalesce(v_accent_color, ''),
      coalesce(v_primary_color, ''),
      coalesce(v_highlight_color, ''),
      coalesce(v_notification_color, ''),
      coalesce(v_font_family, ''),
      v_target_tenant.updated_at,
      null::uuid;
    return;
  end if;

  -- Write new metadata; preserve other top-level keys (institution_profile etc.).
  v_new_metadata := jsonb_set(
    coalesce(v_target_tenant.metadata, '{}'::jsonb),
    '{branding}',
    v_new_values,
    true
  );

  update public.tenants
  set metadata   = v_new_metadata,
      updated_at = v_updated_at
  where id = p_tenant_id;

  -- Resolve audit module.
  select m.id
  into v_platform_module_id
  from public.modules m
  where m.slug = 'platform'
    and m.is_active = true;

  if v_platform_module_id is null then
    raise exception 'TENANT_BRANDING_AUDIT_MODULE_NOT_FOUND';
  end if;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source,
    previous_values, new_values, data
  )
  values (
    p_tenant_id,
    v_actor_profile_id,
    v_actor_auth_user_id,
    v_membership_id,
    v_platform_module_id,
    'tenant_branding.updated',
    'tenant',
    p_tenant_id,
    'success',
    'server_action',
    v_previous_values,
    v_new_values,
    jsonb_build_object(
      'description',
      'School tenant branding and theme configuration was updated by a school administrator or ICT administrator.',
      'auditContract',
      'Metadata update and audit insert run inside one database function transaction.'
    )
  )
  returning id into v_audit_event_id;

  return query
  select
    p_tenant_id,
    p_tenant_slug,
    coalesce(v_logo_path, ''),
    coalesce(v_accent_color, ''),
    coalesce(v_primary_color, ''),
    coalesce(v_highlight_color, ''),
    coalesce(v_notification_color, ''),
    coalesce(v_font_family, ''),
    v_updated_at,
    v_audit_event_id;
end;
$$;

revoke execute
  on function public.update_tenant_branding(uuid, text, text, text, text, text, text, text)
  from public;

revoke execute
  on function public.update_tenant_branding(uuid, text, text, text, text, text, text, text)
  from anon;

grant execute
  on function public.update_tenant_branding(uuid, text, text, text, text, text, text, text)
  to authenticated;
