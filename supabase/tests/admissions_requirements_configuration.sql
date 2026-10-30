begin;

select plan(36);

-- ---------------------------------------------------------------------------
-- Catalog: module flipped real, permissions seeded, role-template mappings.
-- ---------------------------------------------------------------------------
select ok(
  exists (select 1 from public.modules where slug = 'admissions' and is_future_domain = false),
  'the admissions module is no longer a placeholder'
);
select ok(
  exists (select 1 from public.permissions where code = 'admissions.requirements.read'),
  'admissions.requirements.read permission is seeded'
);
select ok(
  exists (select 1 from public.permissions where code = 'admissions.requirements.manage'),
  'admissions.requirements.manage permission is seeded'
);
select ok(
  exists (
    select 1
    from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'school_administrator'
      and p.code = 'admissions.requirements.manage'
      and rtp.granted = true
  ),
  'school_administrator is granted admissions.requirements.manage'
);
select ok(
  exists (
    select 1
    from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'admissions_officer'
      and p.code = 'admissions.requirements.manage'
      and rtp.granted = true
  ),
  'admissions_officer is granted admissions.requirements.manage'
);
select ok(
  not exists (
    select 1
    from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'teacher'
      and p.code = 'admissions.requirements.manage'
  ),
  'the teacher role template is not granted admissions.requirements.manage'
);

-- ---------------------------------------------------------------------------
-- Grants: all three RPCs are authenticated-only, never public/anon; no
-- direct insert/update/delete on the table itself.
-- ---------------------------------------------------------------------------
select ok(
  has_function_privilege('authenticated', 'public.create_admissions_requirement_row(text,uuid,text,jsonb)', 'EXECUTE'),
  'authenticated can create admissions requirement rows'
);
select ok(
  has_function_privilege('authenticated', 'public.update_admissions_requirement_row(uuid,text,uuid,jsonb)', 'EXECUTE'),
  'authenticated can update admissions requirement rows'
);
select ok(
  has_function_privilege('authenticated', 'public.archive_admissions_requirement_row(uuid,text,uuid)', 'EXECUTE'),
  'authenticated can archive admissions requirement rows'
);
select ok(
  not has_function_privilege('anon', 'public.create_admissions_requirement_row(text,uuid,text,jsonb)', 'EXECUTE'),
  'anon cannot create admissions requirement rows'
);
select ok(
  not has_table_privilege('authenticated', 'public.admissions_requirements', 'INSERT')
  and not has_table_privilege('authenticated', 'public.admissions_requirements', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.admissions_requirements', 'DELETE'),
  'authenticated has no direct insert/update/delete on admissions_requirements - writes must go through the RPC'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('a7000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admissions-req-admin@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('a7000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admissions-req-officer@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('a7000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admissions-req-teacher@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('a7000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admissions-req-other-tenant@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('a7100000-0000-0000-0000-000000000001', 'admissions-req-school', 'Admissions Requirements School', 'school', 'active'),
  ('a7100000-0000-0000-0000-000000000002', 'admissions-req-other-school', 'Admissions Requirements Other School', 'school', 'active'),
  ('a7100000-0000-0000-0000-000000000003', 'admissions-req-suspended-school', 'Admissions Requirements Suspended School', 'school', 'suspended');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id in (
    'a7100000-0000-0000-0000-000000000001',
    'a7100000-0000-0000-0000-000000000002'
  )
  and m.slug = 'admissions';

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('a7300000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 'admissions-req-admin@example.test', 'Admissions Req Admin', 'active'),
  ('a7300000-0000-0000-0000-000000000002', 'a7000000-0000-0000-0000-000000000002', 'admissions-req-officer@example.test', 'Admissions Req Officer', 'active'),
  ('a7300000-0000-0000-0000-000000000003', 'a7000000-0000-0000-0000-000000000003', 'admissions-req-teacher@example.test', 'Admissions Req Teacher', 'active'),
  ('a7300000-0000-0000-0000-000000000004', 'a7000000-0000-0000-0000-000000000004', 'admissions-req-other-tenant@example.test', 'Other Tenant Admin', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'a7100000-0000-0000-0000-000000000001', 'a7300000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'a7100000-0000-0000-0000-000000000001', 'a7300000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'admissions_officer';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'a7100000-0000-0000-0000-000000000001', 'a7300000-0000-0000-0000-000000000003', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'a7100000-0000-0000-0000-000000000002', 'a7300000-0000-0000-0000-000000000004', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Unauthenticated caller.
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ select * from public.create_admissions_requirement_row('field', 'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', '{"field_key":"email"}'::jsonb) $$,
  'P0001',
  'ADMISSIONS_REQUIREMENTS_PROFILE_REQUIRED',
  'an unauthenticated caller is rejected'
);

set local "request.jwt.claim.sub" = 'a7000000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- Create each kind, atomic audit, invalid kind/field_key rejection.
-- ---------------------------------------------------------------------------
select id as req_email from public.create_admissions_requirement_row(
  'field', 'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', '{"field_key":"email","is_required":true}'::jsonb
) \gset

select is(
  (
    select count(*)::integer from public.audit_events
    where entity_type = 'admissions_requirement'
      and entity_id = :'req_email'::uuid
      and action = 'admissions_requirements.created'
  ),
  1,
  'field requirement creation writes exactly one atomic audit event'
);

select is(
  (select label from public.admissions_requirements where id = :'req_email'::uuid),
  'Email address',
  'a field-kind requirement gets its label from the server-side lookup, not the payload'
);

select id as req_document from public.create_admissions_requirement_row(
  'document', 'a7100000-0000-0000-0000-000000000001', 'admissions-req-school',
  '{"label":"O''Level results","helper_text":"Upload your WAEC/NECO result slip","is_required":true}'::jsonb
) \gset

select isnt(:'req_document'::uuid, null, 'a document requirement can be created with an admin-authored label');

select id as req_question from public.create_admissions_requirement_row(
  'question', 'a7100000-0000-0000-0000-000000000001', 'admissions-req-school',
  '{"label":"Why do you want to attend this school?","is_required":false}'::jsonb
) \gset

select isnt(:'req_question'::uuid, null, 'an optional question requirement can be created');

select throws_ok(
  $$
    select id from public.create_admissions_requirement_row(
      'invalid_kind', 'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', '{}'::jsonb
    )
  $$,
  'P0001',
  'ADMISSIONS_REQUIREMENTS_INVALID_KIND',
  'an unrecognized kind is rejected'
);

select throws_ok(
  $$
    select id from public.create_admissions_requirement_row(
      'field', 'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', '{"field_key":"not_a_real_field"}'::jsonb
    )
  $$,
  'P0001',
  'ADMISSIONS_REQUIREMENTS_INVALID_FIELD_KEY',
  'an unrecognized field_key is rejected'
);

select throws_ok(
  $$
    select id from public.create_admissions_requirement_row(
      'document', 'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', '{"label":""}'::jsonb
    )
  $$,
  'P0001',
  'ADMISSIONS_REQUIREMENTS_LABEL_REQUIRED',
  'a blank label on a document requirement is rejected'
);

-- ---------------------------------------------------------------------------
-- Duplicate field-kind protection (partial unique index).
-- ---------------------------------------------------------------------------
select throws_ok(
  $$
    select id from public.create_admissions_requirement_row(
      'field', 'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', '{"field_key":"email"}'::jsonb
    )
  $$,
  'P0001',
  'ADMISSIONS_REQUIREMENTS_DUPLICATE_FIELD_REQUIREMENT',
  'a second "require email" row for the same tenant is rejected'
);

-- ---------------------------------------------------------------------------
-- Update: no-op short circuit (no extra audit row), real change, not found.
-- ---------------------------------------------------------------------------
select is(
  (
    select id from public.update_admissions_requirement_row(
      'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', :'req_document'::uuid,
      '{"label":"O''Level results","helper_text":"Upload your WAEC/NECO result slip","is_required":true}'::jsonb
    )
  ),
  :'req_document'::uuid,
  'a no-op update (identical values) still returns the row'
);

select is(
  (
    select count(*)::integer from public.audit_events
    where entity_type = 'admissions_requirement'
      and entity_id = :'req_document'::uuid
      and action = 'admissions_requirements.updated'
  ),
  0,
  'a no-op update writes no audit event'
);

select isnt(
  (
    select id from public.update_admissions_requirement_row(
      'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', :'req_document'::uuid,
      '{"is_required":false}'::jsonb
    )
  ),
  null,
  'a real update (is_required changes) succeeds'
);

select is(
  (
    select count(*)::integer from public.audit_events
    where entity_type = 'admissions_requirement'
      and entity_id = :'req_document'::uuid
      and action = 'admissions_requirements.updated'
  ),
  1,
  'a real update writes exactly one atomic audit event'
);

select throws_ok(
  $$
    select id from public.update_admissions_requirement_row(
      'a7100000-0000-0000-0000-000000000001', 'admissions-req-school',
      'a7900000-0000-0000-0000-000000000099'::uuid, '{"is_required":false}'::jsonb
    )
  $$,
  'P0001',
  'ADMISSIONS_REQUIREMENTS_NOT_FOUND',
  'updating a non-existent requirement is rejected'
);

-- ---------------------------------------------------------------------------
-- Archive round-trip.
-- ---------------------------------------------------------------------------
select isnt(
  (
    select id from public.archive_admissions_requirement_row(
      'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', :'req_question'::uuid
    )
  ),
  null,
  'archiving a requirement succeeds'
);

select throws_ok(
  format(
    $fmt$ select id from public.archive_admissions_requirement_row('a7100000-0000-0000-0000-000000000001', 'admissions-req-school', '%s'::uuid) $fmt$,
    :'req_question'
  ),
  'P0001',
  'ADMISSIONS_REQUIREMENTS_ALREADY_ARCHIVED',
  'archiving an already-archived requirement is rejected'
);

-- ---------------------------------------------------------------------------
-- 000036 regression coverage: archived rows are not silently editable, an
-- archived field-kind requirement's field key can be reused, and clearing
-- helper_text via update actually clears it instead of preserving the old
-- value.
-- ---------------------------------------------------------------------------
select throws_ok(
  format(
    $fmt$
      select id from public.update_admissions_requirement_row(
        'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', '%s'::uuid, '{"is_required":true}'::jsonb
      )
    $fmt$,
    :'req_question'
  ),
  'P0001',
  'ADMISSIONS_REQUIREMENTS_ALREADY_ARCHIVED',
  'updating an already-archived requirement is rejected (000036 fix)'
);

select isnt(
  (
    select id from public.archive_admissions_requirement_row(
      'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', :'req_email'::uuid
    )
  ),
  null,
  'archiving the "require email" field requirement succeeds'
);

select isnt(
  (
    select id from public.create_admissions_requirement_row(
      'field', 'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', '{"field_key":"email"}'::jsonb
    )
  ),
  null,
  're-adding "require email" after archiving the old row succeeds (000036 fix - was previously a permanent lockout)'
);

select public.update_admissions_requirement_row(
  'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', :'req_document'::uuid,
  '{"helper_text":null}'::jsonb
);

select is(
  (select helper_text from public.admissions_requirements where id = :'req_document'::uuid),
  null,
  'explicitly clearing helper_text via update actually clears it (000036 fix - was previously preserved silently)'
);

-- ---------------------------------------------------------------------------
-- Suspended tenant.
-- ---------------------------------------------------------------------------
select throws_ok(
  $$
    select id from public.create_admissions_requirement_row(
      'document', 'a7100000-0000-0000-0000-000000000003', 'admissions-req-suspended-school', '{"label":"Blocked"}'::jsonb
    )
  $$,
  'P0001',
  'ADMISSIONS_REQUIREMENTS_TENANT_SUSPENDED',
  'a suspended tenant blocks requirement creation'
);

-- ---------------------------------------------------------------------------
-- Permission boundary: a plain teacher has no admissions.requirements.manage.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = 'a7000000-0000-0000-0000-000000000003';

select throws_ok(
  $$
    select id from public.create_admissions_requirement_row(
      'document', 'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', '{"label":"No manage"}'::jsonb
    )
  $$,
  'P0001',
  'ADMISSIONS_REQUIREMENTS_FORBIDDEN',
  'a teacher without admissions.requirements.manage cannot create a requirement'
);

-- ---------------------------------------------------------------------------
-- Cross-tenant isolation.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = 'a7000000-0000-0000-0000-000000000004';

select throws_ok(
  $$
    select id from public.create_admissions_requirement_row(
      'document', 'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', '{"label":"Cross tenant"}'::jsonb
    )
  $$,
  'P0001',
  'ADMISSIONS_REQUIREMENTS_FORBIDDEN',
  'an administrator from another tenant cannot create this tenant''s requirements'
);

select is(
  (select count(*)::integer from public.admissions_requirements where tenant_id = 'a7100000-0000-0000-0000-000000000001'),
  0,
  'an administrator from another tenant cannot read this tenant''s requirements (RLS tenant isolation)'
);

-- ---------------------------------------------------------------------------
-- Module gating: admissions.requirements.manage genuinely requires the
-- admissions module active.
-- ---------------------------------------------------------------------------
reset role;

update public.tenant_modules tm
set status = 'inactive'
from public.modules m
where tm.module_id = m.id
  and tm.tenant_id = 'a7100000-0000-0000-0000-000000000001'
  and m.slug = 'admissions';

set local role authenticated;
set local "request.jwt.claim.sub" = 'a7000000-0000-0000-0000-000000000001';

select throws_ok(
  $$
    select id from public.create_admissions_requirement_row(
      'document', 'a7100000-0000-0000-0000-000000000001', 'admissions-req-school', '{"label":"Disabled module"}'::jsonb
    )
  $$,
  'P0001',
  'ADMISSIONS_REQUIREMENTS_MODULE_DISABLED',
  'create_admissions_requirement_row requires the admissions module to be active'
);

reset role;

select * from finish();

rollback;
