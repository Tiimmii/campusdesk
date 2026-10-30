begin;

select plan(25);

select has_table('public', 'admission_periods', 'admission_periods table exists');
select has_column('public', 'admission_periods', 'tenant_id', 'admission_periods has tenant_id');
select has_column('public', 'admission_periods', 'slug', 'admission_periods has slug');
select has_column('public', 'admission_periods', 'status', 'admission_periods has lifecycle status');
select has_column('public', 'admission_periods', 'opens_at', 'admission_periods has opens_at');
select has_column('public', 'admission_periods', 'closes_at', 'admission_periods has closes_at');
select col_not_null('public', 'admission_periods', 'configuration', 'configuration is required json metadata');

select ok(
  exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'admission_periods'
      and policyname = 'admission_periods_select_permitted'
  ),
  'admission_periods_select_permitted RLS policy exists'
);

select ok(
  not has_table_privilege('authenticated', 'public.admission_periods', 'INSERT')
  and not has_table_privilege('authenticated', 'public.admission_periods', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.admission_periods', 'DELETE'),
  'authenticated has no direct insert/update/delete on admission_periods'
);

select has_function('public', 'create_admission_period', ARRAY['uuid','text','jsonb'], 'create_admission_period RPC exists');
select has_function('public', 'update_admission_period', ARRAY['uuid','text','uuid','timestamptz','jsonb'], 'update_admission_period RPC exists');
select has_function('public', 'archive_admission_period', ARRAY['uuid','text','uuid','timestamptz'], 'archive_admission_period RPC exists');
select has_function('public', 'admission_period_accepting_state', ARRAY['text','timestamp with time zone','timestamp with time zone','timestamp with time zone'], 'admission_period_accepting_state helper exists');

select ok(
  exists (select 1 from public.permissions where code = 'admissions.periods.read')
  and exists (select 1 from public.permissions where code = 'admissions.periods.manage'),
  'admission period read/manage permissions are seeded'
);

select ok(
  exists (
    select 1
    from public.role_templates rt
    join public.role_template_permissions rtp on rtp.role_template_id = rt.id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'school_administrator'
      and p.code = 'admissions.periods.manage'
      and rtp.granted
  )
  and exists (
    select 1
    from public.role_templates rt
    join public.role_template_permissions rtp on rtp.role_template_id = rt.id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'admissions_officer'
      and p.code = 'admissions.periods.manage'
      and rtp.granted
  ),
  'school administrator and admissions officer can manage admission periods'
);

select is(
  (select accepting from public.admission_period_accepting_state('open', now() - interval '1 day', now() + interval '1 day', now())),
  true,
  'accepting state is open inside its window'
);

select is(
  (select accepting from public.admission_period_accepting_state('closed', now() - interval '2 days', now() - interval '1 day', now())),
  false,
  'closed period is not accepting applications'
);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values (
  'd9000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated',
  'authenticated',
  'admission-period-admin@example.test',
  '',
  now(),
  now(),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{}'::jsonb
);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('d9100000-0000-0000-0000-000000000001', 'period-school', 'Period School', 'school', 'active'),
  ('d9100000-0000-0000-0000-000000000002', 'period-backfill-school', 'Period Backfill School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id in (
    'd9100000-0000-0000-0000-000000000001',
    'd9100000-0000-0000-0000-000000000002'
  )
  and m.slug = 'admissions';

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values (
  'd9200000-0000-0000-0000-000000000001',
  'd9000000-0000-0000-0000-000000000001',
  'admission-period-admin@example.test',
  'Admission Period Admin',
  'active'
);

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'd9100000-0000-0000-0000-000000000001', 'd9200000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt
where rt.slug = 'school_administrator';

set local role authenticated;

select throws_ok(
  $$ select * from public.create_admission_period('d9100000-0000-0000-0000-000000000001', 'period-school', '{"title":"Main Intake","slug":"main-intake","status":"open"}'::jsonb) $$,
  'P0001',
  'ADMISSION_PERIOD_PROFILE_REQUIRED',
  'unauthenticated caller cannot create an admission period'
);

set local "request.jwt.claim.sub" = 'd9000000-0000-0000-0000-000000000001';

select id as period_id from public.create_admission_period(
  'd9100000-0000-0000-0000-000000000001',
  'period-school',
  '{"title":"Main Intake","slug":"main-intake","status":"open","opens_at":"2026-01-01T00:00:00Z","closes_at":"2026-12-31T23:59:59Z","configuration":{"backfill":true,"source":"test"}}'::jsonb
) \gset

select is(
  (
    select count(*)::integer
    from public.audit_events
    where entity_type = 'admission_period'
      and entity_id = :'period_id'::uuid
      and action = 'admission_period.created'
  ),
  1,
  'school administrator can create an audited admission period'
);

select throws_ok(
  $$ select * from public.create_admission_period('d9100000-0000-0000-0000-000000000001', 'period-school', '{"title":"Duplicate","slug":"main-intake","status":"draft"}'::jsonb) $$,
  'P0001',
  'ADMISSION_PERIOD_DUPLICATE_SLUG',
  'duplicate slug is rejected per tenant'
);

select throws_ok(
  $$ select * from public.create_admission_period('d9100000-0000-0000-0000-000000000001', 'period-school', '{"title":"Bad Dates","slug":"bad-dates","status":"scheduled","opens_at":"2026-12-31T00:00:00Z","closes_at":"2026-01-01T00:00:00Z"}'::jsonb) $$,
  'P0001',
  'ADMISSION_PERIOD_INVALID_DATES',
  'invalid date window is rejected'
);

select updated_at as period_updated_at
from public.admission_periods
where id = :'period_id'::uuid \gset

select is(
  (
    select id from public.update_admission_period(
      'd9100000-0000-0000-0000-000000000001',
      'period-school',
      :'period_id'::uuid,
      :'period_updated_at'::timestamptz,
      '{"title":"Main Intake Updated","slug":"main-intake","status":"closed","opens_at":"2026-01-01T00:00:00Z","closes_at":"2026-12-31T23:59:59Z"}'::jsonb
    )
  ),
  :'period_id'::uuid,
  'period update returns the same period id'
);

select is(
  (select configuration->>'source' from public.admission_periods where id = :'period_id'::uuid),
  'test',
  'period update preserves existing configuration metadata when no replacement is supplied'
);

select updated_at as period_updated_at_after_update
from public.admission_periods
where id = :'period_id'::uuid \gset

select * from public.archive_admission_period(
  'd9100000-0000-0000-0000-000000000001',
  'period-school',
  :'period_id'::uuid,
  :'period_updated_at_after_update'::timestamptz
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where entity_type = 'admission_period'
      and entity_id = :'period_id'::uuid
      and action = 'admission_period.archived'
  ),
  1,
  'archiving writes an audit event'
);

reset role;

insert into public.admissions_requirements (tenant_id, kind, field_key, label, is_required, sequence, status)
values ('d9100000-0000-0000-0000-000000000002', 'field', 'email', 'Email', true, 0, 'active');

insert into public.prospects (tenant_id, first_name, last_name, source_metadata)
values ('d9100000-0000-0000-0000-000000000002', 'Backfill', 'Applicant', '{"route":"/api/public-admissions"}'::jsonb);

insert into public.admission_periods (tenant_id, title, slug, status, configuration)
select distinct tenant_id, 'Current Admissions', 'current-admissions', 'open',
  jsonb_build_object(
    'backfill', true,
    'source', 'sprint-9-admission-period-foundation',
    'notes', 'Created to bridge existing tenant-global Sprint 8 admissions data into the Admission Period model.'
  )
from (
  select ar.tenant_id
  from public.admissions_requirements ar
  union
  select p.tenant_id
  from public.prospects p
  where p.source_metadata->>'route' = '/api/public-admissions'
) existing_admissions_tenants
on conflict (tenant_id, slug) do nothing;

select ok(
  exists (
    select 1
    from public.admission_periods
    where tenant_id = 'd9100000-0000-0000-0000-000000000002'
      and title = 'Current Admissions'
      and slug = 'current-admissions'
      and configuration->>'backfill' = 'true'
  ),
  'backfill creates a current admissions period'
);

select * from finish();
rollback;
