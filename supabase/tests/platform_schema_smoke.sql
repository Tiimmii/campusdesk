begin;

select plan(33);

select has_table('public', 'user_profiles', 'user_profiles table exists');
select has_table('public', 'tenants', 'tenants table exists');
select has_table('public', 'memberships', 'memberships table exists');
select has_table('public', 'role_templates', 'role_templates table exists');
select has_table('public', 'permissions', 'permissions table exists');
select has_table('public', 'role_template_permissions', 'role_template_permissions table exists');
select has_table('public', 'modules', 'modules table exists');
select has_table('public', 'tenant_modules', 'tenant_modules table exists');
select has_table('public', 'access_requests', 'access_requests table exists');
select has_table('public', 'audit_events', 'audit_events table exists');

select has_column('public', 'user_profiles', 'auth_user_id', 'user_profiles links to Supabase auth users');
select has_column('public', 'memberships', 'tenant_id', 'memberships is tenant-owned');
select col_type_is('public', 'memberships', 'tenant_id', 'uuid', 'memberships.tenant_id is uuid');
select col_not_null('public', 'memberships', 'tenant_id', 'memberships.tenant_id is not nullable');
select has_column('public', 'tenant_modules', 'tenant_id', 'tenant_modules is tenant-owned');
select col_type_is('public', 'tenant_modules', 'tenant_id', 'uuid', 'tenant_modules.tenant_id is uuid');
select col_not_null('public', 'tenant_modules', 'tenant_id', 'tenant_modules.tenant_id is not nullable');
select has_column('public', 'access_requests', 'status', 'access_requests has workflow status');
select has_column('public', 'audit_events', 'tenant_id', 'audit_events can attach to tenants');
select has_column('public', 'audit_events', 'actor_profile_id', 'audit_events can attach to user profiles');
select has_column('public', 'audit_events', 'module_id', 'audit_events can attach to module catalog');
select has_column('public', 'audit_events', 'entity_type', 'audit_events can attach to future domain entity types');
select has_column('public', 'audit_events', 'entity_id', 'audit_events can attach to future domain entity IDs');

select ok((select relrowsecurity from pg_class where oid = 'public.user_profiles'::regclass), 'RLS enabled for user_profiles');
select ok((select relrowsecurity from pg_class where oid = 'public.tenants'::regclass), 'RLS enabled for tenants');
select ok((select relrowsecurity from pg_class where oid = 'public.memberships'::regclass), 'RLS enabled for memberships');
select ok((select relrowsecurity from pg_class where oid = 'public.role_templates'::regclass), 'RLS enabled for role_templates');
select ok((select relrowsecurity from pg_class where oid = 'public.permissions'::regclass), 'RLS enabled for permissions');
select ok((select relrowsecurity from pg_class where oid = 'public.role_template_permissions'::regclass), 'RLS enabled for role_template_permissions');
select ok((select relrowsecurity from pg_class where oid = 'public.modules'::regclass), 'RLS enabled for modules');
select ok((select relrowsecurity from pg_class where oid = 'public.tenant_modules'::regclass), 'RLS enabled for tenant_modules');
select ok((select relrowsecurity from pg_class where oid = 'public.access_requests'::regclass), 'RLS enabled for access_requests');
select ok((select relrowsecurity from pg_class where oid = 'public.audit_events'::regclass), 'RLS enabled for audit_events');

select * from finish();

rollback;
