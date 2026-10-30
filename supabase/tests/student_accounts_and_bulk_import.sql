begin;

select plan(40);

select has_table('public', 'student_accounts', 'student_accounts table exists');
select has_table('public', 'student_bulk_imports', 'student_bulk_imports table exists');

select has_function(
  'public',
  'claim_student_invitation_attempt',
  array['uuid', 'uuid', 'uuid', 'text', 'text'],
  'student invitation claim function exists'
);
select has_function(
  'public',
  'finalize_student_invitation_attempt',
  array['uuid', 'uuid', 'text', 'text', 'uuid', 'text'],
  'student invitation finalize function exists'
);
select has_function(
  'public',
  'create_student_record_for_import',
  array['uuid', 'text', 'uuid', 'jsonb'],
  'service-role student import create function exists'
);
select has_function(
  'public',
  'create_student_bulk_import_job',
  array['uuid', 'text', 'text', 'text', 'integer'],
  'student bulk import creation function exists'
);
select has_function(
  'public',
  'complete_student_bulk_import_job',
  array['uuid', 'text', 'integer', 'integer', 'integer', 'integer', 'integer', 'jsonb', 'boolean'],
  'student bulk import completion function exists'
);

select ok(
  has_function_privilege('service_role', 'public.claim_student_invitation_attempt(uuid,uuid,uuid,text,text)', 'EXECUTE'),
  'service_role can claim student invitation attempts'
);
select ok(
  not has_function_privilege('authenticated', 'public.claim_student_invitation_attempt(uuid,uuid,uuid,text,text)', 'EXECUTE'),
  'authenticated cannot claim student invitation attempts'
);
select ok(
  has_function_privilege('service_role', 'public.create_student_record_for_import(uuid,text,uuid,jsonb)', 'EXECUTE'),
  'service_role can create student records for import'
);
select ok(
  not has_function_privilege('authenticated', 'public.create_student_record_for_import(uuid,text,uuid,jsonb)', 'EXECUTE'),
  'authenticated cannot create student records for import'
);
select ok(
  has_function_privilege('authenticated', 'public.create_student_bulk_import_job(uuid,text,text,text,integer)', 'EXECUTE'),
  'authenticated can create student bulk import jobs'
);
select ok(
  has_function_privilege('service_role', 'public.complete_student_bulk_import_job(uuid,text,integer,integer,integer,integer,integer,jsonb,boolean)', 'EXECUTE'),
  'service_role can complete student bulk import jobs'
);
select ok(
  not has_function_privilege('authenticated', 'public.complete_student_bulk_import_job(uuid,text,integer,integer,integer,integer,integer,jsonb,boolean)', 'EXECUTE'),
  'authenticated cannot complete student bulk import jobs'
);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('a1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'student-account-admin@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('a1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'student-account-teacher@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status, student_account_requirement)
values
  ('a2000000-0000-0000-0000-000000000001', 'student-account-required', 'Student Account Required', 'school', 'active', 'required'),
  ('a2000000-0000-0000-0000-000000000002', 'student-account-disabled', 'Student Account Disabled', 'school', 'active', 'disabled'),
  ('a2000000-0000-0000-0000-000000000003', 'student-account-optional', 'Student Account Optional', 'school', 'active', 'optional');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id in (
    'a2000000-0000-0000-0000-000000000001',
    'a2000000-0000-0000-0000-000000000002',
    'a2000000-0000-0000-0000-000000000003'
  )
  and m.slug = 'records';

insert into public.academic_levels (id, tenant_id, name, sequence, status)
values
  ('a4000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'JSS 1', 1, 'active'),
  ('a4000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000002', 'JSS 1', 1, 'active'),
  ('a4000000-0000-0000-0000-000000000003', 'a2000000-0000-0000-0000-000000000003', 'JSS 1', 1, 'active');

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('a3000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'student-account-admin@example.test', 'Student Account Admin', 'active'),
  ('a3000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000002', 'student-account-teacher@example.test', 'Student Account Teacher', 'active');

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select 'a5000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select 'a5000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select 'a5000000-0000-0000-0000-000000000003', 'a2000000-0000-0000-0000-000000000003', 'a3000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select 'a5000000-0000-0000-0000-000000000004', 'a2000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

insert into public.students (id, tenant_id, admission_number, first_name, last_name, academic_level_id, status)
values
  ('a6000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'REQ001', 'Required', 'Student', 'a4000000-0000-0000-0000-000000000001', 'active'),
  ('a6000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000002', 'DIS001', 'Disabled', 'Student', 'a4000000-0000-0000-0000-000000000002', 'active');

select lives_ok(
  $$ select * from public.claim_student_invitation_attempt(
    'a2000000-0000-0000-0000-000000000001',
    'a3000000-0000-0000-0000-000000000001',
    'a6000000-0000-0000-0000-000000000001',
    'required-student@example.test',
    'Required Student'
  ) $$,
  'student invitation claim succeeds when student accounts are required'
);

select is(
  (select count(*)::integer from public.student_accounts where student_id = 'a6000000-0000-0000-0000-000000000001'),
  1,
  'claim links exactly one student_accounts row'
);

select throws_ok(
  $$ select * from public.claim_student_invitation_attempt(
    'a2000000-0000-0000-0000-000000000002',
    'a3000000-0000-0000-0000-000000000001',
    'a6000000-0000-0000-0000-000000000002',
    'disabled-student@example.test',
    'Disabled Student'
  ) $$,
  'P0001',
  'STUDENT_ACCOUNT_DISABLED',
  'student invitation claim is rejected when student accounts are disabled'
);

select throws_ok(
  $$ select * from public.claim_student_invitation_attempt(
    'a2000000-0000-0000-0000-000000000001',
    'a3000000-0000-0000-0000-000000000001',
    'a6000000-0000-0000-0000-000000000001',
    'required-student@example.test',
    'Required Student'
  ) $$,
  'P0001',
  'STUDENT_INVITATION_NOT_RETRYABLE',
  'an immediate retry against the same linked student account is non-retryable'
);

select is(
  (select count(*)::integer from public.student_accounts where student_id = 'a6000000-0000-0000-0000-000000000001'),
  1,
  'retrying does not create a second student account link'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000002';

select is(
  (select count(*)::integer from public.student_accounts where student_id = 'a6000000-0000-0000-0000-000000000001'),
  0,
  'teacher without records.student.manage cannot read student account links'
);

set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000001';

create temporary table student_import_job as
select *
from public.create_student_bulk_import_job(
  'a2000000-0000-0000-0000-000000000003',
  'student-account-optional',
  'tenants/a2000000-0000-0000-0000-000000000003/student-imports/test.xlsx',
  'test.xlsx',
  3
);

select is(
  (select student_account_requirement from student_import_job),
  'optional',
  'student bulk import creation returns the tenant student account requirement'
);

reset role;

select lives_ok(
  format(
    'select * from public.complete_student_bulk_import_job(%L, %L, %L, %L, %L, %L, %L, %L)',
    (select id from student_import_job),
    'completed',
    3,
    2,
    1,
    1,
    0,
    '[{"rowNumber":2,"outcome":"created_with_account"}]'::jsonb
  ),
  'student bulk import completion succeeds'
);

select is(
  (
    select row(created_count, accounts_created_count, skipped_count, failed_count)::text
    from public.student_bulk_imports
    where id = (select id from student_import_job)
  ),
  row(2, 1, 1, 0)::text,
  'student bulk import completion stores all aggregate counts'
);

select is(
  (
    select total_rows
    from public.student_bulk_imports
    where id = (select id from student_import_job)
  ),
  3,
  'student bulk import completion stores the parsed total row count'
);

select throws_ok(
  format(
    'select * from public.complete_student_bulk_import_job(%L, %L, %L, %L, %L, %L, %L, %L)',
    (select id from student_import_job),
    'completed',
    99,
    99,
    99,
    99,
    99,
    '[]'::jsonb
  ),
  'P0001',
  'STUDENT_BULK_IMPORT_ALREADY_COMPLETE',
  'student bulk import completion is idempotency guarded'
);

-- ---------------------------------------------------------------------------
-- Cancel: only reachable while queued/processing, gated by
-- records.student.manage.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000001';

create temporary table cancel_job as
select *
from public.create_student_bulk_import_job(
  'a2000000-0000-0000-0000-000000000001',
  'student-account-required',
  'tenants/a2000000-0000-0000-0000-000000000001/student-imports/cancel-test.xlsx',
  'cancel-test.xlsx',
  3
);

set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000002';

select throws_ok(
  format(
    'select * from public.cancel_student_bulk_import_job(%L, %L, %L)',
    'a2000000-0000-0000-0000-000000000001',
    'student-account-required',
    (select id from cancel_job)
  ),
  'P0001',
  'STUDENT_BULK_IMPORT_FORBIDDEN',
  'an actor without records.student.manage cannot cancel a bulk import job'
);

set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000001';

select lives_ok(
  format(
    'select * from public.cancel_student_bulk_import_job(%L, %L, %L)',
    'a2000000-0000-0000-0000-000000000001',
    'student-account-required',
    (select id from cancel_job)
  ),
  'an authorized actor can cancel a queued bulk import job'
);

select is(
  (select status from public.student_bulk_imports where id = (select id from cancel_job)),
  'cancelled',
  'cancellation updates the job status'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where action = 'records.student_bulk_import.cancelled'
      and entity_id = (select id from cancel_job)
  ),
  1,
  'cancellation writes exactly one audit event'
);

select throws_ok(
  format(
    'select * from public.cancel_student_bulk_import_job(%L, %L, %L)',
    'a2000000-0000-0000-0000-000000000001',
    'student-account-required',
    (select id from cancel_job)
  ),
  'P0001',
  'STUDENT_BULK_IMPORT_NOT_CANCELLABLE',
  'a cancelled job cannot be cancelled again'
);

reset role;

select throws_ok(
  format(
    'select * from public.complete_student_bulk_import_job(%L, %L, %L, %L, %L, %L, %L, %L)',
    (select id from cancel_job),
    'completed',
    1,
    1,
    0,
    0,
    0,
    '[]'::jsonb
  ),
  'P0001',
  'STUDENT_BULK_IMPORT_ALREADY_COMPLETE',
  'a cancelled job cannot be completed by a late-finishing worker'
);

-- ---------------------------------------------------------------------------
-- Retry: only failed rows are retried, merged into the same job in place.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000001';

create temporary table retry_job as
select *
from public.create_student_bulk_import_job(
  'a2000000-0000-0000-0000-000000000001',
  'student-account-required',
  'tenants/a2000000-0000-0000-0000-000000000001/student-imports/retry-test.xlsx',
  'retry-test.xlsx',
  2
);

reset role;

select lives_ok(
  format(
    'select * from public.complete_student_bulk_import_job(%L, %L, %L, %L, %L, %L, %L, %L)',
    (select id from retry_job),
    'completed',
    2,
    1,
    1,
    0,
    1,
    '[{"rowNumber":2,"admissionNumber":"OK001","outcome":"created_with_account"},{"rowNumber":3,"admissionNumber":"BAD001","outcome":"failed","reason":"boom"}]'::jsonb
  ),
  'the retry-fixture job completes with one failed row'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000002';

select throws_ok(
  format(
    'select * from public.retry_student_bulk_import_job(%L, %L, %L)',
    'a2000000-0000-0000-0000-000000000001',
    'student-account-required',
    (select id from retry_job)
  ),
  'P0001',
  'STUDENT_BULK_IMPORT_FORBIDDEN',
  'an actor without records.student.manage cannot retry a bulk import job'
);

set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000001';

create temporary table retried as
select *
from public.retry_student_bulk_import_job(
  'a2000000-0000-0000-0000-000000000001',
  'student-account-required',
  (select id from retry_job)
);

select is(
  (select jsonb_array_length(retry_row_numbers) from retried),
  1,
  'retry identifies exactly the one failed row'
);

select is(
  (select status from public.student_bulk_imports where id = (select id from retry_job)),
  'queued',
  'retry resets the job back to queued'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where action = 'records.student_bulk_import.retried'
      and entity_id = (select id from retry_job)
  ),
  1,
  'retry writes exactly one audit event'
);

reset role;

select lives_ok(
  format(
    'select * from public.complete_student_bulk_import_job(%L, %L, %L, %L, %L, %L, %L, %L, %L)',
    (select id from retry_job),
    'completed',
    2,
    1,
    0,
    0,
    0,
    '[{"rowNumber":3,"admissionNumber":"BAD001","outcome":"created"}]'::jsonb,
    true
  ),
  'the retried row completes successfully and merges into the job'
);

select is(
  (
    select row(created_count, accounts_created_count, skipped_count, failed_count)::text
    from public.student_bulk_imports
    where id = (select id from retry_job)
  ),
  row(2, 1, 0, 0)::text,
  'the merged retry recomputes counts from the full merged row_results, not just the retried subset'
);

select is(
  (select jsonb_array_length(row_results) from public.student_bulk_imports where id = (select id from retry_job)),
  2,
  'the merged row_results contains both original rows, not just the retried one'
);

set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000001';

select throws_ok(
  format(
    'select * from public.retry_student_bulk_import_job(%L, %L, %L)',
    'a2000000-0000-0000-0000-000000000001',
    'student-account-required',
    (select id from retry_job)
  ),
  'P0001',
  'STUDENT_BULK_IMPORT_NOTHING_TO_RETRY',
  'retrying a job with no failed rows is rejected'
);

reset role;

select * from finish();

rollback;
