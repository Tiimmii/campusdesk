begin;

select plan(36);

-- ---------------------------------------------------------------------------
-- Catalog: permissions seeded, role-template mappings correct.
-- ---------------------------------------------------------------------------
select ok(
  exists (select 1 from public.permissions where code = 'records.prospect.read'),
  'records.prospect.read permission is seeded'
);
select ok(
  exists (select 1 from public.permissions where code = 'records.prospect.manage'),
  'records.prospect.manage permission is seeded'
);
select ok(
  exists (
    select 1
    from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'admissions_officer'
      and p.code = 'records.prospect.manage'
      and rtp.granted = true
  ),
  'the admissions_officer role template is granted records.prospect.manage'
);
select ok(
  exists (
    select 1
    from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'admissions_officer'
      and p.code = 'records.guardian.manage'
      and rtp.granted = true
  ),
  'the admissions_officer role template is granted records.guardian.manage - required to link prospects to guardians'
);
select ok(
  not exists (
    select 1
    from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'teacher'
      and p.code = 'records.prospect.read'
  ),
  'the teacher role template is not granted records.prospect.read - no established use case for it'
);

-- ---------------------------------------------------------------------------
-- Grants: all five RPCs are authenticated-only, never public/anon.
-- ---------------------------------------------------------------------------
select ok(
  has_function_privilege('authenticated', 'public.create_prospect_record(uuid,text,jsonb)', 'EXECUTE'),
  'authenticated can create prospect records'
);
select ok(
  has_function_privilege('authenticated', 'public.update_prospect_record(uuid,text,uuid,jsonb)', 'EXECUTE'),
  'authenticated can update prospect records'
);
select ok(
  has_function_privilege('authenticated', 'public.archive_prospect_record(uuid,text,uuid)', 'EXECUTE'),
  'authenticated can archive prospect records'
);
select ok(
  has_function_privilege('authenticated', 'public.link_prospect_guardian(uuid,text,uuid,uuid,text,boolean)', 'EXECUTE'),
  'authenticated can link prospects to guardians'
);
select ok(
  has_function_privilege('authenticated', 'public.unlink_prospect_guardian(uuid,text,uuid)', 'EXECUTE'),
  'authenticated can unlink prospects from guardians'
);
select ok(
  not has_function_privilege('public', 'public.create_prospect_record(uuid,text,jsonb)', 'EXECUTE'),
  'public cannot create prospect records'
);
select ok(
  not has_function_privilege('anon', 'public.link_prospect_guardian(uuid,text,uuid,uuid,text,boolean)', 'EXECUTE'),
  'anon cannot link prospects to guardians'
);
select ok(
  (
    select bool_and(
      not has_table_privilege('authenticated', format('public.%I', table_name), 'INSERT')
      and not has_table_privilege('authenticated', format('public.%I', table_name), 'UPDATE')
      and not has_table_privilege('authenticated', format('public.%I', table_name), 'DELETE')
    )
    from (values ('prospects'), ('prospect_guardians')) as tables(table_name)
  ),
  'authenticated has no direct insert/update/delete on prospect or link tables - writes must go through the RPC'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('90000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'prospect-admin@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('90000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'prospect-admissions@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('90000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'prospect-teacher@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('90000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'prospect-other-tenant-admin@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('90000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'prospect-ict-scoped@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('91000000-0000-0000-0000-000000000001', 'prospect-records-school', 'Prospect Records School', 'school', 'active'),
  ('91000000-0000-0000-0000-000000000002', 'prospect-records-other-school', 'Prospect Records Other School', 'school', 'active'),
  ('91000000-0000-0000-0000-000000000003', 'prospect-records-suspended-school', 'Prospect Records Suspended School', 'school', 'suspended');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id in (
    '91000000-0000-0000-0000-000000000001',
    '91000000-0000-0000-0000-000000000002'
  )
  and m.slug = 'records';

insert into public.academic_levels (id, tenant_id, name, sequence, status)
values
  ('92000000-0000-0000-0000-000000000001', '91000000-0000-0000-0000-000000000001', 'JSS 1', 1, 'active'),
  ('92000000-0000-0000-0000-000000000002', '91000000-0000-0000-0000-000000000001', 'JSS 2', 2, 'active');

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('93000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000001', 'prospect-admin@example.test', 'Prospect Admin', 'active'),
  ('93000000-0000-0000-0000-000000000002', '90000000-0000-0000-0000-000000000002', 'prospect-admissions@example.test', 'Admissions Officer', 'active'),
  ('93000000-0000-0000-0000-000000000003', '90000000-0000-0000-0000-000000000003', 'prospect-teacher@example.test', 'Plain Teacher', 'active'),
  ('93000000-0000-0000-0000-000000000004', '90000000-0000-0000-0000-000000000004', 'prospect-other-tenant-admin@example.test', 'Other Tenant Admin', 'active'),
  ('93000000-0000-0000-0000-000000000005', '90000000-0000-0000-0000-000000000005', 'prospect-ict-scoped@example.test', 'Scoped ICT Admin', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '91000000-0000-0000-0000-000000000001', '93000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '91000000-0000-0000-0000-000000000001', '93000000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'admissions_officer';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '91000000-0000-0000-0000-000000000001', '93000000-0000-0000-0000-000000000003', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '91000000-0000-0000-0000-000000000002', '93000000-0000-0000-0000-000000000004', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

-- ICT admin (has records.guardian.manage, unlike teacher) scoped to JSS 1 only.
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select '91000000-0000-0000-0000-000000000001', '93000000-0000-0000-0000-000000000005', rt.id, 'active', '{"academicLevelIds": ["92000000-0000-0000-0000-000000000001"]}'::jsonb
from public.role_templates rt where rt.slug = 'ict_administrator';

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Unauthenticated caller.
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ select * from public.create_prospect_record('91000000-0000-0000-0000-000000000001', 'prospect-records-school', '{"first_name":"X","last_name":"Y"}'::jsonb) $$,
  'P0001',
  'PROSPECT_RECORD_PROFILE_REQUIRED',
  'an unauthenticated caller is rejected'
);

set local "request.jwt.claim.sub" = '90000000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- Create, atomic audit, invalid payload rejection.
-- ---------------------------------------------------------------------------
select id as prospect_1 from public.create_prospect_record(
  '91000000-0000-0000-0000-000000000001',
  'prospect-records-school',
  '{"first_name":"Ada","last_name":"Lovelace","email":"ada@example.test"}'::jsonb
) \gset

select is(
  (
    select count(*)::integer from public.audit_events
    where entity_type = 'prospect'
      and entity_id = :'prospect_1'::uuid
      and action = 'records.prospect.created'
  ),
  1,
  'prospect creation writes exactly one atomic audit event'
);

select throws_ok(
  $$
    select id from public.create_prospect_record(
      '91000000-0000-0000-0000-000000000001',
      'prospect-records-school',
      '{"first_name":"Bad","last_name":"Status","status":"converted"}'::jsonb
    )
  $$,
  'P0001',
  'PROSPECT_RECORD_INVALID_PAYLOAD',
  'an unrecognized status value is rejected on create'
);

select throws_ok(
  $$
    select id from public.create_prospect_record(
      '91000000-0000-0000-0000-000000000001',
      'prospect-records-school',
      '{"first_name":"Bad","last_name":"Eligibility","eligibility_status":"unknown"}'::jsonb
    )
  $$,
  'P0001',
  'PROSPECT_RECORD_INVALID_PAYLOAD',
  'an unrecognized eligibility_status value is rejected on create'
);

-- ---------------------------------------------------------------------------
-- Duplicate email protection (tenant-scoped, case-insensitive, only
-- enforced when an email is actually present).
-- ---------------------------------------------------------------------------
select throws_ok(
  $$
    select id from public.create_prospect_record(
      '91000000-0000-0000-0000-000000000001',
      'prospect-records-school',
      '{"first_name":"Dup","last_name":"Email","email":"ADA@Example.TEST"}'::jsonb
    )
  $$,
  'P0001',
  'PROSPECT_RECORD_DUPLICATE_EMAIL',
  'creating a prospect with an email that already exists (case-insensitive) is rejected'
);

select id as prospect_no_email_1 from public.create_prospect_record(
  '91000000-0000-0000-0000-000000000001',
  'prospect-records-school',
  '{"first_name":"No","last_name":"EmailOne"}'::jsonb
) \gset

select isnt(
  (
    select id from public.create_prospect_record(
      '91000000-0000-0000-0000-000000000001',
      'prospect-records-school',
      '{"first_name":"No","last_name":"EmailTwo"}'::jsonb
    )
  ),
  null,
  'two prospects with no email do not collide against the partial unique index'
);

select throws_ok(
  format(
    $fmt$
      select id from public.update_prospect_record(
        '91000000-0000-0000-0000-000000000001',
        'prospect-records-school',
        '%s'::uuid,
        '{"first_name":"No","last_name":"EmailOne","email":"ada@example.test"}'::jsonb
      )
    $fmt$,
    :'prospect_no_email_1'
  ),
  'P0001',
  'PROSPECT_RECORD_DUPLICATE_EMAIL',
  'updating a prospect email to collide with another prospect is rejected'
);

-- ---------------------------------------------------------------------------
-- Update / archive round-trip.
-- ---------------------------------------------------------------------------
select isnt(
  (
    select id from public.update_prospect_record(
      '91000000-0000-0000-0000-000000000001',
      'prospect-records-school',
      :'prospect_1'::uuid,
      '{"first_name":"Ada","last_name":"Lovelace","email":"ada@example.test","status":"applied","eligibility_status":"eligible"}'::jsonb
    )
  ),
  null,
  'updating a prospect record succeeds'
);

select throws_ok(
  format(
    $fmt$
      select id from public.update_prospect_record(
        '91000000-0000-0000-0000-000000000001',
        'prospect-records-school',
        '%s'::uuid,
        '{"first_name":"Ada","last_name":"Lovelace","status":"archived"}'::jsonb
      )
    $fmt$,
    :'prospect_1'
  ),
  'P0001',
  'PROSPECT_RECORD_INVALID_PAYLOAD',
  'setting status to archived through update_prospect_record is rejected - only archive_prospect_record may do that'
);

select id as prospect_to_archive from public.create_prospect_record(
  '91000000-0000-0000-0000-000000000001',
  'prospect-records-school',
  '{"first_name":"Nikola","last_name":"Tesla"}'::jsonb
) \gset

select isnt(
  (
    select id from public.archive_prospect_record(
      '91000000-0000-0000-0000-000000000001',
      'prospect-records-school',
      :'prospect_to_archive'::uuid
    )
  ),
  null,
  'archiving a prospect record succeeds'
);

select throws_ok(
  format(
    $fmt$ select id from public.archive_prospect_record('91000000-0000-0000-0000-000000000001', 'prospect-records-school', '%s'::uuid) $fmt$,
    :'prospect_to_archive'
  ),
  'P0001',
  'PROSPECT_RECORD_ALREADY_ARCHIVED',
  'archiving an already-archived prospect is rejected'
);

select throws_ok(
  $$
    select id from public.update_prospect_record(
      '91000000-0000-0000-0000-000000000001',
      'prospect-records-school',
      '90900000-0000-0000-0000-000000000099'::uuid,
      '{"first_name":"Missing","last_name":"Prospect"}'::jsonb
    )
  $$,
  'P0001',
  'PROSPECT_RECORD_NOT_FOUND',
  'updating a non-existent prospect is rejected'
);

-- ---------------------------------------------------------------------------
-- Suspended tenant.
-- ---------------------------------------------------------------------------
select throws_ok(
  $$
    select id from public.create_prospect_record(
      '91000000-0000-0000-0000-000000000003',
      'prospect-records-suspended-school',
      '{"first_name":"Blocked","last_name":"Prospect"}'::jsonb
    )
  $$,
  'P0001',
  'PROSPECT_RECORD_TENANT_SUSPENDED',
  'a suspended tenant blocks prospect record creation'
);

-- ---------------------------------------------------------------------------
-- Permission boundary: a plain teacher has neither records.prospect.manage
-- nor records.guardian.manage.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = '90000000-0000-0000-0000-000000000003';

select throws_ok(
  $$
    select id from public.create_prospect_record(
      '91000000-0000-0000-0000-000000000001',
      'prospect-records-school',
      '{"first_name":"NoManage","last_name":"Attempt"}'::jsonb
    )
  $$,
  'P0001',
  'PROSPECT_RECORD_FORBIDDEN',
  'a teacher without records.prospect.manage cannot create a prospect record'
);

select throws_ok(
  format(
    $fmt$
      select id from public.link_prospect_guardian(
        '91000000-0000-0000-0000-000000000001', 'prospect-records-school',
        '%s'::uuid,
        (select id from public.guardians limit 1),
        'Mother', false
      )
    $fmt$,
    :'prospect_1'
  ),
  'P0001',
  'GUARDIAN_RECORD_FORBIDDEN',
  'a teacher without records.guardian.manage cannot link a guardian to a prospect'
);

-- ---------------------------------------------------------------------------
-- Cross-tenant isolation.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = '90000000-0000-0000-0000-000000000004';

select throws_ok(
  $$
    select id from public.create_prospect_record(
      '91000000-0000-0000-0000-000000000001',
      'prospect-records-school',
      '{"first_name":"CrossTenant","last_name":"Attempt"}'::jsonb
    )
  $$,
  'P0001',
  'PROSPECT_RECORD_FORBIDDEN',
  'an administrator from another tenant cannot create this tenant''s prospect records'
);

select is(
  (select count(*)::integer from public.prospects where tenant_id = '91000000-0000-0000-0000-000000000001'),
  0,
  'an administrator from another tenant cannot read this tenant''s prospect records (RLS tenant isolation)'
);

-- ---------------------------------------------------------------------------
-- admissions_officer: the intended primary actor for this domain.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = '90000000-0000-0000-0000-000000000002';

select id as prospect_2 from public.create_prospect_record(
  '91000000-0000-0000-0000-000000000001',
  'prospect-records-school',
  '{"first_name":"Grace","last_name":"Hopper"}'::jsonb
) \gset

select id as guardian_1 from public.create_guardian_record(
  '91000000-0000-0000-0000-000000000001',
  'prospect-records-school',
  '{"first_name":"Parent","last_name":"Hopper","email":"parent-hopper@example.test"}'::jsonb
) \gset

select id as link_1 from public.link_prospect_guardian(
  '91000000-0000-0000-0000-000000000001',
  'prospect-records-school',
  :'prospect_2'::uuid,
  :'guardian_1'::uuid,
  'Mother',
  true
) \gset

select is(
  (
    select count(*)::integer from public.audit_events
    where entity_type = 'prospect_guardian_link'
      and entity_id = :'link_1'::uuid
      and action = 'records.guardian_link.created'
  ),
  1,
  'link creation writes exactly one atomic audit event'
);

select throws_ok(
  format(
    $fmt$
      select id from public.link_prospect_guardian(
        '91000000-0000-0000-0000-000000000001', 'prospect-records-school',
        '%s'::uuid, '%s'::uuid, 'Mother', true
      )
    $fmt$,
    :'prospect_2', :'guardian_1'
  ),
  'P0001',
  'GUARDIAN_RECORD_LINK_ALREADY_EXISTS',
  'linking the same prospect and guardian twice is rejected as a duplicate'
);

select public.unlink_prospect_guardian(
  '91000000-0000-0000-0000-000000000001',
  'prospect-records-school',
  :'link_1'::uuid
);

select is(
  (
    select count(*)::integer from public.audit_events
    where entity_type = 'prospect_guardian_link'
      and entity_id = :'link_1'::uuid
      and action = 'records.guardian_link.removed'
  ),
  1,
  'link removal writes exactly one atomic audit event'
);

select is(
  (select count(*)::integer from public.prospect_guardians where id = :'link_1'::uuid),
  0,
  'unlinking removes the prospect_guardians row entirely'
);

-- ---------------------------------------------------------------------------
-- Module gating: records.prospect.manage genuinely requires the records
-- module active, unlike s6-4's membership.manage - proves this RPC was not
-- accidentally left un-gated by copying that story's non-gating pattern.
-- ---------------------------------------------------------------------------
-- tenant_modules has no INSERT/UPDATE/DELETE RLS policy for authenticated
-- (only a select policy) - reset to the connecting superuser role to
-- actually perform this fixture update, then switch back.
reset role;

update public.tenant_modules tm
set status = 'inactive'
from public.modules m
where tm.module_id = m.id
  and tm.tenant_id = '91000000-0000-0000-0000-000000000001'
  and m.slug = 'records';

set local role authenticated;
set local "request.jwt.claim.sub" = '90000000-0000-0000-0000-000000000002';

select throws_ok(
  $$
    select id from public.create_prospect_record(
      '91000000-0000-0000-0000-000000000001',
      'prospect-records-school',
      '{"first_name":"Disabled","last_name":"Module"}'::jsonb
    )
  $$,
  'P0001',
  'PROSPECT_RECORD_MODULE_DISABLED',
  'create_prospect_record requires the records module to be active, unlike membership.manage in s6-4'
);

reset role;

update public.tenant_modules tm
set status = 'active'
from public.modules m
where tm.module_id = m.id
  and tm.tenant_id = '91000000-0000-0000-0000-000000000001'
  and m.slug = 'records';

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Guardian-side scope re-verification on link_prospect_guardian: prospects
-- have no scope of their own, but the guardian side still must be
-- re-verified (has_guardian_scope), same reasoning as link_student_guardian
-- in 000019 - the RPC is security definer and reads the guardian directly by
-- id, bypassing RLS.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = '90000000-0000-0000-0000-000000000001';

select id as jss2_student from public.create_student_record(
  '91000000-0000-0000-0000-000000000001',
  'prospect-records-school',
  '{"first_name":"Out","last_name":"ScopeJSS2","academic_level_id":"92000000-0000-0000-0000-000000000002"}'::jsonb
) \gset

select id as jss2_guardian from public.create_guardian_record(
  '91000000-0000-0000-0000-000000000001',
  'prospect-records-school',
  '{"first_name":"OutOfScope","last_name":"Guardian"}'::jsonb
) \gset

select public.link_student_guardian(
  '91000000-0000-0000-0000-000000000001',
  'prospect-records-school',
  :'jss2_student'::uuid,
  :'jss2_guardian'::uuid,
  'Father',
  false
);

set local "request.jwt.claim.sub" = '90000000-0000-0000-0000-000000000005';

select throws_ok(
  format(
    $fmt$
      select id from public.link_prospect_guardian(
        '91000000-0000-0000-0000-000000000001', 'prospect-records-school',
        '%s'::uuid,
        '%s'::uuid,
        'Uncle', false
      )
    $fmt$,
    :'prospect_2', :'jss2_guardian'
  ),
  'P0001',
  'GUARDIAN_RECORD_SCOPE_DENIED',
  'a scoped ICT administrator cannot link a prospect to a guardian outside their assigned academic scope (guardian-side re-check)'
);

reset role;

select * from finish();

rollback;
