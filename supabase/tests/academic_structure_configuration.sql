begin;

select plan(34);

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
    '15000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'academic-structure-admin@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '15000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'academic-structure-teacher@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '15000000-0000-0000-0000-000000000003',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'academic-structure-other-admin@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '15000000-0000-0000-0000-000000000004',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'academic-structure-platform@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '15000000-0000-0000-0000-000000000005',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'academic-structure-ict@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  );

insert into public.tenants (id, slug, display_name, tenant_type, status, school_type)
values
  ('25000000-0000-0000-0000-000000000001', 'academic-structure-school', 'Academic Structure School', 'school', 'active', 'secondary'),
  ('25000000-0000-0000-0000-000000000002', 'academic-structure-other-school', 'Other Academic Structure School', 'school', 'active', 'secondary'),
  ('25000000-0000-0000-0000-000000000003', 'academic-structure-platform', 'Academic Structure Platform', 'platform', 'active', null);

insert into public.user_profiles (id, auth_user_id, email, display_name)
values
  ('35000000-0000-0000-0000-000000000001', '15000000-0000-0000-0000-000000000001', 'academic-structure-admin@example.test', 'Academic Structure Admin'),
  ('35000000-0000-0000-0000-000000000002', '15000000-0000-0000-0000-000000000002', 'academic-structure-teacher@example.test', 'Academic Structure Teacher'),
  ('35000000-0000-0000-0000-000000000003', '15000000-0000-0000-0000-000000000003', 'academic-structure-other-admin@example.test', 'Other School Admin'),
  ('35000000-0000-0000-0000-000000000004', '15000000-0000-0000-0000-000000000004', 'academic-structure-platform@example.test', 'Platform Admin'),
  ('35000000-0000-0000-0000-000000000005', '15000000-0000-0000-0000-000000000005', 'academic-structure-ict@example.test', 'ICT Admin');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '25000000-0000-0000-0000-000000000001', '35000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '25000000-0000-0000-0000-000000000001', '35000000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '25000000-0000-0000-0000-000000000002', '35000000-0000-0000-0000-000000000003', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '25000000-0000-0000-0000-000000000003', '35000000-0000-0000-0000-000000000004', rt.id, 'active'
from public.role_templates rt where rt.slug = 'platform_super_admin';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '25000000-0000-0000-0000-000000000001', '35000000-0000-0000-0000-000000000005', rt.id, 'active'
from public.role_templates rt where rt.slug = 'ict_administrator';

insert into public.academic_sessions (id, tenant_id, name, start_date, end_date, status)
values
  (
    '45000000-0000-0000-0000-000000000001',
    '25000000-0000-0000-0000-000000000001',
    '2025/2026',
    '2025-09-01',
    '2026-07-31',
    'active'
  ),
  (
    '45000000-0000-0000-0000-000000000002',
    '25000000-0000-0000-0000-000000000002',
    'Other 2025/2026',
    '2025-09-01',
    '2026-07-31',
    'active'
  );

insert into public.academic_levels (id, tenant_id, name, sequence, status)
values (
  '55000000-0000-0000-0000-000000000001',
  '25000000-0000-0000-0000-000000000001',
  'JSS 2',
  8,
  'active'
);

-- has_tenant_permission() unit checks (require authenticated role context)
set local role authenticated;
set local "request.jwt.claim.sub" = '15000000-0000-0000-0000-000000000001';

select ok(
  public.has_tenant_permission(
    '25000000-0000-0000-0000-000000000001',
    'academic_structure.manage'
  ),
  'School Administrator has academic_structure.manage on their own tenant'
);

select ok(
  not public.has_tenant_permission(
    '25000000-0000-0000-0000-000000000002',
    'academic_structure.manage'
  ),
  'School Administrator does not have academic_structure.manage on another tenant'
);

-- Writes now flow exclusively through the security definer RPCs.
select isnt(
  (
    select id
    from public.create_academic_structure_row(
      'academic_session',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '{"name":"RPC 2026/2027","start_date":"2026-09-01","end_date":"2027-07-31"}'::jsonb
    )
  ),
  null,
  'School Administrator creates an academic session through the RPC'
);

select is(
  (
    select count(*)::integer
    from public.academic_sessions
    where tenant_id = '25000000-0000-0000-0000-000000000001'
      and name = 'RPC 2026/2027'
  ),
  1,
  'RPC-created session is persisted and readable under RLS'
);

select throws_like(
  $$
    insert into public.academic_sessions (tenant_id, name)
    values ('25000000-0000-0000-0000-000000000001', 'Direct Attempt')
  $$,
  '%permission denied%',
  'Direct INSERT on academic_sessions as authenticated is denied; the RPC is the only write path'
);

select isnt(
  (
    select id
    from public.create_academic_structure_row(
      'academic_term',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '{"session_id":"45000000-0000-0000-0000-000000000001","name":"First Term","sequence":1,"start_date":"2025-09-01","end_date":"2025-12-20"}'::jsonb
    )
  ),
  null,
  'RPC creates an academic term whose dates fall within the session range'
);

select throws_like(
  $$
    select id
    from public.create_academic_structure_row(
      'academic_term',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '{"session_id":"45000000-0000-0000-0000-000000000001","name":"Bad Term","sequence":2,"start_date":"2024-01-01","end_date":"2024-06-01"}'::jsonb
    )
  $$,
  '%ACADEMIC_STRUCTURE_TERM_DATE_RANGE%',
  'RPC rejects a term whose dates fall outside the session range'
);

select throws_like(
  $$
    select id
    from public.create_academic_structure_row(
      'academic_session',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '{"name":"2025/2026"}'::jsonb
    )
  $$,
  '%ACADEMIC_STRUCTURE_DUPLICATE_NAME%',
  'RPC maps a duplicate session name to a stable duplicate error'
);

set local "request.jwt.claim.sub" = '15000000-0000-0000-0000-000000000002';

select throws_like(
  $$
    select id
    from public.create_academic_structure_row(
      'academic_session',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '{"name":"Teacher Attempt"}'::jsonb
    )
  $$,
  '%ACADEMIC_STRUCTURE_FORBIDDEN%',
  'RPC denies a non-admin tenant member without academic_structure.manage'
);

set local "request.jwt.claim.sub" = '15000000-0000-0000-0000-000000000001';

select is(
  (
    select count(*)::integer
    from public.academic_sessions
    where tenant_id = '25000000-0000-0000-0000-000000000001'
      and name = 'Teacher Attempt'
  ),
  0,
  'A denied RPC call writes no row (authorization and write are atomic)'
);

set local "request.jwt.claim.sub" = '15000000-0000-0000-0000-000000000005';

select isnt(
  (
    select id
    from public.create_academic_structure_row(
      'department',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '{"name":"Sciences"}'::jsonb
    )
  ),
  null,
  'ICT Administrator with academic_structure.manage creates a department through the RPC'
);

select isnt(
  (
    select id
    from public.update_academic_structure_row(
      'department',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      (
        select id from public.departments
        where tenant_id = '25000000-0000-0000-0000-000000000001' and name = 'Sciences'
      ),
      '{"name":"Sciences Department"}'::jsonb
    )
  ),
  null,
  'RPC successfully updates a department name'
);

select is(
  (
    select count(*)::integer
    from public.departments
    where tenant_id = '25000000-0000-0000-0000-000000000001'
      and name = 'Sciences Department'
  ),
  1,
  'Updated department name is persisted'
);

set local "request.jwt.claim.sub" = '15000000-0000-0000-0000-000000000001';

select isnt(
  (
    select id
    from public.create_academic_structure_row(
      'academic_level',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '{"name":"JSS 3","sequence":9}'::jsonb
    )
  ),
  null,
  'RPC creates a second academic level for the duplicate-on-update test'
);

select throws_like(
  $$
    select id
    from public.update_academic_structure_row(
      'academic_level',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      (
        select id from public.academic_levels
        where tenant_id = '25000000-0000-0000-0000-000000000001' and name = 'JSS 3'
      ),
      '{"name":"JSS 2","category_id":null,"sequence":9}'::jsonb
    )
  $$,
  '%ACADEMIC_STRUCTURE_DUPLICATE_NAME%',
  'RPC maps a duplicate name on update to a stable duplicate error, independent of the create-path validation'
);

select throws_like(
  $$
    select id
    from public.update_academic_structure_row(
      'academic_term',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      (
        select id from public.academic_terms
        where tenant_id = '25000000-0000-0000-0000-000000000001' and name = 'First Term'
      ),
      '{"session_id":"45000000-0000-0000-0000-000000000001","name":"First Term","sequence":1,"start_date":"2024-01-01","end_date":"2024-06-01","status":"upcoming"}'::jsonb
    )
  $$,
  '%ACADEMIC_STRUCTURE_TERM_DATE_RANGE%',
  'RPC rejects an update whose term dates fall outside the session range, independent of the create-path validation'
);

select throws_like(
  $$
    select id
    from public.create_academic_structure_row(
      'subject',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '{"name":"Physics","department_id":"99999999-9999-9999-9999-999999999999"}'::jsonb
    )
  $$,
  '%ACADEMIC_STRUCTURE_INVALID_DEPARTMENT%',
  'RPC rejects a subject create whose department_id does not belong to this tenant'
);

select throws_like(
  $$
    select id
    from public.create_academic_structure_row(
      'academic_session',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '{"name":"Malformed Payload Session","start_date":"not-a-date","end_date":"2027-07-31"}'::jsonb
    )
  $$,
  '%ACADEMIC_STRUCTURE_INVALID_PAYLOAD%',
  'RPC maps a malformed direct-call payload (bad date text) to a stable validation error instead of a raw Postgres cast error'
);

select isnt(
  (
    select id
    from public.archive_academic_structure_row(
      'academic_level',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '55000000-0000-0000-0000-000000000001'
    )
  ),
  null,
  'School Administrator archives an academic level through the RPC'
);

select is(
  (
    select status
    from public.academic_levels
    where id = '55000000-0000-0000-0000-000000000001'
  ),
  'archived',
  'Archived level status is persisted'
);

select throws_like(
  $$
    select id
    from public.archive_academic_structure_row(
      'academic_level',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '55000000-0000-0000-0000-000000000001'
    )
  $$,
  '%ACADEMIC_STRUCTURE_ALREADY_ARCHIVED%',
  'RPC rejects archiving an already-archived record'
);

-- Level categories: create/archive only (no rename), and academic_level's
-- category_id linking + validation against them.
select isnt(
  (
    select id
    from public.create_academic_structure_row(
      'level_category',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '{"name":"Primary"}'::jsonb
    )
  ),
  null,
  'School Administrator creates a level category through the RPC'
);

select throws_like(
  $$
    select id
    from public.create_academic_structure_row(
      'level_category',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '{"name":"Primary"}'::jsonb
    )
  $$,
  '%ACADEMIC_STRUCTURE_DUPLICATE_NAME%',
  'RPC maps a duplicate level category name to a stable duplicate error'
);

select isnt(
  (
    select id
    from public.create_academic_structure_row(
      'academic_level',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      (
        select jsonb_build_object(
          'name', 'Primary 1',
          'category_id', (
            select id from public.level_categories
            where tenant_id = '25000000-0000-0000-0000-000000000001' and name = 'Primary'
          ),
          'sequence', 1
        )
      )
    )
  ),
  null,
  'RPC creates an academic level linked to a valid category_id'
);

select is(
  (
    select lc.name
    from public.academic_levels al
    join public.level_categories lc on lc.id = al.category_id
    where al.tenant_id = '25000000-0000-0000-0000-000000000001' and al.name = 'Primary 1'
  ),
  'Primary',
  'Created level is joined to the correct category'
);

select throws_like(
  $$
    select id
    from public.create_academic_structure_row(
      'academic_level',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '{"name":"Ghost Level","category_id":"99999999-9999-9999-9999-999999999999","sequence":2}'::jsonb
    )
  $$,
  '%ACADEMIC_STRUCTURE_INVALID_CATEGORY%',
  'RPC rejects an academic level create whose category_id does not belong to this tenant'
);

select throws_like(
  $$
    select id
    from public.update_academic_structure_row(
      'level_category',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      (
        select id from public.level_categories
        where tenant_id = '25000000-0000-0000-0000-000000000001' and name = 'Primary'
      ),
      '{"name":"Primary Renamed"}'::jsonb
    )
  $$,
  '%ACADEMIC_STRUCTURE_INVALID_ENTITY%',
  'RPC has no rename path for level_category - update is rejected as an invalid entity type'
);

select isnt(
  (
    select id
    from public.archive_academic_structure_row(
      'level_category',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      (
        select id from public.level_categories
        where tenant_id = '25000000-0000-0000-0000-000000000001' and name = 'Primary'
      )
    )
  ),
  null,
  'School Administrator archives a level category through the RPC'
);

select is(
  (
    select status
    from public.level_categories
    where tenant_id = '25000000-0000-0000-0000-000000000001' and name = 'Primary'
  ),
  'archived',
  'Archived level category status is persisted'
);

select throws_like(
  $$
    select id
    from public.archive_academic_structure_row(
      'level_category',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      (
        select id from public.level_categories
        where tenant_id = '25000000-0000-0000-0000-000000000001' and name = 'Primary'
      )
    )
  $$,
  '%ACADEMIC_STRUCTURE_ALREADY_ARCHIVED%',
  'RPC rejects archiving an already-archived level category'
);

select throws_like(
  $$
    select id
    from public.update_academic_structure_row(
      'department',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '99999999-9999-9999-9999-999999999999',
      '{"name":"Ghost Department"}'::jsonb
    )
  $$,
  '%ACADEMIC_STRUCTURE_NOT_FOUND%',
  'RPC update of a record that does not exist for this tenant raises NOT_FOUND'
);

set local "request.jwt.claim.sub" = '15000000-0000-0000-0000-000000000003';

select throws_like(
  $$
    select id
    from public.create_academic_structure_row(
      'academic_session',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '{"name":"Cross Tenant Attempt"}'::jsonb
    )
  $$,
  '%ACADEMIC_STRUCTURE_FORBIDDEN%',
  'RPC denies an administrator from another tenant writing into this tenant'
);

set local "request.jwt.claim.sub" = '15000000-0000-0000-0000-000000000004';

select throws_like(
  $$
    select id
    from public.create_academic_structure_row(
      'academic_session',
      '25000000-0000-0000-0000-000000000001',
      'academic-structure-school',
      '{"name":"Platform Attempt"}'::jsonb
    )
  $$,
  '%ACADEMIC_STRUCTURE_FORBIDDEN%',
  'RPC denies an Platform platform actor without a matching school membership'
);

reset role;

select ok(
  (
    select count(*)
    from public.audit_events
    where tenant_id = '25000000-0000-0000-0000-000000000001'
      and action = 'academic_structure.created'
      and entity_type = 'academic_session'
      and new_values->>'name' = 'RPC 2026/2027'
  ) = 1,
  'Creating a session through the RPC writes exactly one atomic audit event'
);

select * from finish();

rollback;
