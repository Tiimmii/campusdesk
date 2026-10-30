-- Live bug fix, discovered while wiring up a configurable (locked = false)
-- HOD permission grant for the first time in the examinations domain
-- (000113): has_tenant_permission (000008) - the single reusable RLS/RPC
-- helper virtually every permission check in this codebase calls - only
-- ever read role_template_permissions.granted (the global default) and
-- never joined tenant_role_permission_overrides (000010) at all.
--
-- Confirmed by grepping every migration in the repo: 000010 (the override
-- table's own creation/RPC) is the ONLY place that table was ever read or
-- written before this migration. src/lib/tenant/context.ts DOES correctly
-- fold overrides into the membership.permissionCodes it hands to the UI
-- (nav visibility, button availability), but that's a client-facing
-- convenience only - the actual server-side enforcement path
-- (has_tenant_permission, called from RLS policies and from every
-- domain's own resolve_*_actor()-style RPC gate) silently ignored any
-- override a tenant admin set via Settings -> Permissions. In practice
-- this meant the entire "Configure standard role-template permissions"
-- feature (S4.4) only ever controlled what a user could SEE, never what
-- they could actually DO through a direct RPC call - for every permission
-- already shipped with locked = false (ict_administrator's manage
-- permissions across Academic Structure/Students/Staff/Guardians/
-- Prospects, and identity.account.manage), not just the new HOD grant
-- this migration precedes.
--
-- Confirmed zero pre-existing rows in tenant_role_permission_overrides on
-- the live linked project before this migration - no tenant has ever
-- actually exercised the toggle, so this fix changes nothing about any
-- real tenant's current effective permissions; it only makes the toggle
-- (new and pre-existing) actually enforce going forward.
--
-- Effective-granted logic below is an exact mirror of
-- update_role_template_permission_override's own
-- "coalesce(v_existing_override.granted, v_mapping.granted)" calculation
-- (000010), so the value a tenant admin sees/sets in the Settings matrix
-- and the value actually enforced at runtime can never diverge.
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
    left join public.tenant_role_permission_overrides o
      on o.tenant_id = m.tenant_id
      and o.role_template_id = rt.id
      and o.permission_id = p.id
    where m.tenant_id = target_tenant_id
      and up.auth_user_id = auth.uid()
      and up.status = 'active'
      and up.deleted_at is null
      and m.status = 'active'
      and m.deleted_at is null
      and p.code = target_permission_code
      and coalesce(o.granted, rtp.granted) = true
  )
$$;

comment on function public.has_tenant_permission(uuid, text)
is 'Stable, reusable RLS/RPC helper: true if the authenticated actor has an active membership in target_tenant_id whose EFFECTIVE grant for target_permission_code is true - a tenant-scoped override (tenant_role_permission_overrides, only creatable when the underlying role_template_permissions mapping has locked = false) takes precedence over the global role-template default when one exists, otherwise falls back to the default. Mirrors has_platform_role()/is_active_member_of_tenant(). Intended for reuse across the whole app - keep name/signature stable.';
