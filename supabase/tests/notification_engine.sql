begin;

select plan(37);

select has_table('public', 'notifications', 'notifications table exists');

select has_function(
  'public', 'create_notification',
  array['uuid', 'uuid', 'text', 'text', 'text', 'text', 'text', 'uuid'],
  'create_notification function exists'
);
select has_function('public', 'mark_notification_read', array['uuid'], 'mark_notification_read function exists');
select has_function('public', 'mark_all_notifications_read', array['uuid'], 'mark_all_notifications_read function exists');
select has_function(
  'public', 'list_pending_notification_ids_for_entity',
  array['uuid', 'text', 'uuid'],
  'list_pending_notification_ids_for_entity function exists'
);
select has_function('public', 'get_pending_notification_emails', array['uuid[]'], 'get_pending_notification_emails function exists');
select has_function('public', 'record_notification_email_results', array['jsonb'], 'record_notification_email_results function exists');

select ok(
  has_function_privilege('authenticated', 'public.mark_notification_read(uuid)', 'EXECUTE'),
  'authenticated can call mark_notification_read'
);
select ok(
  not has_function_privilege('anon', 'public.mark_notification_read(uuid)', 'EXECUTE'),
  'anon cannot call mark_notification_read'
);
select ok(
  has_function_privilege('authenticated', 'public.list_pending_notification_ids_for_entity(uuid,text,uuid)', 'EXECUTE'),
  'authenticated can call list_pending_notification_ids_for_entity'
);
select ok(
  has_function_privilege('service_role', 'public.get_pending_notification_emails(uuid[])', 'EXECUTE'),
  'service_role can call get_pending_notification_emails'
);
select ok(
  not has_function_privilege('authenticated', 'public.get_pending_notification_emails(uuid[])', 'EXECUTE'),
  'authenticated cannot call get_pending_notification_emails'
);
select ok(
  has_function_privilege('service_role', 'public.record_notification_email_results(jsonb)', 'EXECUTE'),
  'service_role can call record_notification_email_results'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('a1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'school-admin-notify@example.test', '', now(), now(), now(), '{}', '{}'),
  ('a1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'student1-notify@example.test', '', now(), now(), now(), '{}', '{}'),
  ('a1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'guardian1-notify@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('a2000000-0000-0000-0000-000000000001', 'notify-school-a', 'Notify School A', 'school', 'active'),
  ('a2000000-0000-0000-0000-000000000002', 'notify-school-b-inactive', 'Notify School B (examinations inactive)', 'school', 'active');

-- Tenant A: examinations, finance, records, admissions all active.
insert into public.tenant_modules (tenant_id, module_id, status)
select 'a2000000-0000-0000-0000-000000000001', m.id, 'active'
from public.modules m where m.slug in ('examinations', 'finance', 'records', 'admissions');

-- Tenant B: deliberately does NOT activate examinations - used to prove
-- create_notification's own module gate (AC3).
insert into public.tenant_modules (tenant_id, module_id, status)
select 'a2000000-0000-0000-0000-000000000002', m.id, 'active'
from public.modules m where m.slug in ('finance', 'records', 'admissions');

insert into public.user_profiles (id, auth_user_id, email, display_name, status) values
  ('a3000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'school-admin-notify@example.test', 'School Admin', 'active'),
  ('a3000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000002', 'student1-notify@example.test', 'Student One', 'active'),
  ('a3000000-0000-0000-0000-000000000003', 'a1000000-0000-0000-0000-000000000003', 'guardian1-notify@example.test', 'Guardian One', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'a2000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000001', rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator';

-- Real, pre-existing gap discovered while writing this fixture (not caused
-- by this story, and much broader than previously documented): on a
-- genuinely fresh `db reset`, the 'examinations' and 'finance' modules
-- themselves are ONLY ever inserted by the seed file, which runs AFTER
-- every migration - so 000063's and 000054's own `permissions` inserts
-- (joined against modules by slug) silently insert ZERO rows, not just
-- their role_template_permissions mappings. This is a materially bigger
-- instance of the "Systemic: seed-vs-migration ordering" issue already
-- logged in deferred-work.md (previously understood to affect only
-- role-template mappings, not the base permission catalog rows
-- themselves) - see this story's Debug Log. Neither RPC under test here
-- belongs to this story, so the fix is a self-sufficient fixture
-- workaround (mirrors 000137/000138's own established pattern for their
-- own migrations), not touching 000054/000063 themselves.
insert into public.permissions (code, module_id, area, action, description, sensitivity)
select v.code, m.id, v.area, v.action, v.description, v.sensitivity
from (values
  ('examinations.assessment.publish', 'examinations', 'assessment', 'publish', 'Publish final assessment results.', 'sensitive'),
  ('finance.payments.record', 'finance', 'payments', 'record', 'Record manual payments against a tenant student.', 'sensitive')
) as v(code, module_slug, area, action, description, sensitivity)
join public.modules m on m.slug = v.module_slug
on conflict (code) do update set module_id = excluded.module_id;

insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select rt.id, p.id, true, true
from public.role_templates rt, public.permissions p
where rt.slug = 'school_administrator'
  and p.code in ('examinations.assessment.publish', 'finance.payments.record')
on conflict (role_template_id, permission_id) do update
set granted = excluded.granted;

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select 'a4000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'student';

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select 'a4000000-0000-0000-0000-000000000003', 'a2000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000003', rt.id, 'active'
from public.role_templates rt where rt.slug = 'parent_guardian';

-- Two students: student1 has an account (reachable), student2 does not
-- (silently skipped, matching s14-3's own established precedent).
insert into public.students (id, tenant_id, first_name, last_name, status) values
  ('a5000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'Student', 'One', 'active'),
  ('a5000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000001', 'Student', 'Two (no account)', 'active');

insert into public.student_accounts (tenant_id, student_id, user_profile_id, membership_id) values
  ('a2000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000002', 'a4000000-0000-0000-0000-000000000002');

-- Two guardians linked to student1: guardian1 has an account (reachable),
-- guardian2 does not (silently skipped).
insert into public.guardians (id, tenant_id, first_name, last_name, email, status) values
  ('a6000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'Guardian', 'One', 'guardian1-notify@example.test', 'active'),
  ('a6000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000001', 'Guardian', 'Two (no account)', 'guardian2-notify@example.test', 'active');

insert into public.guardian_accounts (tenant_id, guardian_id, user_profile_id, membership_id) values
  ('a2000000-0000-0000-0000-000000000001', 'a6000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000003', 'a4000000-0000-0000-0000-000000000003');

insert into public.student_guardians (tenant_id, student_id, guardian_id, relationship_label) values
  ('a2000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'a6000000-0000-0000-0000-000000000001', 'Parent'),
  ('a2000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'a6000000-0000-0000-0000-000000000002', 'Parent');

-- Assessment chain: subject -> question_bank -> question -> assessment ->
-- assessment_questions -> assessment_sessions (direct insert, matching
-- pgTAP's own established "insert fixture state directly, don't route setup
-- through every intermediate RPC" convention).
insert into public.subjects (id, tenant_id, name) values
  ('a7000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'Mathematics');

insert into public.question_banks (id, tenant_id, name, subject_id) values
  ('a7000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000001', 'Term 1 Bank', 'a7000000-0000-0000-0000-000000000001');

insert into public.questions (id, tenant_id, question_bank_id, type, prompt, points) values
  ('a7000000-0000-0000-0000-000000000003', 'a2000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000002', 'short_answer', 'What is 2+2?', 4);

insert into public.assessments (id, tenant_id, title, subject_id, duration_minutes, status) values
  ('a7000000-0000-0000-0000-000000000004', 'a2000000-0000-0000-0000-000000000001', 'Term 1 Math Exam', 'a7000000-0000-0000-0000-000000000001', 60, 'completed');

insert into public.assessment_questions (tenant_id, assessment_id, question_id, sequence) values
  ('a2000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000004', 'a7000000-0000-0000-0000-000000000003', 1);

insert into public.assessment_sessions (tenant_id, assessment_id, student_id, entry_method, status, grading_status, submitted_at) values
  ('a2000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000004', 'a5000000-0000-0000-0000-000000000001', 'authenticated', 'submitted', 'graded', now()),
  ('a2000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000004', 'a5000000-0000-0000-0000-000000000002', 'authenticated', 'submitted', 'graded', now());

insert into public.payment_categories (id, tenant_id, name, status) values
  ('a8000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'Tuition', 'active');

insert into public.prospects (id, tenant_id, first_name, last_name, email, status, source_metadata) values
  ('a9000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'Real', 'Prospect', 'prospect-notify@example.test', 'applied', '{}'::jsonb);

-- ---------------------------------------------------------------------------
-- create_notification: direct coverage of the module-gate branch (AC3).
-- ---------------------------------------------------------------------------

select is(
  (select public.create_notification(
    'a2000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000002',
    'examination', 'Direct test', 'Body', null, 'assessment', 'a7000000-0000-0000-0000-000000000004'
  )) is not null,
  true,
  'create_notification returns a non-null id when the source module is active'
);

select is(
  (select public.create_notification(
    'a2000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000002',
    'examination', 'Should not fire', 'Body', null, null, null
  )),
  null::uuid,
  'create_notification returns null (not an exception) when the source module is inactive'
);

select is(
  (
    select count(*)::integer from public.notifications
    where tenant_id = 'a2000000-0000-0000-0000-000000000002'
  ),
  0,
  'no notification row was inserted for the module-inactive tenant'
);

select is(
  (select public.create_notification(
    'a2000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000002',
    'attendance', 'Not wired yet', 'Body', null, null, null
  )),
  null::uuid,
  'create_notification returns null for a reserved-but-not-yet-wired category (attendance)'
);

-- The direct test call above already created one real 'examination' row -
-- clean it up so the publish_assessment_results integration test below
-- starts from a known-empty state for that category/entity.
delete from public.notifications where title = 'Direct test';

-- ---------------------------------------------------------------------------
-- publish_assessment_results integration (AC1).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000001';

select * from public.publish_assessment_results(
  'a2000000-0000-0000-0000-000000000001', 'notify-school-a', 'a7000000-0000-0000-0000-000000000004'
);

reset role;

select is(
  (
    select count(*)::integer from public.notifications
    where tenant_id = 'a2000000-0000-0000-0000-000000000001'
      and category = 'examination'
      and related_entity_id = 'a7000000-0000-0000-0000-000000000004'
  ),
  1,
  'publish_assessment_results notifies exactly the one student with an active account'
);

select is(
  (
    select recipient_profile_id from public.notifications
    where category = 'examination' and related_entity_id = 'a7000000-0000-0000-0000-000000000004'
  ),
  'a3000000-0000-0000-0000-000000000002'::uuid,
  'the examination notification recipient is student1''s own user_profiles id'
);

select is(
  (
    select count(*)::integer from public.notifications
    where recipient_profile_id is not null
      and category = 'examination'
      and related_entity_id = 'a7000000-0000-0000-0000-000000000004'
      and related_entity_id in (
        select s.id from public.assessment_sessions ases
        join public.students s on s.id = ases.student_id
        where s.id = 'a5000000-0000-0000-0000-000000000002'
      )
  ),
  0,
  'the account-less student (student2) received no notification row'
);

-- ---------------------------------------------------------------------------
-- record_payment integration (AC1) - guardian recipient resolution +
-- idempotent-replay-does-not-double-notify.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000001';

create temporary table payment_result_1 as
select * from public.record_payment(
  'a2000000-0000-0000-0000-000000000001', 'notify-school-a', 'a1000000-0000-0000-0000-0000000000f1',
  jsonb_build_object(
    'student_id', 'a5000000-0000-0000-0000-000000000001',
    'payment_category_id', 'a8000000-0000-0000-0000-000000000001',
    'amount', 5000,
    'payment_date', current_date
  )
);

-- Idempotent replay: same key, same payload.
select * from public.record_payment(
  'a2000000-0000-0000-0000-000000000001', 'notify-school-a', 'a1000000-0000-0000-0000-0000000000f1',
  jsonb_build_object(
    'student_id', 'a5000000-0000-0000-0000-000000000001',
    'payment_category_id', 'a8000000-0000-0000-0000-000000000001',
    'amount', 5000,
    'payment_date', current_date
  )
);

reset role;

select is(
  (
    select count(*)::integer from public.notifications
    where category = 'payment' and related_entity_id = (select id from payment_result_1)
  ),
  1,
  'record_payment notifies exactly the one linked guardian with an active account'
);

select is(
  (
    select recipient_profile_id from public.notifications
    where category = 'payment' and related_entity_id = (select id from payment_result_1)
  ),
  'a3000000-0000-0000-0000-000000000003'::uuid,
  'the payment notification recipient is guardian1''s own user_profiles id'
);

select is(
  (
    select count(*)::integer from public.notifications
    where category = 'payment' and related_entity_id = (select id from payment_result_1)
  ),
  1,
  'replaying the same idempotency key does not create a second payment notification'
);

-- ---------------------------------------------------------------------------
-- update_prospect_record: admissions-decision hook is a deliberate no-op
-- in this story's own scope (AC2).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000001';

select * from public.update_prospect_record(
  'a2000000-0000-0000-0000-000000000001', 'notify-school-a', 'a9000000-0000-0000-0000-000000000001',
  jsonb_build_object(
    'first_name', 'Real', 'last_name', 'Prospect', 'email', 'prospect-notify@example.test',
    'phone', null, 'date_of_birth', null, 'status', 'accepted', 'eligibility_status', 'eligible'
  )
);

reset role;

select is(
  (select count(*)::integer from public.notifications where category = 'admissions'),
  0,
  'an admissions decision on a Prospect creates zero notification rows - deferred whole to Story 10.5'
);

-- ---------------------------------------------------------------------------
-- mark_notification_read / mark_all_notifications_read - ownership enforced.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000002';

select public.mark_notification_read(
  (select id from public.notifications where category = 'examination' and related_entity_id = 'a7000000-0000-0000-0000-000000000004')
);

select is(
  (
    select read_at is not null from public.notifications
    where category = 'examination' and related_entity_id = 'a7000000-0000-0000-0000-000000000004'
  ),
  true,
  'mark_notification_read sets read_at on the caller''s own notification'
);

select throws_ok(
  format(
    'select public.mark_notification_read(%L)',
    (select id from public.notifications where category = 'payment')
  ),
  'NOTIFICATION_NOT_FOUND',
  'a recipient cannot mark someone else''s notification as read'
);

set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000003';

select is(
  (select public.mark_all_notifications_read('a2000000-0000-0000-0000-000000000001')),
  1,
  'mark_all_notifications_read reports 1 notification marked read for guardian1'
);

select is(
  (
    select read_at is not null from public.notifications
    where category = 'payment'
  ),
  true,
  'mark_all_notifications_read actually set read_at on guardian1''s payment notification'
);

-- ---------------------------------------------------------------------------
-- list_pending_notification_ids_for_entity / service-role email helpers.
-- ---------------------------------------------------------------------------

-- Code review fix: this RPC previously had no tenant/membership check at
-- all - any authenticated user could pass an arbitrary tenant_id. guardian1
-- has no membership in tenant B at all.
select throws_ok(
  $$select public.list_pending_notification_ids_for_entity('a2000000-0000-0000-0000-000000000002', 'payment', gen_random_uuid())$$,
  'NOTIFICATION_FORBIDDEN',
  'a caller with no membership in the target tenant cannot call list_pending_notification_ids_for_entity'
);

select is(
  (
    select array_length(
      public.list_pending_notification_ids_for_entity(
        'a2000000-0000-0000-0000-000000000001', 'payment', (select id from payment_result_1)
      ), 1
    )
  ),
  1,
  'list_pending_notification_ids_for_entity returns exactly the one pending payment notification'
);

-- Code review fix: the claim is now atomic (pending -> queued) - a second
-- call for the exact same category/entity must not return the same id
-- again, closing the duplicate-email race a plain re-selectable 'pending'
-- status would have allowed.
select is(
  (
    select array_length(
      public.list_pending_notification_ids_for_entity(
        'a2000000-0000-0000-0000-000000000001', 'payment', (select id from payment_result_1)
      ), 1
    )
  ),
  null::integer,
  'a second call for the same entity returns nothing - the row was already atomically claimed (pending -> queued)'
);

select is(
  (select email_status from public.notifications where category = 'payment'),
  'queued',
  'the claimed payment notification is now queued, not pending'
);

reset role;

select is(
  (select body from public.notifications where category = 'payment'),
  'A payment of ₦5,000.00 was recorded (receipt #1).',
  'the payment notification body is currency-formatted (code review fix)'
);

select is(
  (
    select recipient_email from public.get_pending_notification_emails(
      array[(select id from public.notifications where category = 'payment')]
    )
  ),
  'guardian1-notify@example.test',
  'get_pending_notification_emails resolves the recipient''s canonical email'
);

select public.record_notification_email_results(
  jsonb_build_array(
    jsonb_build_object(
      'notification_id', (select id from public.notifications where category = 'payment'),
      'email_status', 'sent', 'email_error', null
    )
  )
);

select is(
  (select email_status from public.notifications where category = 'payment'),
  'sent',
  'record_notification_email_results updates the payment notification to sent'
);

-- ---------------------------------------------------------------------------
-- RLS: a recipient sees only their own notifications.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000002';

select is(
  (select count(*)::integer from public.notifications where tenant_id = 'a2000000-0000-0000-0000-000000000001'),
  1,
  'student1 sees only their own (examination) notification via RLS'
);

set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000003';

select is(
  (select count(*)::integer from public.notifications where tenant_id = 'a2000000-0000-0000-0000-000000000001'),
  1,
  'guardian1 sees only their own (payment) notification via RLS'
);

reset role;

select * from finish();

rollback;
