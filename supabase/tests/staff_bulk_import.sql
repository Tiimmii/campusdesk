begin;

select plan(37);

select has_table('public', 'staff_bulk_imports', 'staff_bulk_imports table exists');

select has_function(
  'public',
  'create_staff_bulk_import_job',
  array['uuid', 'text', 'text', 'text', 'integer'],
  'create_staff_bulk_import_job function exists'
);
select has_function(
  'public',
  'complete_staff_bulk_import_job',
  array['uuid', 'text', 'integer', 'integer', 'integer', 'jsonb', 'boolean'],
  'complete_staff_bulk_import_job function exists'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.create_staff_bulk_import_job(uuid,text,text,text,integer)',
    'EXECUTE'
  ),
  'authenticated can create a bulk import job'
);
select ok(
  not has_function_privilege(
    'anon',
    'public.create_staff_bulk_import_job(uuid,text,text,text,integer)',
    'EXECUTE'
  ),
  'anon cannot create a bulk import job'
);
select ok(
  has_function_privilege(
    'service_role',
    'public.complete_staff_bulk_import_job(uuid,text,integer,integer,integer,jsonb,boolean)',
    'EXECUTE'
  ),
  'service_role can complete a bulk import job'
);
select ok(
  not has_function_privilege(
    'authenticated',
    'public.complete_staff_bulk_import_job(uuid,text,integer,integer,integer,jsonb,boolean)',
    'EXECUTE'
  ),
  'authenticated cannot complete a bulk import job'
);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  (
    '91000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated',
    'bulk-import-actor@example.test', '', now(), now(), now(),
    '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb
  ),
  (
    '91000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated',
    'bulk-import-denied@example.test', '', now(), now(), now(),
    '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb
  );

insert into public.tenants (id, slug, display_name, tenant_type, status)
values ('93000000-0000-0000-0000-000000000001', 'bulk-import-test', 'Bulk Import Test', 'school', 'active');

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('92000000-0000-0000-0000-000000000001', '91000000-0000-0000-0000-000000000001', 'bulk-import-actor@example.test', 'Import Actor', 'active'),
  -- Genuinely denied fixture: teacher never holds membership.manage
  -- (do not use ict_administrator here - it already holds membership.manage,
  -- granted/unlocked, per s6-4's/s7-1's own corrected precedent).
  ('92000000-0000-0000-0000-000000000002', '91000000-0000-0000-0000-000000000002', 'bulk-import-denied@example.test', 'Denied Actor', 'active');

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select '95000000-0000-0000-0000-000000000001', '93000000-0000-0000-0000-000000000001', '92000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select '95000000-0000-0000-0000-000000000002', '93000000-0000-0000-0000-000000000001', '92000000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

set local role authenticated;

set local "request.jwt.claim.sub" = '91000000-0000-0000-0000-000000000002';

select throws_ok(
  format(
    'select * from public.create_staff_bulk_import_job(%L, %L, %L, %L, %L)',
    '93000000-0000-0000-0000-000000000001',
    'bulk-import-test',
    'tenants/93000000-0000-0000-0000-000000000001/staff-imports/test.xlsx',
    'test.xlsx',
    5
  ),
  'P0001',
  'STAFF_BULK_IMPORT_FORBIDDEN',
  'an actor without membership.manage cannot create a bulk import job'
);

set local "request.jwt.claim.sub" = '91000000-0000-0000-0000-000000000001';

create temporary table created_job as
select *
from public.create_staff_bulk_import_job(
  '93000000-0000-0000-0000-000000000001',
  'bulk-import-test',
  'tenants/93000000-0000-0000-0000-000000000001/staff-imports/test.xlsx',
  'test.xlsx',
  5
);

select is(
  (select count(*)::integer from created_job),
  1,
  'a valid bulk import job is created once'
);

select is(
  (select status from public.staff_bulk_imports where id = (select id from created_job)),
  'queued',
  'a newly-created job starts in queued status'
);

select is(
  (select total_rows from public.staff_bulk_imports where id = (select id from created_job)),
  5,
  'the job records the reported total row count'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where action = 'membership.bulk_import.started'
      and entity_type = 'membership'
      and entity_id = (select id from created_job)
      and tenant_id = '93000000-0000-0000-0000-000000000001'
  ),
  1,
  'job creation writes exactly one audit event'
);

reset role;

-- complete_staff_bulk_import_job runs as service_role (no auth.uid() context).
select lives_ok(
  format(
    'select * from public.complete_staff_bulk_import_job(%L, %L, %L, %L, %L, %L)',
    (select id from created_job),
    'completed',
    3,
    1,
    1,
    '[{"rowNumber":2,"email":"a@example.test","outcome":"invited"}]'::jsonb
  ),
  'a valid completion call succeeds'
);

select is(
  (select status from public.staff_bulk_imports where id = (select id from created_job)),
  'completed',
  'completion updates the job status'
);

select is(
  (
    select row(invited_count, skipped_count, failed_count)::text
    from public.staff_bulk_imports
    where id = (select id from created_job)
  ),
  row(3, 1, 1)::text,
  'completion records the aggregated per-outcome counts'
);

select ok(
  (select completed_at from public.staff_bulk_imports where id = (select id from created_job)) is not null,
  'completion sets completed_at'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where action = 'membership.bulk_import.completed'
      and entity_id = (select id from created_job)
      and outcome = 'success'
  ),
  1,
  'completion writes exactly one audit event'
);

select throws_ok(
  format(
    'select * from public.complete_staff_bulk_import_job(%L, %L, %L, %L, %L, %L)',
    '00000000-0000-0000-0000-000000000099',
    'completed',
    0,
    0,
    0,
    '[]'::jsonb
  ),
  'P0001',
  'STAFF_BULK_IMPORT_NOT_FOUND',
  'completing a nonexistent job is rejected'
);

-- A job already in a terminal state must not be silently re-completed - a
-- duplicate/retried Inngest completion call must not overwrite correct
-- results or double-write an audit row.
select throws_ok(
  format(
    'select * from public.complete_staff_bulk_import_job(%L, %L, %L, %L, %L, %L)',
    (select id from created_job),
    'completed',
    99,
    99,
    99,
    '[]'::jsonb
  ),
  'P0001',
  'STAFF_BULK_IMPORT_ALREADY_COMPLETE',
  'a job already marked completed cannot be completed again'
);

select is(
  (
    select row(invited_count, skipped_count, failed_count)::text
    from public.staff_bulk_imports
    where id = (select id from created_job)
  ),
  row(3, 1, 1)::text,
  'the rejected duplicate completion did not overwrite the original counts'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where action = 'membership.bulk_import.completed'
      and entity_id = (select id from created_job)
  ),
  1,
  'the rejected duplicate completion did not write a second audit event'
);

-- RLS: a tenant member without membership.manage cannot read the job row.
set local role authenticated;
set local "request.jwt.claim.sub" = '91000000-0000-0000-0000-000000000002';

select is(
  (select count(*)::integer from public.staff_bulk_imports where id = (select id from created_job)),
  0,
  'an actor without membership.manage cannot see the tenant''s bulk import jobs'
);

reset role;

-- ---------------------------------------------------------------------------
-- Cancel: only reachable while queued/processing, gated by membership.manage.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claim.sub" = '91000000-0000-0000-0000-000000000001';

create temporary table cancel_job as
select *
from public.create_staff_bulk_import_job(
  '93000000-0000-0000-0000-000000000001',
  'bulk-import-test',
  'tenants/93000000-0000-0000-0000-000000000001/staff-imports/cancel-test.xlsx',
  'cancel-test.xlsx',
  3
);

set local "request.jwt.claim.sub" = '91000000-0000-0000-0000-000000000002';

select throws_ok(
  format(
    'select * from public.cancel_staff_bulk_import_job(%L, %L, %L)',
    '93000000-0000-0000-0000-000000000001',
    'bulk-import-test',
    (select id from cancel_job)
  ),
  'P0001',
  'STAFF_BULK_IMPORT_FORBIDDEN',
  'an actor without membership.manage cannot cancel a bulk import job'
);

set local "request.jwt.claim.sub" = '91000000-0000-0000-0000-000000000001';

select lives_ok(
  format(
    'select * from public.cancel_staff_bulk_import_job(%L, %L, %L)',
    '93000000-0000-0000-0000-000000000001',
    'bulk-import-test',
    (select id from cancel_job)
  ),
  'an authorized actor can cancel a queued bulk import job'
);

select is(
  (select status from public.staff_bulk_imports where id = (select id from cancel_job)),
  'cancelled',
  'cancellation updates the job status'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where action = 'membership.bulk_import.cancelled'
      and entity_id = (select id from cancel_job)
  ),
  1,
  'cancellation writes exactly one audit event'
);

select throws_ok(
  format(
    'select * from public.cancel_staff_bulk_import_job(%L, %L, %L)',
    '93000000-0000-0000-0000-000000000001',
    'bulk-import-test',
    (select id from cancel_job)
  ),
  'P0001',
  'STAFF_BULK_IMPORT_NOT_CANCELLABLE',
  'a cancelled job cannot be cancelled again'
);

reset role;

-- A cancelled job must not be resurrected by a late-finishing worker.
select throws_ok(
  format(
    'select * from public.complete_staff_bulk_import_job(%L, %L, %L, %L, %L, %L)',
    (select id from cancel_job),
    'completed',
    1,
    0,
    0,
    '[]'::jsonb
  ),
  'P0001',
  'STAFF_BULK_IMPORT_ALREADY_COMPLETE',
  'a cancelled job cannot be completed by a late-finishing worker'
);

-- ---------------------------------------------------------------------------
-- Retry: only failed rows are retried, merged into the same job in place -
-- an already-terminal job's counts/row_results reflect the WHOLE job after a
-- retry, not just the retried subset.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claim.sub" = '91000000-0000-0000-0000-000000000001';

create temporary table retry_job as
select *
from public.create_staff_bulk_import_job(
  '93000000-0000-0000-0000-000000000001',
  'bulk-import-test',
  'tenants/93000000-0000-0000-0000-000000000001/staff-imports/retry-test.xlsx',
  'retry-test.xlsx',
  3
);

reset role;

select lives_ok(
  format(
    'select * from public.complete_staff_bulk_import_job(%L, %L, %L, %L, %L, %L)',
    (select id from retry_job),
    'completed',
    2,
    0,
    1,
    '[{"rowNumber":2,"email":"a@example.test","outcome":"invited"},{"rowNumber":3,"email":"b@example.test","outcome":"invited"},{"rowNumber":4,"email":"c@example.test","outcome":"failed","reason":"boom"}]'::jsonb
  ),
  'the retry-fixture job completes with one failed row'
);

set local role authenticated;
set local "request.jwt.claim.sub" = '91000000-0000-0000-0000-000000000002';

select throws_ok(
  format(
    'select * from public.retry_staff_bulk_import_job(%L, %L, %L)',
    '93000000-0000-0000-0000-000000000001',
    'bulk-import-test',
    (select id from retry_job)
  ),
  'P0001',
  'STAFF_BULK_IMPORT_FORBIDDEN',
  'an actor without membership.manage cannot retry a bulk import job'
);

set local "request.jwt.claim.sub" = '91000000-0000-0000-0000-000000000001';

create temporary table retried as
select *
from public.retry_staff_bulk_import_job(
  '93000000-0000-0000-0000-000000000001',
  'bulk-import-test',
  (select id from retry_job)
);

select is(
  (select jsonb_array_length(retry_row_numbers) from retried),
  1,
  'retry identifies exactly the one failed row'
);

select is(
  (select status from public.staff_bulk_imports where id = (select id from retry_job)),
  'queued',
  'retry resets the job back to queued'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where action = 'membership.bulk_import.retried'
      and entity_id = (select id from retry_job)
  ),
  1,
  'retry writes exactly one audit event'
);

reset role;

select lives_ok(
  format(
    'select * from public.complete_staff_bulk_import_job(%L, %L, %L, %L, %L, %L, %L)',
    (select id from retry_job),
    'completed',
    1,
    0,
    0,
    '[{"rowNumber":4,"email":"c@example.test","outcome":"invited"}]'::jsonb,
    true
  ),
  'the retried row completes successfully and merges into the job'
);

select is(
  (
    select row(invited_count, skipped_count, failed_count)::text
    from public.staff_bulk_imports
    where id = (select id from retry_job)
  ),
  row(3, 0, 0)::text,
  'the merged retry recomputes counts from the full merged row_results, not just the retried subset'
);

select is(
  (select jsonb_array_length(row_results) from public.staff_bulk_imports where id = (select id from retry_job)),
  3,
  'the merged row_results contains all three original rows, not just the retried one'
);

set local role authenticated;
set local "request.jwt.claim.sub" = '91000000-0000-0000-0000-000000000001';

select throws_ok(
  format(
    'select * from public.retry_staff_bulk_import_job(%L, %L, %L)',
    '93000000-0000-0000-0000-000000000001',
    'bulk-import-test',
    (select id from retry_job)
  ),
  'P0001',
  'STAFF_BULK_IMPORT_NOTHING_TO_RETRY',
  'retrying a job with no failed rows is rejected'
);

reset role;

select * from finish();

rollback;
