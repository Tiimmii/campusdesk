-- S4.5: Tenant branding and theme (configuration-only for V1).
-- Branding is stored in tenants.metadata.branding as { logoPath, accentColor }.
-- jsonb_set writes ONLY the branding sub-key, preserving institution_profile
-- and any other keys set by prior migrations.
-- Both school_administrator and ict_administrator get tenant_branding.manage
-- (locked = true), the first story where both roles share the same write
-- permission. Write pattern: security-definer RPC with in-transaction audit
-- (S4.1/S4.3/S4.4 pattern). Logo files are stored in the school-branding
-- Supabase Storage bucket under tenants/{tenant_id}/branding/{file_id}.

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    (
      'tenant_branding.manage',
      'platform',
      'tenant_branding',
      'manage',
      'Configure school tenant logo, accent color, and branding settings.',
      'standard'
    )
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
    ('school_administrator', 'tenant_branding.manage', true),
    ('ict_administrator', 'tenant_branding.manage', true)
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

-- Storage bucket for school branding assets (logos, crests).
-- Private (public = false); size and MIME type limits enforce server-side
-- guardrails complementing client-side file validation.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'school-branding',
  'school-branding',
  false,
  2097152,
  '{image/png,image/jpeg,image/svg+xml}'
)
on conflict (id) do nothing;

-- Storage RLS: SELECT - any active tenant member reads their own tenant's objects.
-- Path structure: tenants/{tenant_id}/branding/{file_id}
-- (storage.foldername(name))[2] extracts the tenant_id segment.
create policy school_branding_select_tenant_member
on storage.objects for select
to authenticated
using (
  bucket_id = 'school-branding'
  and auth.uid() is not null
  and exists (
    select 1
    from public.memberships m
    join public.user_profiles up on up.id = m.user_profile_id
    where m.tenant_id = (storage.foldername(name))[2]::uuid
      and up.auth_user_id = auth.uid()
      and up.status = 'active'
      and up.deleted_at is null
      and m.status = 'active'
      and m.deleted_at is null
  )
);

-- Storage RLS: INSERT - only actors with tenant_branding.manage may upload.
create policy school_branding_insert_permitted
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'school-branding'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'tenant_branding.manage'
  )
);

-- Storage RLS: UPDATE - same guard as INSERT.
create policy school_branding_update_permitted
on storage.objects for update
to authenticated
using (
  bucket_id = 'school-branding'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'tenant_branding.manage'
  )
)
with check (
  bucket_id = 'school-branding'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'tenant_branding.manage'
  )
);

-- Storage RLS: DELETE - same guard as INSERT/UPDATE.
create policy school_branding_delete_permitted
on storage.objects for delete
to authenticated
using (
  bucket_id = 'school-branding'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'tenant_branding.manage'
  )
);

create or replace function public.update_tenant_branding(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_logo_path text,
  p_accent_color text
)
returns table (
  tenant_id uuid,
  tenant_slug text,
  logo_path text,
  accent_color text,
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
  v_logo_path text := nullif(trim(coalesce(p_logo_path, '')), '');
  v_accent_color text := upper(nullif(trim(coalesce(p_accent_color, '')), ''));
  v_platform_module_id uuid;
  v_updated_at timestamptz := now();
  v_previous_values jsonb;
  v_new_values jsonb;
  v_new_metadata jsonb;
  v_audit_event_id uuid;
  v_current_logo_path text;
  v_current_accent_color text;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = auth.uid()
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'TENANT_BRANDING_PROFILE_REQUIRED';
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
    raise exception 'TENANT_BRANDING_TENANT_NOT_FOUND';
  end if;

  if v_target_tenant.status = 'suspended' then
    raise exception 'TENANT_BRANDING_TENANT_SUSPENDED';
  end if;

  if v_target_tenant.status not in ('setup', 'active') then
    raise exception 'TENANT_BRANDING_TENANT_NOT_ACTIVE';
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
    and p.code = 'tenant_branding.manage'
    and rtp.granted = true
  limit 1;

  if v_membership_id is null then
    raise exception 'TENANT_BRANDING_FORBIDDEN';
  end if;

  -- Validate logo path: must start with 'tenants/' when non-empty.
  if v_logo_path is not null and v_logo_path not like 'tenants/' || p_tenant_id::text || '/%' then
    raise exception 'TENANT_BRANDING_INVALID_LOGO_PATH';
  end if;

  -- Validate accent color: must be #RRGGBB when non-empty.
  if v_accent_color is not null and v_accent_color !~ '^#[0-9A-F]{6}$' then
    raise exception 'TENANT_BRANDING_INVALID_ACCENT_COLOR';
  end if;

  -- Extract current stored values for no-op check and previous_values.
  v_current_logo_path := coalesce(
    v_target_tenant.metadata #>> '{branding,logoPath}',
    ''
  );
  v_current_accent_color := coalesce(
    v_target_tenant.metadata #>> '{branding,accentColor}',
    ''
  );

  -- No-op short-circuit: return current state without writing if unchanged.
  if coalesce(v_logo_path, '') = v_current_logo_path
     and coalesce(v_accent_color, '') = v_current_accent_color then
    return query
    select
      p_tenant_id,
      p_tenant_slug,
      v_current_logo_path,
      v_current_accent_color,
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
    raise exception 'TENANT_BRANDING_AUDIT_MODULE_NOT_FOUND';
  end if;

  v_previous_values := jsonb_build_object(
    'logoPath', nullif(v_current_logo_path, ''),
    'accentColor', nullif(v_current_accent_color, '')
  );

  -- Update only the branding sub-key; preserve institution_profile and other keys.
  v_new_metadata := jsonb_set(
    coalesce(v_target_tenant.metadata, '{}'::jsonb),
    '{branding}',
    jsonb_build_object(
      'logoPath', v_logo_path,
      'accentColor', v_accent_color
    ),
    true
  );

  update public.tenants
  set metadata = v_new_metadata,
      updated_at = v_updated_at
  where id = p_tenant_id;

  v_new_values := jsonb_build_object(
    'logoPath', v_logo_path,
    'accentColor', v_accent_color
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
    'tenant_branding.updated',
    'tenant',
    p_tenant_id,
    'success',
    'server_action',
    v_previous_values,
    v_new_values,
    jsonb_build_object(
      'description',
      'School tenant branding configuration was updated by a school administrator or ICT administrator.',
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
    v_updated_at,
    v_audit_event_id;
end;
$$;

revoke execute on function public.update_tenant_branding(uuid, text, text, text)
from public;

revoke execute on function public.update_tenant_branding(uuid, text, text, text)
from anon;

grant execute on function public.update_tenant_branding(uuid, text, text, text)
to authenticated;
