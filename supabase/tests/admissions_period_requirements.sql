begin;

select plan(15);

select ok(
  exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'admissions_requirements'
      and column_name = 'admission_period_id'
  ),
  'admission_period_id column exists'
);

select ok(
  exists (
    select 1
    from pg_indexes
    where schemaname = 'public'
      and indexname = 'uidx_admissions_requirements_tenant_period_field_key'
  ),
  'field requirements are unique per period'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.create_admissions_requirement_row(text,uuid,text,uuid,jsonb)',
    'EXECUTE'
  ),
  'authenticated can execute period-aware create requirement RPC'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values (
  'b9000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated',
  'authenticated',
  'period-req-admin@example.test',
  '',
  now(),
  now(),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{}'::jsonb
);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values (
  'b9100000-0000-0000-0000-000000000001',
  'period-req-school',
  'Period Requirements School',
  'school',
  'active'
);

insert into public.tenant_modules (tenant_id, module_id, status)
select 'b9100000-0000-0000-0000-000000000001', m.id, 'active'
from public.modules m
where m.slug = 'admissions';

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values (
  'b9300000-0000-0000-0000-000000000001',
  'b9000000-0000-0000-0000-000000000001',
  'period-req-admin@example.test',
  'Period Req Admin',
  'active'
);

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select
  'b9100000-0000-0000-0000-000000000001',
  'b9300000-0000-0000-0000-000000000001',
  rt.id,
  'active'
from public.role_templates rt
where rt.slug = 'school_administrator';

insert into public.admission_periods (id, tenant_id, title, slug, status, archived_at)
values
  ('b9400000-0000-0000-0000-000000000001', 'b9100000-0000-0000-0000-000000000001', 'Period A', 'period-a', 'open', null),
  ('b9400000-0000-0000-0000-000000000002', 'b9100000-0000-0000-0000-000000000001', 'Period B', 'period-b', 'open', null),
  ('b9400000-0000-0000-0000-000000000003', 'b9100000-0000-0000-0000-000000000001', 'Period C', 'period-c', 'open', null),
  ('b9400000-0000-0000-0000-000000000004', 'b9100000-0000-0000-0000-000000000001', 'Archived Period', 'archived-period', 'archived', now());

set local role authenticated;
set local "request.jwt.claim.sub" = 'b9000000-0000-0000-0000-000000000001';

select lives_ok(
  $$ select * from public.create_admissions_requirement_row(
    'field',
    'b9100000-0000-0000-0000-000000000001',
    'period-req-school',
    'b9400000-0000-0000-0000-000000000001',
    '{"field_key":"email","is_required":true}'::jsonb
  ) $$,
  'can create email requirement in Period A'
);

select lives_ok(
  $$ select * from public.create_admissions_requirement_row(
    'field',
    'b9100000-0000-0000-0000-000000000001',
    'period-req-school',
    'b9400000-0000-0000-0000-000000000002',
    '{"field_key":"email","is_required":true}'::jsonb
  ) $$,
  'same field can be required independently in Period B'
);

select throws_ok(
  $$ select * from public.create_admissions_requirement_row(
    'field',
    'b9100000-0000-0000-0000-000000000001',
    'period-req-school',
    'b9400000-0000-0000-0000-000000000001',
    '{"field_key":"email","is_required":true}'::jsonb
  ) $$,
  'P0001',
  'ADMISSIONS_REQUIREMENTS_DUPLICATE_FIELD_REQUIREMENT',
  'duplicate field is still rejected inside the same period'
);

select * from public.create_admissions_requirement_row(
  'document',
  'b9100000-0000-0000-0000-000000000001',
  'period-req-school',
  'b9400000-0000-0000-0000-000000000001',
  '{"label":"Birth certificate","is_required":true}'::jsonb
) \gset req_

select is(
  (select count(*)::integer from public.admissions_requirements where admission_period_id = 'b9400000-0000-0000-0000-000000000001'),
  2,
  'Period A has two active requirements before copy'
);

select is(
  (select copied_count from public.copy_admissions_requirements_to_period(
    'b9100000-0000-0000-0000-000000000001',
    'period-req-school',
    'b9400000-0000-0000-0000-000000000001',
    'b9400000-0000-0000-0000-000000000003'
  )),
  2,
  'copy creates independent rows'
);

select isnt(
  (select id from public.admissions_requirements where admission_period_id = 'b9400000-0000-0000-0000-000000000003' and label = 'Birth certificate'),
  :'req_id'::uuid,
  'copied requirement receives a new row id'
);

select lives_ok(
  format(
    $$ select * from public.update_admissions_requirement_row(
      'b9100000-0000-0000-0000-000000000001',
      'period-req-school',
      'b9400000-0000-0000-0000-000000000001',
      %L::uuid,
      '{"label":"Updated certificate","is_required":false}'::jsonb
    ) $$,
    :'req_id'
  ),
  'can update a requirement inside its selected period'
);

select is(
  (select label from public.admissions_requirements where admission_period_id = 'b9400000-0000-0000-0000-000000000003' and kind = 'document'),
  'Birth certificate',
  'editing one period does not mutate another period'
);

select throws_ok(
  $$ select * from public.create_admissions_requirement_row(
    'question',
    'b9100000-0000-0000-0000-000000000001',
    'period-req-school',
    'b9400000-0000-0000-0000-000000000004',
    '{"label":"Why us?","is_required":true}'::jsonb
  ) $$,
  'P0001',
  'ADMISSIONS_REQUIREMENTS_PERIOD_ARCHIVED',
  'archived period blocks requirement mutations'
);

select ok(
  exists (
    select 1
    from public.audit_events
    where tenant_id = 'b9100000-0000-0000-0000-000000000001'
      and action in (
        'admissions_requirements.created',
        'admissions_requirements.updated',
        'admissions_requirements.copied'
      )
      and (
        new_values ? 'admissionPeriodId'
        or new_values ? 'admission_period_id'
        or data ? 'admissionPeriodId'
      )
  ),
  'requirement audit includes admission period lineage'
);

select ok(
  exists (
    select 1
    from public.admissions_requirements
    where tenant_id = 'b9100000-0000-0000-0000-000000000001'
      and admission_period_id = 'b9400000-0000-0000-0000-000000000002'
      and field_key = 'email'
  ),
  'Period B keeps its own requirement after Period A is edited'
);

select ok(
  exists (
    select 1
    from public.audit_events
    where action = 'admissions_requirements.copied'
      and entity_id = 'b9400000-0000-0000-0000-000000000003'
  ),
  'copy action is audited against the target admission period'
);

rollback;
