-- Story 9.6: new tenant-scoped "Analytics" page composes Finance/
-- Examinations/Admissions/Records/Audit summaries an authorized leader can
-- already see individually into one deeper, chart-driven view. Deliberately
-- NOT reusing the existing admin-tier "school_administrator +
-- ict_administrator" pairing (Story 9.4's dashboard framework, the
-- Permissions matrix's own isAdmin gate) - confirmed via
-- supabase/seeds/001_platform_catalog.sql that ict_administrator holds no
-- finance.*/admissions.* permission anywhere in this codebase, so this new
-- cross-domain institutional/financial view has no legitimate ICT use case
-- (Resolved Decision 2). Also confirmed hod does not hold audit.read
-- either, so this narrowing does not contradict that permission's own
-- existing grant list.
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('analytics.institutional.read', 'platform', 'analytics', 'read', 'View basic cross-domain institutional analytics (records, admissions, finance, examinations, audit coverage) for the tenant.', 'sensitive')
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
    ('school_administrator', 'analytics.institutional.read', true)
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
