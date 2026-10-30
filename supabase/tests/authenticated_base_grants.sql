begin;

select plan(26);

select ok(
  has_schema_privilege('authenticated', 'public', 'USAGE'),
  'authenticated can use the public schema'
);

select ok(
  (
    select bool_and(has_table_privilege('authenticated', format('public.%I', table_name), 'SELECT'))
    from (
      values
        ('user_profiles'),
        ('tenants'),
        ('modules'),
        ('role_templates'),
        ('permissions'),
        ('memberships'),
        ('role_template_permissions'),
        ('tenant_modules'),
        ('access_requests'),
        ('audit_events'),
        ('academic_sessions'),
        ('academic_terms'),
        ('academic_levels'),
        ('departments'),
        ('subjects'),
        ('tenant_role_permission_overrides'),
        ('students'),
        ('guardians'),
        ('student_guardians'),
        ('staff'),
        ('prospects'),
        ('prospect_guardians')
    ) as tables(table_name)
  ),
  'authenticated can select current public tables, with RLS still deciding rows'
);

select ok(
  (
    select bool_and(has_table_privilege('authenticated', format('public.%I', table_name), 'INSERT'))
    from (
      values
        ('user_profiles'),
        ('tenants'),
        ('modules'),
        ('role_templates'),
        ('permissions'),
        ('memberships'),
        ('role_template_permissions'),
        ('tenant_modules'),
        ('access_requests'),
        ('audit_events'),
        ('tenant_role_permission_overrides')
    ) as tables(table_name)
  ),
  'authenticated can insert current non-audited public tables when RLS permits it'
);

select ok(
  (
    select bool_and(
      not has_table_privilege('authenticated', format('public.%I', table_name), 'INSERT')
      and not has_table_privilege('authenticated', format('public.%I', table_name), 'UPDATE')
      and not has_table_privilege('authenticated', format('public.%I', table_name), 'DELETE')
    )
    from (
      values
        ('academic_sessions'),
        ('academic_terms'),
        ('academic_levels'),
        ('departments'),
        ('subjects'),
        ('students'),
        ('guardians'),
        ('student_guardians'),
        ('staff'),
        ('prospects'),
        ('prospect_guardians')
    ) as tables(table_name)
  ),
  'authenticated has no direct insert/update/delete on academic structure, student, guardian, staff, or prospect record tables; writes must go through the security definer RPC'
);

select ok(
  (
    select bool_and(has_table_privilege('authenticated', format('public.%I', table_name), 'UPDATE'))
    from (
      values
        ('tenants'),
        ('modules'),
        ('role_templates'),
        ('permissions'),
        ('memberships'),
        ('role_template_permissions'),
        ('tenant_modules'),
        ('audit_events'),
        ('tenant_role_permission_overrides')
    ) as tables(table_name)
  ),
  'authenticated can update current public tables except intentionally write-restricted tables'
);

select ok(
  not has_table_privilege('authenticated', 'public.user_profiles', 'UPDATE'),
  'authenticated does not have table-wide update on user_profiles'
);

select ok(
  has_column_privilege('authenticated', 'public.user_profiles', 'display_name', 'UPDATE')
  and has_column_privilege('authenticated', 'public.user_profiles', 'avatar_url', 'UPDATE')
  and has_column_privilege('authenticated', 'public.user_profiles', 'updated_at', 'UPDATE'),
  'authenticated can update only safe self-profile presentation columns'
);

select ok(
  not has_column_privilege('authenticated', 'public.user_profiles', 'auth_user_id', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.user_profiles', 'email', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.user_profiles', 'status', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.user_profiles', 'metadata', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.user_profiles', 'deleted_at', 'UPDATE'),
  'authenticated cannot directly update sensitive self-profile columns'
);

select ok(
  (
    select bool_and(has_table_privilege('authenticated', format('public.%I', table_name), 'DELETE'))
    from (
      values
        ('user_profiles'),
        ('tenants'),
        ('modules'),
        ('role_templates'),
        ('permissions'),
        ('memberships'),
        ('role_template_permissions'),
        ('tenant_modules'),
        ('access_requests'),
        ('audit_events'),
        ('tenant_role_permission_overrides')
    ) as tables(table_name)
  ),
  'authenticated can delete current non-audited public tables when RLS permits it'
);

select ok(
  not has_table_privilege('authenticated', 'public.access_requests', 'UPDATE'),
  'authenticated does not have table-wide update on access_requests'
);

select ok(
  has_column_privilege('authenticated', 'public.access_requests', 'status', 'UPDATE')
  and has_column_privilege('authenticated', 'public.access_requests', 'notes', 'UPDATE')
  and has_column_privilege('authenticated', 'public.access_requests', 'reviewed_by_profile_id', 'UPDATE')
  and has_column_privilege('authenticated', 'public.access_requests', 'reviewed_at', 'UPDATE')
  and has_column_privilege('authenticated', 'public.access_requests', 'updated_at', 'UPDATE'),
  'authenticated can update only access request decision columns'
);

select ok(
  not has_column_privilege('authenticated', 'public.access_requests', 'school_name', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.access_requests', 'contact_email', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.access_requests', 'tenant_id', 'UPDATE')
  and not has_column_privilege('authenticated', 'public.access_requests', 'source_metadata', 'UPDATE'),
  'authenticated cannot directly update access request intake/provisioning columns'
);

select ok(
  exists (
    select 1
    from pg_default_acl da
    join pg_roles owner_role on owner_role.oid = da.defaclrole
    join pg_namespace n on n.oid = da.defaclnamespace
    cross join lateral aclexplode(da.defaclacl) acl
    join pg_roles grantee on grantee.oid = acl.grantee
    where n.nspname = 'public'
      and da.defaclobjtype = 'r'
      and owner_role.rolname = current_user
      and grantee.rolname = 'authenticated'
      and acl.privilege_type = 'SELECT'
  ),
  'future public tables created by the migration owner default to authenticated select grants'
);

select ok(
  not exists (
    select 1
    from pg_default_acl da
    join pg_roles owner_role on owner_role.oid = da.defaclrole
    join pg_namespace n on n.oid = da.defaclnamespace
    cross join lateral aclexplode(da.defaclacl) acl
    join pg_roles grantee on grantee.oid = acl.grantee
    where n.nspname = 'public'
      and da.defaclobjtype = 'r'
      and owner_role.rolname = current_user
      and grantee.rolname = 'authenticated'
      and acl.privilege_type in ('INSERT', 'UPDATE', 'DELETE')
  ),
  'future public tables created by the migration owner do not default to authenticated direct writes'
);

select ok(
  not has_schema_privilege('anon', 'public', 'CREATE'),
  'anon does not receive broad public schema creation authority'
);

select ok(
  not has_table_privilege('anon', 'public.tenants', 'INSERT')
  and not has_table_privilege('anon', 'public.tenants', 'UPDATE')
  and not has_table_privilege('anon', 'public.tenants', 'DELETE'),
  'anon does not receive broad tenant table DML grants'
);

insert into auth.users (
  id,
  instance_id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  created_at,
  updated_at,
  raw_app_meta_data,
  raw_user_meta_data
) values
  (
    '1a000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'base-grants-a@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '1a000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'base-grants-b@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  );

insert into public.tenants (id, slug, display_name, status)
values
  ('2a000000-0000-0000-0000-000000000001', 'base-grants-alpha', 'Base Grants Alpha', 'active'),
  ('2a000000-0000-0000-0000-000000000002', 'base-grants-beta', 'Base Grants Beta', 'active');

insert into public.user_profiles (id, auth_user_id, email, display_name)
values
  ('3a000000-0000-0000-0000-000000000001', '1a000000-0000-0000-0000-000000000001', 'base-grants-a@example.test', 'Base Grants A'),
  ('3a000000-0000-0000-0000-000000000002', '1a000000-0000-0000-0000-000000000002', 'base-grants-b@example.test', 'Base Grants B');

insert into public.access_requests (
  id,
  tenant_id,
  school_name,
  contact_name,
  contact_email,
  status
) values
  (
    '4a000000-0000-0000-0000-000000000001',
    '2a000000-0000-0000-0000-000000000001',
    'Base Grants Alpha',
    'Alpha Contact',
    'alpha-contact@example.test',
    'provisioned'
  ),
  (
    '4a000000-0000-0000-0000-000000000002',
    '2a000000-0000-0000-0000-000000000002',
    'Base Grants Beta',
    'Beta Contact',
    'beta-contact@example.test',
    'provisioned'
  );

insert into public.academic_sessions (id, tenant_id, name, status)
values
  ('5a000000-0000-0000-0000-000000000001', '2a000000-0000-0000-0000-000000000001', 'Base Grants Alpha 2026', 'active'),
  ('5a000000-0000-0000-0000-000000000002', '2a000000-0000-0000-0000-000000000002', 'Base Grants Beta 2026', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '2a000000-0000-0000-0000-000000000001',
  '3a000000-0000-0000-0000-000000000001',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  '2a000000-0000-0000-0000-000000000002',
  '3a000000-0000-0000-0000-000000000002',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'school_administrator';

set local role authenticated;
set local "request.jwt.claim.sub" = '1a000000-0000-0000-0000-000000000001';

select is(
  (select count(*)::integer from public.tenants where slug like 'base-grants-%'),
  1,
  'authenticated base grants still leave tenant select bounded by RLS'
);

select is(
  (select count(*)::integer from public.memberships where tenant_id in (
    '2a000000-0000-0000-0000-000000000001',
    '2a000000-0000-0000-0000-000000000002'
  )),
  1,
  'authenticated base grants still leave membership select bounded by RLS'
);

select is(
  (select count(*)::integer from public.user_profiles where email like 'base-grants-%@example.test'),
  1,
  'authenticated base grants still leave profile select bounded by RLS'
);

select is(
  (select count(*)::integer from public.access_requests where school_name like 'Base Grants %'),
  0,
  'authenticated school actors still cannot read platform-only access requests'
);

select is(
  (select count(*)::integer from public.academic_sessions where name like 'Base Grants %'),
  1,
  'authenticated base grants still leave academic session reads bounded by RLS'
);

set local "request.jwt.claim.sub" = '1a000000-0000-0000-0000-000000000002';

select is(
  (select count(*)::integer from public.tenants where slug like 'base-grants-%'),
  1,
  'second authenticated actor sees only their own tenant after base grants'
);

select is(
  (select count(*)::integer from public.memberships where tenant_id in (
    '2a000000-0000-0000-0000-000000000001',
    '2a000000-0000-0000-0000-000000000002'
  )),
  1,
  'second authenticated actor sees only their own membership after base grants'
);

select is(
  (select count(*)::integer from public.user_profiles where email like 'base-grants-%@example.test'),
  1,
  'second authenticated actor sees only their own profile after base grants'
);

select is(
  (select count(*)::integer from public.access_requests where school_name like 'Base Grants %'),
  0,
  'second authenticated school actor still cannot read platform-only access requests'
);

select is(
  (select count(*)::integer from public.academic_sessions where name like 'Base Grants %'),
  1,
  'second authenticated actor sees only their own academic session after base grants'
);

reset role;

select * from finish();

rollback;
