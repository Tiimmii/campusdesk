with module_rows(slug, display_name, description, category, is_future_domain) as (
  values
    ('platform', 'Platform', 'Tenant, membership, module activation, access request, and audit foundation.', 'platform', false),
    ('records', 'Records', 'Student, staff, guardian, prospect, and academic records domain.', 'domain', false),
    ('admissions', 'Admissions', 'Admissions application, review, and conversion domain.', 'domain', false),
    -- Story 11.1 fix: finance stopped being a placeholder back in Story 6.1
    -- (000051_finance_fee_configuration.sql flips is_future_domain to false
    -- mid-migration-sequence), but this seed script's own module_rows list
    -- was never updated to match - a pre-existing gap this story's first-
    -- ever Finance pgTAP suite is what actually surfaced it (this seed runs
    -- AFTER every migration during `db reset`, so its own stale `true` here
    -- silently re-overwrote 000051's flip on every local reset).
    ('finance', 'Finance', 'Manual finance and online payment collection domain.', 'domain', false),
    ('examinations', 'Examinations', 'Assessment, CBT, result, and future dedicated Exam PWA domain placeholder.', 'domain', true),
    ('email_broadcasting', 'Email Broadcasting', 'Broadcast credit ledger, targeted email broadcasts, and Prospect-facing email billing domain.', 'domain', false),
    ('custom_role_templates', 'Custom Role Templates', 'School-defined role templates proposed and approved via dual School Administrator sign-off.', 'domain', false)
)
insert into public.modules (slug, display_name, description, category, is_future_domain)
select slug, display_name, description, category, is_future_domain
from module_rows
on conflict (slug) do update
set display_name = excluded.display_name,
    description = excluded.description,
    category = excluded.category,
    is_future_domain = excluded.is_future_domain,
    updated_at = now();

with role_rows(slug, display_name, description, template_scope, display_order) as (
  values
    ('platform_super_admin', 'Platform Super Admin', 'Platform operator with Platform administrative authority.', 'platform', 10),
    ('school_administrator', 'School Administrator', 'Primary school administrator for tenant setup and operations.', 'tenant', 20),
    ('ict_administrator', 'ICT Administrator', 'School technical administrator for users, access, and configuration support.', 'tenant', 30),
    ('hod', 'HOD', 'Head of department with academic oversight within assigned scope.', 'tenant', 40),
    ('teacher', 'Teacher', 'Teacher with academic responsibilities within assigned scope.', 'tenant', 50),
    ('accountant', 'Accountant', 'Finance staff member for tenant finance workflows when enabled.', 'tenant', 60),
    ('admissions_officer', 'Admissions Officer', 'Admissions team member for tenant admissions workflows when enabled.', 'tenant', 70),
    ('guidance_counselor', 'Guidance Counselor', 'Counseling staff member with scoped student support responsibilities.', 'tenant', 80),
    ('parent_guardian', 'Parent/Guardian', 'Parent or guardian portal role for linked learners.', 'tenant', 90),
    ('student', 'Student', 'Student portal role for linked learner access.', 'tenant', 100)
)
insert into public.role_templates (slug, display_name, description, template_scope, is_system_template, is_assignable, display_order)
select slug, display_name, description, template_scope, true, true, display_order
from role_rows
-- S16-2: uidx_role_templates_slug was replaced with two partial unique
-- indexes (system templates vs. tenant-owned custom roles) - the ON
-- CONFLICT target must match a partial index's predicate exactly, so this
-- needs `where tenant_id is null` (every row this seed ever writes is a
-- system template) to keep resolving to uidx_role_templates_slug_system.
on conflict (slug) where tenant_id is null do update
set display_name = excluded.display_name,
    description = excluded.description,
    template_scope = excluded.template_scope,
    is_system_template = true,
    is_assignable = true,
    display_order = excluded.display_order,
    updated_at = now();

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('tenant.read', 'platform', 'tenant', 'read', 'Read tenant profile and operational status.', 'standard'),
    ('tenant.manage', 'platform', 'tenant', 'manage', 'Create, update, suspend, or archive tenant records.', 'critical'),
    ('tenant_status.manage', 'platform', 'tenant_status', 'manage', 'Suspend and reactivate school tenants.', 'critical'),
    ('institution_profile.manage', 'platform', 'institution_profile', 'manage', 'Configure the school tenant institution profile and type model.', 'sensitive'),
    ('academic_structure.read', 'platform', 'academic_structure', 'read', 'Read tenant academic structure (sessions, terms, levels, departments, subjects).', 'standard'),
    ('academic_structure.manage', 'platform', 'academic_structure', 'manage', 'Create, update, and archive tenant academic structure records.', 'sensitive'),
    ('account_expectations.manage', 'platform', 'account_expectations', 'manage', 'Configure whether parent and student accounts are required, optional, or disabled for the school tenant.', 'sensitive'),
    ('membership.read', 'platform', 'membership', 'read', 'Read tenant memberships and assigned role templates.', 'standard'),
    ('membership.manage', 'platform', 'membership', 'manage', 'Invite, activate, suspend, or revoke memberships.', 'critical'),
    ('role_template_permission.read', 'platform', 'role_template_permission', 'read', 'Read role template permission mappings.', 'standard'),
    ('role_template_permission.manage', 'platform', 'role_template_permission', 'manage', 'Adjust allowed role template permission mappings within V1 guardrails.', 'critical'),
    ('module_activation.read', 'platform', 'module_activation', 'read', 'Read tenant module activation state.', 'standard'),
    ('module_activation.manage', 'platform', 'module_activation', 'manage', 'Activate, deactivate, or suspend tenant modules.', 'critical'),
    ('access_request.read', 'platform', 'access_request', 'read', 'Read public access request intake records.', 'sensitive'),
    ('access_request.manage', 'platform', 'access_request', 'manage', 'Review and change access request status.', 'critical'),
    ('audit.read', 'platform', 'audit', 'read', 'Read tenant-scoped audit events permitted by tenant authority.', 'sensitive'),
    ('audit.platform_read', 'platform', 'audit', 'platform_read', 'Read platform-level audit events across tenants.', 'critical'),
    ('tenant_branding.manage', 'platform', 'tenant_branding', 'manage', 'Configure school tenant logo, accent color, and branding settings.', 'standard'),
    ('records.student.read', 'records', 'student', 'read', 'Read tenant student records within assigned scope.', 'standard'),
    ('records.student.manage', 'records', 'student', 'manage', 'Create, update, and archive tenant student records.', 'sensitive'),
    ('records.guardian.read', 'records', 'guardian', 'read', 'Read tenant parent/guardian records and student links within assigned scope.', 'standard'),
    ('records.guardian.manage', 'records', 'guardian', 'manage', 'Create, update, and archive tenant parent/guardian records, and create/remove student links.', 'sensitive'),
    ('records.staff.read', 'records', 'staff', 'read', 'Read tenant staff employment records.', 'standard'),
    ('records.staff.manage', 'records', 'staff', 'manage', 'Create, update, and archive tenant staff employment records.', 'sensitive'),
    ('records.prospect.read', 'records', 'prospect', 'read', 'Read tenant prospect records and guardian links.', 'standard'),
    ('records.prospect.manage', 'records', 'prospect', 'manage', 'Create, update, and archive tenant prospect records.', 'sensitive'),
    ('admissions.requirements.read', 'admissions', 'requirements', 'read', 'Read tenant admissions application requirements.', 'standard'),
    ('admissions.requirements.manage', 'admissions', 'requirements', 'manage', 'Create, update, and archive tenant admissions application requirements.', 'sensitive'),
    ('admissions.periods.read', 'admissions', 'periods', 'read', 'Read tenant admission periods.', 'standard'),
    ('admissions.periods.manage', 'admissions', 'periods', 'manage', 'Create, update, close, and archive tenant admission periods.', 'sensitive'),
    ('admissions.conversion.manage', 'admissions', 'conversion', 'manage', 'Convert accepted public admissions prospects into student records.', 'sensitive'),
    -- Story 11.1: added here (not just in its own migration) for the same
    -- reason 000051's other finance.* permissions should have been but
    -- never were - a permission whose module row this seed script itself
    -- controls needs to survive this script's own upsert on every local
    -- `db reset`, or has_tenant_permission() has nothing to match against
    -- until the very next reset. The other pre-existing finance.* read/
    -- write permissions still have this same gap and were left alone - out
    -- of this story's scope, flagged in deferred-work.md.
    ('finance.subaccount.manage', 'finance', 'subaccount', 'manage', 'Set up and manage the tenant''s Paystack subaccount (bank account details).', 'critical'),
    -- Story 11.2: same reason as finance.subaccount.manage directly above.
    ('finance.commission.manage', 'finance', 'commission', 'manage', 'Configure the platform commission and payer service fee, platform-wide default or per school.', 'critical'),
    -- Story 12.1: same reason as finance.subaccount.manage directly above.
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

with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('platform_super_admin', 'tenant.read', true),
    ('platform_super_admin', 'tenant.manage', true),
    ('platform_super_admin', 'tenant_status.manage', true),
    ('platform_super_admin', 'membership.read', true),
    ('platform_super_admin', 'membership.manage', true),
    ('platform_super_admin', 'role_template_permission.read', true),
    ('platform_super_admin', 'role_template_permission.manage', true),
    ('platform_super_admin', 'module_activation.read', true),
    ('platform_super_admin', 'module_activation.manage', true),
    ('platform_super_admin', 'access_request.read', true),
    ('platform_super_admin', 'access_request.manage', true),
    ('platform_super_admin', 'audit.read', true),
    ('platform_super_admin', 'audit.platform_read', true),
    ('platform_super_admin', 'finance.commission.manage', true),
    ('school_administrator', 'tenant.read', true),
    ('school_administrator', 'institution_profile.manage', true),
    ('school_administrator', 'academic_structure.read', true),
    ('school_administrator', 'academic_structure.manage', true),
    ('school_administrator', 'account_expectations.manage', true),
    ('school_administrator', 'membership.read', true),
    ('school_administrator', 'membership.manage', true),
    ('school_administrator', 'role_template_permission.read', true),
    ('school_administrator', 'role_template_permission.manage', false),
    ('school_administrator', 'module_activation.read', true),
    ('school_administrator', 'audit.read', true),
    ('school_administrator', 'tenant_branding.manage', true),
    ('school_administrator', 'records.student.read', true),
    ('school_administrator', 'records.student.manage', true),
    ('school_administrator', 'records.guardian.read', true),
    ('school_administrator', 'records.guardian.manage', true),
    ('school_administrator', 'records.staff.read', true),
    ('school_administrator', 'records.staff.manage', true),
    ('school_administrator', 'records.prospect.read', true),
    ('school_administrator', 'records.prospect.manage', true),
    ('school_administrator', 'admissions.requirements.read', true),
    ('school_administrator', 'admissions.requirements.manage', true),
    ('school_administrator', 'admissions.periods.read', true),
    ('school_administrator', 'admissions.periods.manage', true),
    ('school_administrator', 'finance.subaccount.manage', true),
    ('school_administrator', 'custom_role.manage', true),
    ('ict_administrator', 'tenant.read', true),
    ('ict_administrator', 'academic_structure.read', true),
    ('ict_administrator', 'academic_structure.manage', false),
    ('ict_administrator', 'membership.read', true),
    ('ict_administrator', 'membership.manage', false),
    ('ict_administrator', 'role_template_permission.read', true),
    ('ict_administrator', 'module_activation.read', true),
    ('ict_administrator', 'audit.read', false),
    ('ict_administrator', 'tenant_branding.manage', true),
    ('ict_administrator', 'records.student.read', true),
    ('ict_administrator', 'records.student.manage', false),
    ('ict_administrator', 'records.guardian.read', true),
    ('ict_administrator', 'records.guardian.manage', false),
    ('ict_administrator', 'records.staff.read', true),
    ('ict_administrator', 'records.staff.manage', false),
    ('ict_administrator', 'records.prospect.read', true),
    ('ict_administrator', 'records.prospect.manage', false),
    ('hod', 'tenant.read', true),
    ('hod', 'records.student.read', true),
    ('hod', 'records.guardian.read', true),
    ('teacher', 'tenant.read', true),
    ('teacher', 'records.student.read', true),
    ('teacher', 'records.guardian.read', true),
    ('accountant', 'tenant.read', true),
    ('admissions_officer', 'tenant.read', true),
    ('admissions_officer', 'records.prospect.read', true),
    ('admissions_officer', 'records.prospect.manage', true),
    ('admissions_officer', 'records.guardian.read', true),
    ('admissions_officer', 'records.guardian.manage', true),
    ('admissions_officer', 'admissions.requirements.read', true),
    ('admissions_officer', 'admissions.requirements.manage', true),
    ('admissions_officer', 'admissions.periods.read', true),
    ('admissions_officer', 'admissions.periods.manage', true),
    ('admissions_officer', 'admissions.conversion.manage', true),
    ('school_administrator', 'admissions.conversion.manage', true),
    ('guidance_counselor', 'tenant.read', true),
    ('parent_guardian', 'tenant.read', true),
    ('student', 'tenant.read', true)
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
