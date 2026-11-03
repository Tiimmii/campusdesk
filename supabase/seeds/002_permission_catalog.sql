-- Permission catalog and role mappings, replayed after the platform seed.
--
-- The migrations insert permissions and role mappings by joining public.modules
-- and public.role_templates, but those two tables are filled by
-- 001_platform_catalog.sql, which runs AFTER every migration. On a fresh
-- database (a reset, or a new hosted project) those joins match nothing and the
-- permissions never exist. This file replays every such block, in migration
-- order, once modules and role templates are present. Every statement is an
-- upsert, so it is safe to rerun.
--
-- Regenerate it when a migration adds a permission block.

-- supabase/migrations/000006_platform_tenant_status_controls.sql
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
-- supabase/migrations/000006_platform_tenant_status_controls.sql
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
-- supabase/migrations/000007_institution_profile_configuration.sql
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
-- supabase/migrations/000007_institution_profile_configuration.sql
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
-- supabase/migrations/000008_academic_structure_foundation.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('academic_structure.read', 'platform', 'academic_structure', 'read', 'Read tenant academic structure (sessions, terms, levels, departments, subjects).', 'standard'),
    ('academic_structure.manage', 'platform', 'academic_structure', 'manage', 'Create, update, and archive tenant academic structure records.', 'sensitive')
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
-- supabase/migrations/000008_academic_structure_foundation.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'academic_structure.read', true),
    ('school_administrator', 'academic_structure.manage', true),
    ('ict_administrator', 'academic_structure.read', true),
    ('ict_administrator', 'academic_structure.manage', false)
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
-- supabase/migrations/000009_account_expectations_configuration.sql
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
-- supabase/migrations/000009_account_expectations_configuration.sql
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
-- supabase/migrations/000011_tenant_branding_configuration.sql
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
-- supabase/migrations/000011_tenant_branding_configuration.sql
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
-- supabase/migrations/000018_student_records_foundation.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('records.student.read', 'records', 'student', 'read', 'Read tenant student records within assigned scope.', 'standard'),
    ('records.student.manage', 'records', 'student', 'manage', 'Create, update, and archive tenant student records.', 'sensitive')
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
-- supabase/migrations/000018_student_records_foundation.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'records.student.read', true),
    ('school_administrator', 'records.student.manage', true),
    ('ict_administrator', 'records.student.read', true),
    ('ict_administrator', 'records.student.manage', false),
    ('teacher', 'records.student.read', true),
    ('hod', 'records.student.read', true)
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
-- supabase/migrations/000019_parent_guardian_records_foundation.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('records.guardian.read', 'records', 'guardian', 'read', 'Read tenant parent/guardian records and student links within assigned scope.', 'standard'),
    ('records.guardian.manage', 'records', 'guardian', 'manage', 'Create, update, and archive tenant parent/guardian records, and create/remove student links.', 'sensitive')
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
-- supabase/migrations/000019_parent_guardian_records_foundation.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'records.guardian.read', true),
    ('school_administrator', 'records.guardian.manage', true),
    ('ict_administrator', 'records.guardian.read', true),
    ('ict_administrator', 'records.guardian.manage', false),
    ('teacher', 'records.guardian.read', true),
    ('hod', 'records.guardian.read', true)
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
-- supabase/migrations/000020_staff_records_foundation.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('records.staff.read', 'records', 'staff', 'read', 'Read tenant staff employment records.', 'standard'),
    ('records.staff.manage', 'records', 'staff', 'manage', 'Create, update, and archive tenant staff employment records.', 'sensitive')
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
-- supabase/migrations/000020_staff_records_foundation.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'records.staff.read', true),
    ('school_administrator', 'records.staff.manage', true),
    ('ict_administrator', 'records.staff.read', true),
    ('ict_administrator', 'records.staff.manage', false)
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
-- supabase/migrations/000021_prospect_records_foundation.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('records.prospect.read', 'records', 'prospect', 'read', 'Read tenant prospect records and guardian links.', 'standard'),
    ('records.prospect.manage', 'records', 'prospect', 'manage', 'Create, update, and archive tenant prospect records.', 'sensitive')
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
-- supabase/migrations/000021_prospect_records_foundation.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'records.prospect.read', true),
    ('school_administrator', 'records.prospect.manage', true),
    ('ict_administrator', 'records.prospect.read', true),
    ('ict_administrator', 'records.prospect.manage', false),
    ('admissions_officer', 'records.prospect.read', true),
    ('admissions_officer', 'records.prospect.manage', true),
    ('admissions_officer', 'records.guardian.read', true),
    ('admissions_officer', 'records.guardian.manage', true)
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
-- supabase/migrations/000035_admissions_requirements_configuration.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('admissions.requirements.read', 'admissions', 'requirements', 'read', 'Read tenant admissions application requirements.', 'standard'),
    ('admissions.requirements.manage', 'admissions', 'requirements', 'manage', 'Create, update, and archive tenant admissions application requirements.', 'sensitive')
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
-- supabase/migrations/000035_admissions_requirements_configuration.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'admissions.requirements.read', true),
    ('school_administrator', 'admissions.requirements.manage', true),
    ('admissions_officer', 'admissions.requirements.read', true),
    ('admissions_officer', 'admissions.requirements.manage', true)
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
-- supabase/migrations/000041_admissions_prospect_conversion.sql
with permission_row as (
  select 'admissions.conversion.manage'::text code,
         'conversion'::text area,
         'manage'::text action,
         'Convert accepted public admissions prospects into student records.'::text description,
         'sensitive'::text sensitivity
)
insert into public.permissions (code, module_id, area, action, description, sensitivity)
select pr.code, module.id, pr.area, pr.action, pr.description, pr.sensitivity
from permission_row pr
join public.modules module on module.slug = 'admissions'
on conflict (code) do update
set module_id = excluded.module_id,
    area = excluded.area,
    action = excluded.action,
    description = excluded.description,
    sensitivity = excluded.sensitivity,
    updated_at = now();
-- supabase/migrations/000041_admissions_prospect_conversion.sql
with mappings(role_slug, locked) as (
  values ('school_administrator', true), ('admissions_officer', true)
)
insert into public.role_template_permissions(role_template_id, permission_id, granted, locked)
select role.id, permission.id, true, mappings.locked
from mappings
join public.role_templates role on role.slug = mappings.role_slug
join public.permissions permission on permission.code = 'admissions.conversion.manage'
on conflict (role_template_id, permission_id) do update
set granted = true, locked = excluded.locked, updated_at = now();
-- supabase/migrations/000043_admission_periods.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('admissions.periods.read', 'admissions', 'periods', 'read', 'Read tenant admission periods.', 'standard'),
    ('admissions.periods.manage', 'admissions', 'periods', 'manage', 'Create, update, close, and archive tenant admission periods.', 'sensitive')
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
-- supabase/migrations/000043_admission_periods.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'admissions.periods.read', true),
    ('school_administrator', 'admissions.periods.manage', true),
    ('admissions_officer', 'admissions.periods.read', true),
    ('admissions_officer', 'admissions.periods.manage', true)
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
-- supabase/migrations/000051_finance_fee_configuration.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('finance.fees.read', 'finance', 'fees', 'read', 'Read tenant fee categories, payment categories, and fee structures.', 'standard'),
    ('finance.fees.manage', 'finance', 'fees', 'manage', 'Create, update, archive, and delete tenant fee categories, payment categories, and fee structures.', 'sensitive')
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
-- supabase/migrations/000051_finance_fee_configuration.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'finance.fees.read', true),
    ('school_administrator', 'finance.fees.manage', true),
    ('accountant', 'finance.fees.read', true),
    ('accountant', 'finance.fees.manage', true)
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
-- supabase/migrations/000052_finance_student_balances.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('finance.balances.read', 'finance', 'balances', 'read', 'Read tenant student fee balances.', 'standard')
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
-- supabase/migrations/000052_finance_student_balances.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'finance.balances.read', true),
    ('accountant', 'finance.balances.read', true)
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
-- supabase/migrations/000053_finance_student_balances_forward_fix.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('finance.balances.read', 'finance', 'balances', 'read', 'Read tenant student fee balances.', 'standard')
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
-- supabase/migrations/000053_finance_student_balances_forward_fix.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'finance.balances.read', true),
    ('accountant', 'finance.balances.read', true)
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
-- supabase/migrations/000054_finance_manual_payments.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('finance.payments.record', 'finance', 'payments', 'record', 'Record manual payments against a tenant student.', 'sensitive'),
    ('finance.payments.read', 'finance', 'payments', 'read', 'Read tenant payment records.', 'standard')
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
-- supabase/migrations/000054_finance_manual_payments.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'finance.payments.record', true),
    ('school_administrator', 'finance.payments.read', true),
    ('accountant', 'finance.payments.record', true),
    ('accountant', 'finance.payments.read', true)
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
-- supabase/migrations/000056_finance_receipts_and_corrections.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('finance.payments.correct', 'finance', 'payments', 'correct', 'Record an additive correction against an existing payment.', 'sensitive')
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
-- supabase/migrations/000056_finance_receipts_and_corrections.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'finance.payments.correct', true),
    ('accountant', 'finance.payments.correct', true)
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
-- supabase/migrations/000058_finance_dashboard_summary.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('finance.reports.read', 'finance', 'reports', 'read', 'View finance summary dashboards and reports.', 'standard')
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
-- supabase/migrations/000058_finance_dashboard_summary.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'finance.reports.read', true),
    ('accountant', 'finance.reports.read', true)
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
-- supabase/migrations/000059_examination_question_banks.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('examinations.question_bank.read', 'examinations', 'question_bank', 'read', 'Read tenant question banks and questions within assigned scope.', 'sensitive'),
    ('examinations.question_bank.manage', 'examinations', 'question_bank', 'manage', 'Create, update, archive, and delete tenant question banks and questions within assigned scope.', 'sensitive')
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
-- supabase/migrations/000059_examination_question_banks.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'examinations.question_bank.read', true),
    ('school_administrator', 'examinations.question_bank.manage', true),
    ('hod', 'examinations.question_bank.read', true),
    ('hod', 'examinations.question_bank.manage', true),
    ('teacher', 'examinations.question_bank.read', true),
    ('teacher', 'examinations.question_bank.manage', true)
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
-- supabase/migrations/000060_examination_assessments.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('examinations.assessment.read', 'examinations', 'assessment', 'read', 'Read tenant assessments within assigned scope.', 'sensitive'),
    ('examinations.assessment.manage', 'examinations', 'assessment', 'manage', 'Create, update, archive, and delete tenant assessments within assigned scope.', 'sensitive')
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
-- supabase/migrations/000060_examination_assessments.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'examinations.assessment.read', true),
    ('school_administrator', 'examinations.assessment.manage', true),
    ('hod', 'examinations.assessment.read', true),
    ('hod', 'examinations.assessment.manage', true),
    ('teacher', 'examinations.assessment.read', true),
    ('teacher', 'examinations.assessment.manage', true)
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
-- supabase/migrations/000061_assessment_sessions.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('examinations.assessment_session.support', 'examinations', 'assessment_session', 'support', 'Read-only assessment session recovery visibility for ICT support - never includes answer content or scores.', 'sensitive')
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
-- supabase/migrations/000061_assessment_sessions.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('ict_administrator', 'examinations.assessment_session.support', true),
    ('school_administrator', 'examinations.assessment_session.support', true)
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
-- supabase/migrations/000062_examination_grading.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('examinations.assessment.grade', 'examinations', 'assessment', 'grade', 'Grade assessment submissions - automatic scoring of objective questions and manual scoring/feedback for subjective ones - within assigned scope.', 'sensitive')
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
-- supabase/migrations/000062_examination_grading.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'examinations.assessment.grade', true),
    ('hod', 'examinations.assessment.grade', true),
    ('teacher', 'examinations.assessment.grade', true)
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
-- supabase/migrations/000063_examination_publication.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('examinations.assessment.publish', 'examinations', 'assessment', 'publish', 'Publish final assessment results, making them visible to the students they belong to - the approval gate distinct from grading.', 'sensitive')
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
-- supabase/migrations/000063_examination_publication.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'examinations.assessment.publish', true)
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
-- supabase/migrations/000071_examination_assessment_review.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('examinations.assessment.approve', 'examinations', 'assessment', 'approve', 'Review and approve or request changes to an assessment before it can be scheduled and taken by participants.', 'sensitive')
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
-- supabase/migrations/000071_examination_assessment_review.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'examinations.assessment.approve', true),
    ('hod', 'examinations.assessment.approve', true)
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
-- supabase/migrations/000073_identity_account_management.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('identity.account.manage', 'platform', 'account', 'manage', 'Reset a login password, change a login email, or revoke account access for a student or staff member.', 'critical')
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
-- supabase/migrations/000073_identity_account_management.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'identity.account.manage', true),
    ('ict_administrator', 'identity.account.manage', false)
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
-- supabase/migrations/000091_admissions_exam_authoring.sql
with permission_row as (
  select 'admissions.exam.manage'::text code,
         'exam'::text area,
         'manage'::text action,
         'Author, assign, and grade admissions entrance exams for prospects.'::text description,
         'sensitive'::text sensitivity
)
insert into public.permissions (code, module_id, area, action, description, sensitivity)
select pr.code, module.id, pr.area, pr.action, pr.description, pr.sensitivity
from permission_row pr
join public.modules module on module.slug = 'admissions'
on conflict (code) do update
set module_id = excluded.module_id,
    area = excluded.area,
    action = excluded.action,
    description = excluded.description,
    sensitivity = excluded.sensitivity,
    updated_at = now();
-- supabase/migrations/000091_admissions_exam_authoring.sql
with mappings(role_slug, locked) as (
  values ('school_administrator', true), ('admissions_officer', true)
)
insert into public.role_template_permissions(role_template_id, permission_id, granted, locked)
select role.id, permission.id, true, mappings.locked
from mappings
join public.role_templates role on role.slug = mappings.role_slug
join public.permissions permission on permission.code = 'admissions.exam.manage'
on conflict (role_template_id, permission_id) do update
set granted = true, locked = excluded.locked, updated_at = now();
-- supabase/migrations/000113_hod_configurable_publish_permission.sql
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
-- supabase/migrations/000114_institutional_analytics_permission.sql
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
-- supabase/migrations/000114_institutional_analytics_permission.sql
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
-- supabase/migrations/000118_remove_dead_analytics_permission.sql
delete from public.role_template_permissions
where permission_id = (
  select id from public.permissions where code = 'analytics.institutional.read'
);
-- supabase/migrations/000118_remove_dead_analytics_permission.sql
delete from public.permissions
where code = 'analytics.institutional.read';
-- supabase/migrations/000137_broadcast_credit_ledger.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('broadcast_credits.grant', 'email_broadcasting', 'broadcast_credits', 'grant', 'Grant broadcast credits to a school tenant.', 'critical'),
    ('broadcast_credits.view', 'email_broadcasting', 'broadcast_credits', 'view', 'View a school tenant''s broadcast credit balance and ledger history.', 'standard')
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
-- supabase/migrations/000137_broadcast_credit_ledger.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('platform_super_admin', 'broadcast_credits.grant', true),
    ('school_administrator', 'broadcast_credits.view', true),
    ('ict_administrator', 'broadcast_credits.view', true)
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
-- supabase/migrations/000138_broadcast_send.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('broadcast.send', 'email_broadcasting', 'broadcast', 'send', 'Compose and send a targeted email broadcast, spending broadcast credits.', 'sensitive')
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
-- supabase/migrations/000138_broadcast_send.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'broadcast.send', true),
    ('ict_administrator', 'broadcast.send', true),
    ('admissions_officer', 'broadcast.send', true),
    ('admissions_officer', 'broadcast_credits.view', true)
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
-- supabase/migrations/000144_payment_subaccounts.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('finance.subaccount.manage', 'finance', 'subaccount', 'manage', 'Set up and manage the tenant''s Paystack subaccount (bank account details).', 'critical')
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
-- supabase/migrations/000144_payment_subaccounts.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'finance.subaccount.manage', true)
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
-- supabase/migrations/000145_payment_commission_settings.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('finance.commission.manage', 'finance', 'commission', 'manage', 'Configure the platform commission and payer service fee, platform-wide default or per school.', 'critical')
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
-- supabase/migrations/000145_payment_commission_settings.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('platform_super_admin', 'finance.commission.manage', true)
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
-- supabase/migrations/000151_purchase_broadcast_credits_online.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('broadcast_credits.purchase', 'email_broadcasting', 'broadcast_credits', 'purchase', 'Purchase broadcast credits online via Paystack for this school tenant.', 'critical')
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
-- supabase/migrations/000151_purchase_broadcast_credits_online.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'broadcast_credits.purchase', true)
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
-- supabase/migrations/000161_custom_role_templates.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('custom_role.manage', 'custom_role_templates', 'custom_role', 'manage', 'Propose, approve, reject, and withdraw custom role template changes.', 'critical')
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
-- supabase/migrations/000161_custom_role_templates.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'custom_role.manage', true)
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
-- supabase/migrations/000168_manual_attendance_recording.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('attendance.record.read', 'attendance', 'record', 'read', 'Read tenant attendance records within assigned scope.', 'sensitive'),
    ('attendance.record.manage', 'attendance', 'record', 'manage', 'Record and correct tenant attendance within assigned scope.', 'sensitive')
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
-- supabase/migrations/000168_manual_attendance_recording.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'attendance.record.read', true),
    ('school_administrator', 'attendance.record.manage', true),
    ('ict_administrator', 'attendance.record.read', true),
    ('ict_administrator', 'attendance.record.manage', true),
    ('hod', 'attendance.record.read', true),
    ('hod', 'attendance.record.manage', true),
    ('teacher', 'attendance.record.read', true),
    ('teacher', 'attendance.record.manage', true)
)
-- Code review fix: `rt.tenant_id is null` is required here, not optional -
-- Custom Role Templates (Epic 12) now lets a tenant create its own role
-- whose slug happens to collide with a system template's (e.g. naming one
-- "Teacher"); without this filter the join could match BOTH the system
-- role and a colliding tenant-owned one, silently granting that tenant's
-- custom role attendance.record.* permissions it was never meant to have.
insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select rt.id, p.id, true, mr.locked
from mapping_rows mr
join public.role_templates rt on rt.slug = mr.role_slug and rt.tenant_id is null
join public.permissions p on p.code = mr.permission_code
on conflict (role_template_id, permission_id) do update
set granted = excluded.granted,
    locked = excluded.locked,
    updated_at = now();
-- supabase/migrations/000178_student_subject_enrollment.sql
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('academic_structure.enrollment.read', 'platform', 'academic_structure', 'read', 'Read which students are enrolled in a tenant subject.', 'standard'),
    ('academic_structure.enrollment.manage', 'platform', 'academic_structure', 'manage', 'Enroll or unenroll students from a tenant subject.', 'sensitive')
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
-- supabase/migrations/000178_student_subject_enrollment.sql
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'academic_structure.enrollment.read', true),
    ('school_administrator', 'academic_structure.enrollment.manage', true),
    ('ict_administrator', 'academic_structure.enrollment.read', true),
    ('ict_administrator', 'academic_structure.enrollment.manage', true),
    ('hod', 'academic_structure.enrollment.read', true),
    ('hod', 'academic_structure.enrollment.manage', true),
    ('teacher', 'academic_structure.enrollment.read', true)
)
insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select rt.id, p.id, true, mr.locked
from mapping_rows mr
join public.role_templates rt on rt.slug = mr.role_slug and rt.tenant_id is null
join public.permissions p on p.code = mr.permission_code
on conflict (role_template_id, permission_id) do update
set granted = excluded.granted,
    locked = excluded.locked,
    updated_at = now();
