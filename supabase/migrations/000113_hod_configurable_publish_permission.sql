-- User request (2026-08-15): let HOD publish assessment results too, but
-- unlike every other examinations grant (all locked = true, see 000059/
-- 000060/000062/000071's own header comments - a deliberate domain-wide
-- convention that this permission tier can't be tenant-customized), this
-- one must be toggleable per tenant. update_role_template_permission_override
-- (000010) refuses any mapping with locked = true
-- ('ROLE_TEMPLATE_PERMISSION_LOCKED'), so locked = false here is what
-- actually makes the Settings -> Permissions matrix page's existing
-- per-tenant on/off toggle work for this one row, without touching
-- school_administrator's own grant (stays locked = true - an admin must
-- never be able to lose their own publish authority via this mechanism).
--
-- Depends on 000112 (must run first): before that fix, has_tenant_permission
-- never consulted tenant_role_permission_overrides at all, so a locked =
-- false grant would only have hidden/shown the Publish button in the UI
-- without the RPC actually honoring a tenant's toggle. 000112 makes the
-- override real; this migration is the first grant in the codebase to
-- actually depend on that being true.
--
-- Granted = true by default: HOD gains the ability to publish immediately;
-- a tenant that doesn't want this can turn it off via Settings ->
-- Permissions (writes to tenant_role_permission_overrides) without any
-- further schema change.
with mapping_rows(role_slug, permission_code, granted, locked) as (
  values
    ('hod', 'examinations.assessment.publish', true, false)
)
insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select rt.id, p.id, mr.granted, mr.locked
from mapping_rows mr
join public.role_templates rt on rt.slug = mr.role_slug
join public.permissions p on p.code = mr.permission_code
on conflict (role_template_id, permission_id) do update
set granted = excluded.granted,
    locked = excluded.locked,
    updated_at = now();
