begin;

select plan(17);

-- ---------------------------------------------------------------------------
-- Schema shape.
-- ---------------------------------------------------------------------------
select has_column('public', 'prospects', 'source_metadata', 'prospects has a source_metadata column');
select col_type_is('public', 'prospects', 'source_metadata', 'jsonb', 'source_metadata is jsonb');
select col_not_null('public', 'prospects', 'source_metadata', 'source_metadata is not null');

select has_table('public', 'admissions_application_answers', 'admissions_application_answers table exists');
select has_column('public', 'admissions_application_answers', 'kind', 'answers table has a kind column');
select has_column('public', 'admissions_application_answers', 'value', 'answers table has a value column');

-- No insert/update/delete RLS policy on the answers table - every write is
-- service-role-mediated (Open Question 4), never direct client access.
select ok(
  not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'admissions_application_answers'
      and cmd in ('INSERT', 'UPDATE', 'DELETE')
  ),
  'admissions_application_answers has no direct insert/update/delete policy'
);

select ok(
  not has_table_privilege('authenticated', 'public.admissions_application_answers', 'INSERT')
  and not has_table_privilege('authenticated', 'public.admissions_application_answers', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.admissions_application_answers', 'DELETE'),
  'authenticated has no direct insert/update/delete on admissions_application_answers'
);

-- Storage bucket exists, private, with the expected constraints.
select ok(
  exists (
    select 1 from storage.buckets
    where id = 'admissions-documents' and public = false
  ),
  'admissions-documents bucket exists and is private'
);

select ok(
  not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname like '%admissions%'
  ),
  'no Storage RLS policy exists for the admissions-documents bucket (service-role-only by design)'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('a8000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'public-portal-admin@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('a8000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'public-portal-teacher@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('a8000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'public-portal-other-admin@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('a8100000-0000-0000-0000-000000000001', 'public-portal-school', 'Public Portal School', 'school', 'active'),
  ('a8100000-0000-0000-0000-000000000002', 'public-portal-other-school', 'Public Portal Other School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id in (
    'a8100000-0000-0000-0000-000000000001',
    'a8100000-0000-0000-0000-000000000002'
  )
  and m.slug = 'admissions';

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('a8300000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000001', 'public-portal-admin@example.test', 'Public Portal Admin', 'active'),
  ('a8300000-0000-0000-0000-000000000002', 'a8000000-0000-0000-0000-000000000002', 'public-portal-teacher@example.test', 'Public Portal Teacher', 'active'),
  ('a8300000-0000-0000-0000-000000000003', 'a8000000-0000-0000-0000-000000000003', 'public-portal-other-admin@example.test', 'Other Tenant Admin', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'a8100000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'a8100000-0000-0000-0000-000000000001', 'a8300000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'a8100000-0000-0000-0000-000000000002', 'a8300000-0000-0000-0000-000000000003', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

-- Simulate a public submission's own writes: no RPC exists for this table
-- (writes are service-role-mediated from the Route Handler), so the test
-- inserts fixture rows directly as the connecting superuser, exactly as a
-- service-role client would.
insert into public.admissions_requirements (id, tenant_id, kind, label, is_required, status)
values ('a8500000-0000-0000-0000-000000000001', 'a8100000-0000-0000-0000-000000000001', 'question', 'Why do you want to attend?', true, 'active');

insert into public.prospects (id, tenant_id, first_name, last_name, source_metadata)
values ('a8600000-0000-0000-0000-000000000001', 'a8100000-0000-0000-0000-000000000001', 'Ada', 'Lovelace', '{"route":"/api/public-admissions","rate_guard":"allowed"}'::jsonb);

insert into public.admissions_application_answers (id, tenant_id, prospect_id, requirement_id, kind, value)
values ('a8700000-0000-0000-0000-000000000001', 'a8100000-0000-0000-0000-000000000001', 'a8600000-0000-0000-0000-000000000001', 'a8500000-0000-0000-0000-000000000001', 'question', 'Because of the strong academics.');

-- ---------------------------------------------------------------------------
-- RLS: school_administrator on the owning tenant can read.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claim.sub" = 'a8000000-0000-0000-0000-000000000001';

select is(
  (select count(*)::integer from public.admissions_application_answers where tenant_id = 'a8100000-0000-0000-0000-000000000001'),
  1,
  'school_administrator with records.prospect.read can see the answer row'
);

select is(
  (select value from public.admissions_application_answers where id = 'a8700000-0000-0000-0000-000000000001'::uuid),
  'Because of the strong academics.',
  'the answer value round-trips correctly'
);

-- ---------------------------------------------------------------------------
-- Permission boundary: a plain teacher has no records.prospect.read.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = 'a8000000-0000-0000-0000-000000000002';

select is(
  (select count(*)::integer from public.admissions_application_answers where tenant_id = 'a8100000-0000-0000-0000-000000000001'),
  0,
  'a teacher without records.prospect.read sees zero answer rows'
);

-- ---------------------------------------------------------------------------
-- Cross-tenant isolation.
-- ---------------------------------------------------------------------------
set local "request.jwt.claim.sub" = 'a8000000-0000-0000-0000-000000000003';

select is(
  (select count(*)::integer from public.admissions_application_answers where tenant_id = 'a8100000-0000-0000-0000-000000000001'),
  0,
  'an administrator from another tenant cannot read this tenant''s answer rows'
);

-- ---------------------------------------------------------------------------
-- Module gating: disabling admissions hides the answers even for a
-- permitted actor.
-- ---------------------------------------------------------------------------
reset role;

update public.tenant_modules tm
set status = 'inactive'
from public.modules m
where tm.module_id = m.id
  and tm.tenant_id = 'a8100000-0000-0000-0000-000000000001'
  and m.slug = 'admissions';

set local role authenticated;
set local "request.jwt.claim.sub" = 'a8000000-0000-0000-0000-000000000001';

select is(
  (select count(*)::integer from public.admissions_application_answers where tenant_id = 'a8100000-0000-0000-0000-000000000001'),
  0,
  'disabling the admissions module hides answer rows even for a permitted actor'
);

reset role;

-- ---------------------------------------------------------------------------
-- Unique constraint: one answer row per (prospect, requirement).
-- ---------------------------------------------------------------------------
select throws_ok(
  $$insert into public.admissions_application_answers (tenant_id, prospect_id, requirement_id, kind, value)
    values ('a8100000-0000-0000-0000-000000000001', 'a8600000-0000-0000-0000-000000000001', 'a8500000-0000-0000-0000-000000000001', 'question', 'A duplicate answer.')$$,
  '23505',
  'duplicate key value violates unique constraint "admissions_application_answers_unique_per_requirement"',
  'a second answer row for the same (prospect_id, requirement_id) violates the unique constraint'
);

-- ---------------------------------------------------------------------------
-- on delete cascade: deleting the prospect removes its answer rows too.
-- ---------------------------------------------------------------------------
delete from public.prospects where id = 'a8600000-0000-0000-0000-000000000001';

select is(
  (select count(*)::integer from public.admissions_application_answers where prospect_id = 'a8600000-0000-0000-0000-000000000001'),
  0,
  'deleting a prospect cascades to remove its admissions_application_answers rows'
);

select * from finish();

rollback;
