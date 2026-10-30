begin;

select plan(36);

-- ---------------------------------------------------------------------------
-- Catalog: permissions seeded, role-template mappings correct.
-- ---------------------------------------------------------------------------
select ok(
  exists (select 1 from public.permissions where code = 'records.guardian.read'),
  'records.guardian.read permission is seeded'
);
select ok(
  exists (select 1 from public.permissions where code = 'records.guardian.manage'),
  'records.guardian.manage permission is seeded'
);
select ok(
  exists (
    select 1
    from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'hod'
      and p.code = 'records.guardian.read'
      and rtp.granted = true
  ),
  'the hod role template is granted records.guardian.read'
);

-- ---------------------------------------------------------------------------
-- Grants: all five RPCs are authenticated-only, never public/anon.
-- ---------------------------------------------------------------------------
select ok(
  has_function_privilege('authenticated', 'public.create_guardian_record(uuid,text,jsonb)', 'EXECUTE'),
  'authenticated can create guardian records'
);
select ok(
  has_function_privilege('authenticated', 'public.update_guardian_record(uuid,text,uuid,jsonb)', 'EXECUTE'),
  'authenticated can update guardian records'
);
select ok(
  has_function_privilege('authenticated', 'public.archive_guardian_record(uuid,text,uuid)', 'EXECUTE'),
  'authenticated can archive guardian records'
);
select ok(
  has_function_privilege('authenticated', 'public.link_student_guardian(uuid,text,uuid,uuid,text,boolean)', 'EXECUTE'),
  'authenticated can link students to guardians'
);
select ok(
  has_function_privilege('authenticated', 'public.unlink_student_guardian(uuid,text,uuid)', 'EXECUTE'),
  'authenticated can unlink students from guardians'
);
select ok(
  not has_function_privilege('public', 'public.create_guardian_record(uuid,text,jsonb)', 'EXECUTE'),
  'public cannot create guardian records'
);
select ok(
  not has_function_privilege('anon', 'public.link_student_guardian(uuid,text,uuid,uuid,text,boolean)', 'EXECUTE'),
  'anon cannot link students to guardians'
);
select ok(
  (
    select bool_and(
      not has_table_privilege('authenticated', format('public.%I', table_name), 'INSERT')
      and not has_table_privilege('authenticated', format('public.%I', table_name), 'UPDATE')
      and not has_table_privilege('authenticated', format('public.%I', table_name), 'DELETE')
    )
    from (values ('guardians'), ('student_guardians')) as tables(table_name)
  ),
  'authenticated has no direct insert/update/delete on guardian or link tables - writes must go through the RPC'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('81000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'guardian-admin@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('81000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'guardian-teacher-scoped@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('81000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'guardian-teacher-nomanage@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('81000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'guardian-ict-scoped@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('81000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'guardian-other-tenant-admin@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('81000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'guardian-hod-scoped@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('82000000-0000-0000-0000-000000000001', 'guardian-records-school', 'Guardian Records School', 'school', 'active'),
  ('82000000-0000-0000-0000-000000000002', 'guardian-records-other-school', 'Guardian Records Other School', 'school', 'active'),
  ('82000000-0000-0000-0000-000000000003', 'guardian-records-suspended-school', 'Guardian Records Suspended School', 'school', 'suspended');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id in (
    '82000000-0000-0000-0000-000000000001',
    '82000000-0000-0000-0000-000000000002'
  )
  and m.slug = 'records';

insert into public.academic_levels (id, tenant_id, name, sequence, status)
values
  ('84000000-0000-0000-0000-000000000001', '82000000-0000-0000-0000-000000000001', 'JSS 1', 1, 'active'),
  ('84000000-0000-0000-0000-000000000002', '82000000-0000-0000-0000-000000000001', 'JSS 2', 2, 'active');

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('83000000-0000-0000-0000-000000000001', '81000000-0000-0000-0000-000000000001', 'guardian-admin@example.test', 'Guardian Admin', 'active'),
  ('83000000-0000-0000-0000-000000000002', '81000000-0000-0000-0000-000000000002', 'guardian-teacher-scoped@example.test', 'Scoped Teacher', 'active'),
  ('83000000-0000-0000-0000-000000000003', '81000000-0000-0000-0000-000000000003', 'guardian-teacher-nomanage@example.test', 'No Manage Teacher', 'active'),
  ('83000000-0000-0000-0000-000000000004', '81000000-0000-0000-0000-000000000004', 'guardian-ict-scoped@example.test', 'Scoped ICT Admin', 'active'),
  ('83000000-0000-0000-0000-000000000005', '81000000-0000-0000-0000-000000000005', 'guardian-other-tenant-admin@example.test', 'Other Tenant Admin', 'active'),
  ('83000000-0000-0000-0000-000000000006', '81000000-0000-0000-0000-000000000006', 'guardian-hod-scoped@example.test', 'Scoped HOD', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '82000000-0000-0000-0000-000000000001', '83000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

-- Teacher scoped to JSS 1 only (read-only, no records.guardian.manage).
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select '82000000-0000-0000-0000-000000000001', '83000000-0000-0000-0000-000000000002', rt.id, 'active', '{"academicLevelIds": ["84000000-0000-0000-0000-000000000001"]}'::jsonb
from public.role_templates rt where rt.slug = 'teacher';

-- Teacher with the default empty scope: should not become unrestricted.
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '82000000-0000-0000-0000-000000000001', '83000000-0000-0000-0000-000000000003', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

-- ICT admin (has records.guardian.manage, unlike teacher) scoped to JSS 1 only.
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select '82000000-0000-0000-0000-000000000001', '83000000-0000-0000-0000-000000000004', rt.id, 'active', '{"academicLevelIds": ["84000000-0000-0000-0000-000000000001"]}'::jsonb
from public.role_templates rt where rt.slug = 'ict_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '82000000-0000-0000-0000-000000000002', '83000000-0000-0000-0000-000000000005', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

-- HOD scoped to JSS 1 only - same read-only shape as teacher, distinct role.
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select '82000000-0000-0000-0000-000000000001', '83000000-0000-0000-0000-000000000006', rt.id, 'active', '{"academicLevelIds": ["84000000-0000-0000-0000-000000000001"]}'::jsonb
from public.role_templates rt where rt.slug = 'hod';

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Unauthenticated caller.
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ select * from public.create_guardian_record('82000000-0000-0000-0000-000000000001', 'guardian-records-school', '{"first_name":"X","last_name":"Y"}'::jsonb) $$,
  'P0001',
  'GUARDIAN_RECORD_PROFILE_REQUIRED',
  'an unauthenticated caller is rejected'
);

set local "request.jwt.claim.sub" = '81000000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- Create, atomic audit, and duplicate-link rejection.
-- ---------------------------------------------------------------------------
select id as jss1_student from public.create_student_record(
  '82000000-0000-0000-0000-000000000001',
  'guardian-records-school',
  '{"first_name":"In","last_name":"ScopeJSS1","academic_level_id":"84000000-0000-0000-0000-000000000001"}'::jsonb
) \gset

select id as jss2_student from public.create_student_record(
  '82000000-0000-0000-0000-000000000001',
  'guardian-records-school',
  '{"first_name":"Out","last_name":"ScopeJSS2","academic_level_id":"84000000-0000-0000-0000-000000000002"}'::jsonb
) \gset

select id as jss1_guardian from public.create_guardian_record(
  '82000000-0000-0000-0000-000000000001',
  'guardian-records-school',
  '{"first_name":"Grace","last_name":"Hopper","email":"grace@example.test"}'::jsonb
) \gset

select is(
  (
    select count(*)::integer from public.audit_events
    where entity_type = 'guardian'
      and entity_id = :'jss1_guardian'::uuid
      and action = 'records.guardian.created'
  ),
  1,
  'guardian creation writes exactly one atomic audit event'
);

select id as jss1_link from public.link_student_guardian(
  '82000000-0000-0000-0000-000000000001',
  'guardian-records-school',
  :'jss1_student'::uuid,
  :'jss1_guardian'::uuid,
  'Mother',
  true
) \gset

select is(
  (
    select count(*)::integer from public.audit_events
    where entity_type = 'student_guardian_link'
      and entity_id = :'jss1_link'::uuid
      and action = 'records.guardian_link.created'
  ),
  1,
  'link creation writes exactly one atomic audit event'
);

select throws_ok(
  $$
    select id from public.link_student_guardian(
      '82000000-0000-0000-0000-000000000001',
      'guardian-records-school',
      (select id from public.students where tenant_id = '82000000-0000-0000-0000-000000000001' and last_name = 'ScopeJSS1'),
      (select id from public.guardians where tenant_id = '82000000-0000-0000-0000-000000000001' and last_name = 'Hopper'),
      'Mother',
      true
    )
  $$,
  'P0001',
  'GUARDIAN_RECORD_LINK_ALREADY_EXISTS',
  'linking the same student and guardian twice is rejected as a duplicate'
);

select id as jss2_guardian from public.create_guardian_record(
  '82000000-0000-0000-0000-000000000001',
  'guardian-records-school',
  '{"first_name":"Alan","last_name":"Turing","email":"alan@example.test"}'::jsonb
) \gset

select public.link_student_guardian(
  '82000000-0000-0000-0000-000000000001',
  'guardian-records-school',
  :'jss2_student'::uuid,
  :'jss2_guardian'::uuid,
  'Father',
  true
);

select id as unlinked_guardian from public.create_guardian_record(
  '82000000-0000-0000-0000-000000000001',
  'guardian-records-school',
  '{"first_name":"Nikola","last_name":"Tesla"}'::jsonb
) \gset

-- ---------------------------------------------------------------------------
-- Update / archive round-trip.
-- ---------------------------------------------------------------------------
select isnt(
  (
    select id from public.update_guardian_record(
      '82000000-0000-0000-0000-000000000001',
      'guardian-records-school',
      :'jss1_guardian'::uuid,
      '{"first_name":"Grace","last_name":"Hopper-Murray","email":"grace@example.test"}'::jsonb
    )
  ),
  null,
  'updating a guardian record succeeds'
);

select isnt(
  (
    select id from public.archive_guardian_record(
      '82000000-0000-0000-0000-000000000001',
      'guardian-records-school',
      :'unlinked_guardian'::uuid
    )
  ),
  null,
  'archiving a guardian record succeeds'
);

select throws_ok(
  $$
    select id from public.archive_guardian_record(
      '82000000-0000-0000-0000-000000000001',
      'guardian-records-school',
      (select id from public.guardians where tenant_id = '82000000-0000-0000-0000-000000000001' and last_name = 'Tesla')
    )
  $$,
  'P0001',
  'GUARDIAN_RECORD_ALREADY_ARCHIVED',
  'archiving an already-archived guardian is rejected'
);

select throws_ok(
  $$
    select id from public.update_guardian_record(
      '82000000-0000-0000-0000-000000000001',
      'guardian-records-school',
      '84900000-0000-0000-0000-000000000099'::uuid,
      '{"first_name":"Missing","last_name":"Guardian"}'::jsonb
    )
  $$,
  'P0001',
  'GUARDIAN_RECORD_NOT_FOUND',
  'updating a non-existent guardian is rejected'
);

-- ---------------------------------------------------------------------------
-- Suspended tenant.
-- ---------------------------------------------------------------------------
select throws_ok(
  $$
    select id from public.create_guardian_record(
      '82000000-0000-0000-0000-000000000003',
      'guardian-records-suspended-school',
      '{"first_name":"Blocked","last_name":"Guardian"}'::jsonb
    )
  $$,
  'P0001',
  'GUARDIAN_RECORD_TENANT_SUSPENDED',
  'a suspended tenant blocks guardian record creation'
);

-- ---------------------------------------------------------------------------
-- Permission boundary: a teacher has records.guardian.read but not .manage.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = '81000000-0000-0000-0000-000000000002';

select throws_ok(
  $$
    select id from public.create_guardian_record(
      '82000000-0000-0000-0000-000000000001',
      'guardian-records-school',
      '{"first_name":"NoManage","last_name":"Attempt"}'::jsonb
    )
  $$,
  'P0001',
  'GUARDIAN_RECORD_FORBIDDEN',
  'a teacher without records.guardian.manage cannot create a guardian record'
);

-- ---------------------------------------------------------------------------
-- Cross-tenant isolation.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = '81000000-0000-0000-0000-000000000005';

select throws_ok(
  $$
    select id from public.create_guardian_record(
      '82000000-0000-0000-0000-000000000001',
      'guardian-records-school',
      '{"first_name":"CrossTenant","last_name":"Attempt"}'::jsonb
    )
  $$,
  'P0001',
  'GUARDIAN_RECORD_FORBIDDEN',
  'an administrator from another tenant cannot create this tenant''s guardian records'
);

select is(
  (select count(*)::integer from public.guardians where tenant_id = '82000000-0000-0000-0000-000000000001'),
  0,
  'an administrator from another tenant cannot read this tenant''s guardian records (RLS tenant isolation)'
);

-- ---------------------------------------------------------------------------
-- Scope boundary: the single most important proof in this file.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = '81000000-0000-0000-0000-000000000001';

select is(
  (select count(*)::integer from public.guardians where tenant_id = '82000000-0000-0000-0000-000000000001' and last_name in ('Hopper-Murray', 'Turing')),
  2,
  'an unrestricted school_administrator sees guardians across all academic levels'
);

-- Teacher scoped to JSS 1 sees only the JSS1-linked guardian, not the
-- JSS2-linked one.
set local "request.jwt.claim.sub" = '81000000-0000-0000-0000-000000000002';

select is(
  (select last_name from public.guardians where id = :'jss1_guardian'::uuid),
  'Hopper-Murray',
  'a teacher scoped to JSS 1 can see the guardian linked to the in-scope student'
);

select is(
  (select count(*)::integer from public.guardians where id = :'jss2_guardian'::uuid),
  0,
  'a teacher scoped to JSS 1 cannot see the guardian linked to the out-of-scope JSS 2 student'
);

select is(
  (select count(*)::integer from public.guardians where id = :'unlinked_guardian'::uuid),
  0,
  'a scoped teacher (read-only, no .manage) cannot see an unlinked guardian'
);

-- A teacher/HOD with default empty scope should not become unrestricted.
set local "request.jwt.claim.sub" = '81000000-0000-0000-0000-000000000003';

select is(
  (select count(*)::integer from public.guardians where tenant_id = '82000000-0000-0000-0000-000000000001' and last_name in ('Hopper-Murray', 'Turing')),
  0,
  'a teacher with empty/default scope does not see every guardian'
);

-- HOD (distinct role template) scoped to JSS 1 mirrors the teacher proof.
set local "request.jwt.claim.sub" = '81000000-0000-0000-0000-000000000006';

select is(
  (select last_name from public.guardians where id = :'jss1_guardian'::uuid),
  'Hopper-Murray',
  'an HOD scoped to JSS 1 can see the guardian linked to the in-scope student'
);

select is(
  (select count(*)::integer from public.guardians where id = :'jss2_guardian'::uuid),
  0,
  'an HOD scoped to JSS 1 cannot see the guardian linked to the out-of-scope JSS 2 student'
);

-- ---------------------------------------------------------------------------
-- Unlinked-guardian-visible-to-manager proof (the day-one fix).
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = '81000000-0000-0000-0000-000000000004';

select id as ict_unlinked_guardian from public.create_guardian_record(
  '82000000-0000-0000-0000-000000000001',
  'guardian-records-school',
  '{"first_name":"Marie","last_name":"Curie"}'::jsonb
) \gset

select is(
  (select count(*)::integer from public.guardians where id = :'ict_unlinked_guardian'::uuid),
  1,
  'a scoped ICT administrator holding records.guardian.manage can see an unlinked guardian they just created'
);

-- ---------------------------------------------------------------------------
-- Write-path scope enforcement.
-- ---------------------------------------------------------------------------
-- The scoped ICT administrator's own session cannot see the out-of-scope
-- JSS2 student via RLS, so a subquery embedded in the throws_ok body (which
-- runs as that actor) can't resolve its id. Substitute the id captured
-- earlier by the unrestricted admin via format(), whose arguments (unlike
-- text embedded inside a dollar-quoted throws_ok body) are resolved by psql
-- before the string is built.
select throws_ok(
  format(
    $fmt$ select id from public.link_student_guardian('82000000-0000-0000-0000-000000000001', 'guardian-records-school', '%s'::uuid, (select id from public.guardians where tenant_id = '82000000-0000-0000-0000-000000000001' and last_name = 'Curie'), 'Uncle', false) $fmt$,
    :'jss2_student'
  ),
  'P0001',
  'GUARDIAN_RECORD_SCOPE_DENIED',
  'a scoped ICT administrator cannot link a guardian to a student outside their assigned scope'
);

select isnt(
  (
    select id from public.link_student_guardian(
      '82000000-0000-0000-0000-000000000001',
      'guardian-records-school',
      :'jss1_student'::uuid,
      :'ict_unlinked_guardian'::uuid,
      'Uncle',
      false
    )
  ),
  null,
  'the same scoped ICT administrator can link a guardian to a student inside their assigned scope'
);

-- Guardian-side scope re-verification (review fix): the scoped ICT admin's
-- own session cannot see jss2_guardian via RLS (it is linked only to the
-- out-of-scope JSS2 student), so a subquery can't resolve its id either -
-- substitute the id captured earlier by the unrestricted admin via format(),
-- same reasoning as the student-side case above.
select throws_ok(
  format(
    $fmt$ select id from public.link_student_guardian('82000000-0000-0000-0000-000000000001', 'guardian-records-school', (select id from public.students where tenant_id = '82000000-0000-0000-0000-000000000001' and last_name = 'ScopeJSS1'), '%s'::uuid, 'Uncle', false) $fmt$,
    :'jss2_guardian'
  ),
  'P0001',
  'GUARDIAN_RECORD_SCOPE_DENIED',
  'a scoped ICT administrator cannot link an out-of-scope guardian (visible to them only by id) to an in-scope student'
);

-- ---------------------------------------------------------------------------
-- Relationship-integrity proof for AC3: removing a student_guardians row
-- removes that guardian/student pairing from every query joining through it
-- - a guardian and a student are only ever associated via an explicit link
-- row, never implied by tenant membership alone.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = '81000000-0000-0000-0000-000000000001';

select public.unlink_student_guardian(
  '82000000-0000-0000-0000-000000000001',
  'guardian-records-school',
  :'jss1_link'::uuid
);

select is(
  (select count(*)::integer from public.student_guardians where id = :'jss1_link'::uuid),
  0,
  'unlinking removes the student_guardians row entirely'
);

set local "request.jwt.claim.sub" = '81000000-0000-0000-0000-000000000002';

select is(
  (select count(*)::integer from public.guardians where id = :'jss1_guardian'::uuid),
  0,
  'after unlinking, the formerly-linked guardian is no longer visible to the scoped teacher (relationship-integrity proof)'
);

reset role;

select * from finish();

rollback;
