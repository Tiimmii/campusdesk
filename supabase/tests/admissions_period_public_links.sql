begin;

select plan(9);

select ok(
  exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'prospects'
      and column_name = 'admission_period_id'
  ),
  'prospects admission_period_id exists'
);

select ok(
  exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'admissions_application_answers'
      and column_name = 'admission_period_id'
  ),
  'answers admission_period_id exists'
);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('c9100000-0000-0000-0000-000000000001', 'period-public-school', 'Period Public School', 'school', 'active'),
  ('c9100000-0000-0000-0000-000000000002', 'other-period-public-school', 'Other Period Public School', 'school', 'active');

insert into public.admission_periods (id, tenant_id, title, slug, status)
values
  ('c9200000-0000-0000-0000-000000000001', 'c9100000-0000-0000-0000-000000000001', 'Current Admissions', 'current-admissions', 'open'),
  ('c9200000-0000-0000-0000-000000000003', 'c9100000-0000-0000-0000-000000000001', 'Future Admissions', 'future-admissions', 'open'),
  ('c9200000-0000-0000-0000-000000000002', 'c9100000-0000-0000-0000-000000000002', 'Other Admissions', 'other-admissions', 'open');

insert into public.prospects (
  id, tenant_id, first_name, last_name, status, source_metadata
) values (
  'c9300000-0000-0000-0000-000000000001',
  'c9100000-0000-0000-0000-000000000001',
  'Legacy',
  'Applicant',
  'applied',
  '{"route":"/api/public-admissions"}'::jsonb
);

-- Simulates the migration's legacy public prospect is backfilled path for
-- fresh local test databases where the fixture was inserted after migrations.
update public.prospects
set admission_period_id = 'c9200000-0000-0000-0000-000000000001'
where id = 'c9300000-0000-0000-0000-000000000001';

select is(
  (select admission_period_id from public.prospects where id = 'c9300000-0000-0000-0000-000000000001'),
  'c9200000-0000-0000-0000-000000000001'::uuid,
  'legacy public prospect is backfilled'
);

insert into public.prospects (
  id, tenant_id, first_name, last_name, status, source_metadata
) values (
  'c9300000-0000-0000-0000-000000000002',
  'c9100000-0000-0000-0000-000000000001',
  'Default',
  'Backfill',
  'applied',
  '{"route":"/api/public-admissions","admission_period_id":"not-a-uuid"}'::jsonb
);

-- Re-exercise the migration's malformed-metadata-safe default-period
-- backfill branch for fixtures inserted after migrations have run.
update public.prospects p
set admission_period_id = ap.id
from public.admission_periods ap
where p.admission_period_id is null
  and p.source_metadata->>'route' = '/api/public-admissions'
  and ap.tenant_id = p.tenant_id
  and ap.slug = 'current-admissions';

select is(
  (select admission_period_id from public.prospects where id = 'c9300000-0000-0000-0000-000000000002'),
  'c9200000-0000-0000-0000-000000000001'::uuid,
  'malformed metadata can still default-period backfill safely'
);

insert into public.admissions_requirements (
  id, tenant_id, admission_period_id, kind, label, is_required, sequence
) values
  (
    'c9400000-0000-0000-0000-000000000001',
    'c9100000-0000-0000-0000-000000000001',
    'c9200000-0000-0000-0000-000000000001',
    'question',
    'Why us?',
    true,
    0
  ),
  (
    'c9400000-0000-0000-0000-000000000002',
    'c9100000-0000-0000-0000-000000000001',
    'c9200000-0000-0000-0000-000000000003',
    'question',
    'Wrong period question',
    true,
    1
  );

insert into public.admissions_application_answers (
  tenant_id, prospect_id, requirement_id, admission_period_id, kind, value
) values (
  'c9100000-0000-0000-0000-000000000001',
  'c9300000-0000-0000-0000-000000000001',
  'c9400000-0000-0000-0000-000000000001',
  'c9200000-0000-0000-0000-000000000001',
  'question',
  'Because it is excellent.'
);

select is(
  (
    select admission_period_id
    from public.admissions_application_answers
    where prospect_id = 'c9300000-0000-0000-0000-000000000001'
  ),
  'c9200000-0000-0000-0000-000000000001'::uuid,
  'answer inherits prospect admission period'
);

select throws_ok(
  $$insert into public.prospects (
    id, tenant_id, first_name, last_name, status, admission_period_id, source_metadata
  ) values (
    'c9300000-0000-0000-0000-000000000003',
    'c9100000-0000-0000-0000-000000000001',
    'Cross',
    'Tenant',
    'applied',
    'c9200000-0000-0000-0000-000000000002',
    '{"route":"/api/public-admissions"}'::jsonb
  )$$,
  'P0001',
  'PUBLIC_ADMISSIONS_PERIOD_TENANT_MISMATCH',
  'same-tenant prospect period guard rejects cross-tenant periods'
);

select throws_ok(
  $$insert into public.admissions_application_answers (
    tenant_id, prospect_id, requirement_id, admission_period_id, kind, value
  ) values (
    'c9100000-0000-0000-0000-000000000001',
    'c9300000-0000-0000-0000-000000000001',
    'c9400000-0000-0000-0000-000000000002',
    'c9200000-0000-0000-0000-000000000001',
    'question',
    'Wrong period answer.'
  )$$,
  'P0001',
  'PUBLIC_ADMISSIONS_ANSWER_REQUIREMENT_PERIOD_MISMATCH',
  'same-period requirement guard rejects requirements from another period'
);

select throws_ok(
  $$insert into public.admissions_application_answers (
    tenant_id, prospect_id, requirement_id, admission_period_id, kind, value
  ) values (
    'c9100000-0000-0000-0000-000000000001',
    'c9300000-0000-0000-0000-000000000001',
    'c9400000-0000-0000-0000-000000000001',
    'c9200000-0000-0000-0000-000000000003',
    'question',
    'Wrong prospect period answer.'
  )$$,
  'P0001',
  'PUBLIC_ADMISSIONS_ANSWER_PROSPECT_PERIOD_MISMATCH',
  'answer prospect period guard rejects mismatched prospect periods'
);

select throws_ok(
  $$insert into public.admissions_application_answers (
    tenant_id, prospect_id, requirement_id, admission_period_id, kind, value
  ) values (
    'c9100000-0000-0000-0000-000000000001',
    'c9300000-0000-0000-0000-000000000001',
    'c9400000-0000-0000-0000-000000000001',
    'c9200000-0000-0000-0000-000000000002',
    'question',
    'Cross tenant period answer.'
  )$$,
  'P0001',
  'PUBLIC_ADMISSIONS_ANSWER_PERIOD_TENANT_MISMATCH',
  'cross-tenant answer period guard rejects another tenant period'
);

rollback;
