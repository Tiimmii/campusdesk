-- S15-5 (Epic 11, Story 11.5): Refund a payment.
--
-- refund_payment mirrors correct_payment's (000056/000146) exact proven
-- shape - idempotency-key-first, additive corrects_payment_id-linked row -
-- with its own refund-specific validation (always-positive input amount,
-- bounded to what remains of the original payment) and its own distinctly-
-- labeled audit action (finance.payment.refunded, not .corrected). Applies
-- to any payment source, manual or online (Scope Decision #4) - no
-- automated Paystack money movement is ever involved (architecture.md
-- Section 5.1).

begin;

select plan(18);

-- ---------------------------------------------------------------------------
-- Structural
-- ---------------------------------------------------------------------------

select has_function('public', 'refund_payment', ARRAY['uuid','text','uuid','uuid','numeric','text'], 'refund_payment RPC exists');

select ok(
  not has_function_privilege('anon', 'public.refund_payment(uuid,text,uuid,uuid,numeric,text)', 'EXECUTE'),
  'anon cannot execute refund_payment'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('d9900000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'refund-admin-a@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9900000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'refund-student-a1@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values ('d9910000-0000-0000-0000-000000000001', 'refund-school-a', 'Refund School A', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id = 'd9910000-0000-0000-0000-000000000001' and m.slug = 'finance';

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('d9920000-0000-0000-0000-000000000001', 'd9900000-0000-0000-0000-000000000001', 'refund-admin-a@example.test', 'Refund Admin A', 'active'),
  ('d9920000-0000-0000-0000-000000000002', 'd9900000-0000-0000-0000-000000000002', 'refund-student-a1@example.test', 'Refund Student A1', 'active');

insert into public.students (id, tenant_id, first_name, last_name, status)
values ('d9930000-0000-0000-0000-000000000001', 'd9910000-0000-0000-0000-000000000001', 'A1', 'Student', 'active');

insert into public.payment_categories (id, tenant_id, name)
values ('d9940000-0000-0000-0000-000000000001', 'd9910000-0000-0000-0000-000000000001', 'Cash');

-- Self-sufficient workaround for the documented, deliberately-deferred
-- infrastructure gap (see online_fee_payments.sql's own identical
-- workaround and deferred-work.md): finance.payments.read/record/correct
-- and their school_administrator/accountant role mappings are migration-
-- time inserts joined against public.role_templates by slug, which only
-- exists once supabase/seeds/001_platform_catalog.sql runs AFTER every
-- migration during db reset - on a from-scratch reset they never actually
-- get created. Confirmed the seed file itself never inserts them either.
insert into public.permissions (code, module_id, area, action, description, sensitivity)
select v.code, m.id, v.area, v.action, v.description, 'sensitive'
from (values
  ('finance.payments.read', 'payments', 'read', 'Read tenant payment records.'),
  ('finance.payments.record', 'payments', 'record', 'Record manual payments against a tenant student.'),
  ('finance.payments.correct', 'payments', 'correct', 'Record an additive correction against an existing payment.')
) as v(code, area, action, description)
join public.modules m on m.slug = 'finance'
on conflict (code) do nothing;

insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select rt.id, p.id, true, true
from (values
  ('school_administrator', 'finance.payments.read'), ('school_administrator', 'finance.payments.record'),
  ('school_administrator', 'finance.payments.correct')
) as v(role_slug, permission_code)
join public.role_templates rt on rt.slug = v.role_slug
join public.permissions p on p.code = v.permission_code
on conflict (role_template_id, permission_id) do update set granted = excluded.granted, locked = excluded.locked;

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select 'd9950000-0000-0000-0000-000000000001'::uuid, 'd9910000-0000-0000-0000-000000000001'::uuid, 'd9920000-0000-0000-0000-000000000001'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'd9950000-0000-0000-0000-000000000002'::uuid, 'd9910000-0000-0000-0000-000000000001'::uuid, 'd9920000-0000-0000-0000-000000000002'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'student';

-- One manual payment, one online payment - both direct inserts (bypassing
-- record_payment/confirm_online_payment) to keep this file focused purely
-- on refund_payment's own behavior, matching payments_source_shape_check's
-- required shape for each source.
insert into public.payments (
  id, tenant_id, student_id, payment_category_id, amount, payment_date,
  idempotency_key, receipt_number, source
) values (
  'd9960000-0000-0000-0000-000000000001', 'd9910000-0000-0000-0000-000000000001', 'd9930000-0000-0000-0000-000000000001',
  'd9940000-0000-0000-0000-000000000001', 10000, current_date, gen_random_uuid(), 1, 'manual'
);
insert into public.payments (
  id, tenant_id, student_id, payment_category_id, amount, payment_date,
  idempotency_key, receipt_number, source, provider, provider_reference
) values (
  'd9960000-0000-0000-0000-000000000002', 'd9910000-0000-0000-0000-000000000001', 'd9930000-0000-0000-0000-000000000001',
  null, 5000, current_date, gen_random_uuid(), 2, 'online', 'paystack', 'ams_refund_test_reference'
);

-- ---------------------------------------------------------------------------
-- Authorization
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9900000-0000-0000-0000-000000000002';
select throws_ok(
  format(
    $$ select * from public.refund_payment('d9910000-0000-0000-0000-000000000001', 'refund-school-a', gen_random_uuid(), %L::uuid, 1000, 'test') $$,
    'd9960000-0000-0000-0000-000000000001'
  ),
  'P0001',
  'FINANCE_FORBIDDEN',
  'a caller without finance.payments.correct (a student) cannot refund a payment'
);

set local "request.jwt.claim.sub" = 'd9900000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- Validation
-- ---------------------------------------------------------------------------

select throws_ok(
  format(
    $$ select * from public.refund_payment('d9910000-0000-0000-0000-000000000001', 'refund-school-a', gen_random_uuid(), %L::uuid, 0, 'test') $$,
    'd9960000-0000-0000-0000-000000000001'
  ),
  'P0001',
  'FINANCE_REFUND_INVALID_AMOUNT',
  'a zero refund amount is rejected'
);
select throws_ok(
  format(
    $$ select * from public.refund_payment('d9910000-0000-0000-0000-000000000001', 'refund-school-a', gen_random_uuid(), %L::uuid, -100, 'test') $$,
    'd9960000-0000-0000-0000-000000000001'
  ),
  'P0001',
  'FINANCE_REFUND_INVALID_AMOUNT',
  'a negative refund amount is rejected - the RPC always expects a positive figure and negates internally'
);
select throws_ok(
  format(
    $$ select * from public.refund_payment('d9910000-0000-0000-0000-000000000001', 'refund-school-a', gen_random_uuid(), %L::uuid, 1000, '') $$,
    'd9960000-0000-0000-0000-000000000001'
  ),
  'P0001',
  'FINANCE_REFUND_REASON_REQUIRED',
  'a blank reason is rejected'
);
select throws_ok(
  $$ select * from public.refund_payment('d9910000-0000-0000-0000-000000000001', 'refund-school-a', gen_random_uuid(), 'd9960000-0000-0000-0000-000000009999'::uuid, 1000, 'test') $$,
  'P0001',
  'FINANCE_PAYMENT_NOT_FOUND',
  'refunding a nonexistent payment is rejected'
);

-- ---------------------------------------------------------------------------
-- Full refund of a manual payment (AC1)
-- ---------------------------------------------------------------------------

select id as manual_refund_id from public.refund_payment(
  'd9910000-0000-0000-0000-000000000001', 'refund-school-a', gen_random_uuid(), 'd9960000-0000-0000-0000-000000000001'::uuid, 10000, 'Student withdrew'
) \gset

select ok(
  (
    select amount = -10000 and corrects_payment_id = 'd9960000-0000-0000-0000-000000000001'::uuid
      and source = 'manual' and provider is null and note = 'Student withdrew'
    from public.payments where id = :'manual_refund_id'::uuid
  ),
  'a full refund creates a negative row linked via corrects_payment_id, carrying source/provider forward honestly (manual stays manual)'
);

select is(
  (select coalesce(sum(amount), 0) from public.payments where tenant_id = 'd9910000-0000-0000-0000-000000000001' and student_id = 'd9930000-0000-0000-0000-000000000001'),
  5000::numeric,
  'the student''s aggregate balance reflects the refund - 10000 (manual) + 5000 (online) - 10000 (refund) = 5000 (AC1)'
);

select ok(
  (
    select count(*)::integer from public.audit_events
    where entity_type = 'payment' and entity_id = :'manual_refund_id'::uuid and action = 'finance.payment.refunded'
  ) = 1,
  'refund_payment writes a distinctly-labeled finance.payment.refunded audit event, not finance.payment.corrected'
);

-- ---------------------------------------------------------------------------
-- Partial refunds of an online payment, sequential bound-checking (AC1, AC4)
-- ---------------------------------------------------------------------------

select id as online_refund_1_id from public.refund_payment(
  'd9910000-0000-0000-0000-000000000001', 'refund-school-a', gen_random_uuid(), 'd9960000-0000-0000-0000-000000000002'::uuid, 2000, 'Partial overcharge'
) \gset

select ok(
  (
    select source = 'online' and provider = 'paystack'
    from public.payments where id = :'online_refund_1_id'::uuid
  ),
  'a refund against an online payment carries source/provider forward - stays visible in the dashboard''s online category summary'
);

-- 5000 - 2000 already refunded = 3000 left. A second refund of 2000 is
-- still within bounds (leaves 1000).
select public.refund_payment(
  'd9910000-0000-0000-0000-000000000001', 'refund-school-a', gen_random_uuid(), 'd9960000-0000-0000-0000-000000000002'::uuid, 2000, 'Second partial refund'
);

-- Only 1000 remains (5000 - 2000 - 2000) - a third refund of 2000 exceeds it.
select throws_ok(
  $$ select * from public.refund_payment('d9910000-0000-0000-0000-000000000001', 'refund-school-a', gen_random_uuid(), 'd9960000-0000-0000-0000-000000000002'::uuid, 2000, 'Should be rejected') $$,
  'P0001',
  'FINANCE_REFUND_EXCEEDS_PAYMENT_AMOUNT',
  'a refund exceeding what remains after two prior partial refunds is rejected, not capped (AC4) - proves the bound nets out PRIOR refunds correctly, not just the original amount'
);

-- The exact remainder (1000) is still refundable.
select isnt(
  (select id from public.refund_payment(
    'd9910000-0000-0000-0000-000000000001', 'refund-school-a', gen_random_uuid(), 'd9960000-0000-0000-0000-000000000002'::uuid, 1000, 'Final remainder'
  )),
  null::uuid,
  'refunding exactly the remaining balance succeeds - the bound is inclusive, not off-by-one'
);

select throws_ok(
  $$ select * from public.refund_payment('d9910000-0000-0000-0000-000000000001', 'refund-school-a', gen_random_uuid(), 'd9960000-0000-0000-0000-000000000002'::uuid, 1, 'Nothing left') $$,
  'P0001',
  'FINANCE_REFUND_EXCEEDS_PAYMENT_AMOUNT',
  'once a payment is fully refunded, any further refund attempt against it is rejected'
);

-- ---------------------------------------------------------------------------
-- A refund/correction row cannot itself be refunded (Scope Decision #6)
-- ---------------------------------------------------------------------------

select throws_ok(
  format(
    $$ select * from public.refund_payment('d9910000-0000-0000-0000-000000000001', 'refund-school-a', gen_random_uuid(), %L::uuid, 100, 'test') $$,
    :'manual_refund_id'
  ),
  'P0001',
  'FINANCE_PAYMENT_CANNOT_CORRECT_A_CORRECTION',
  'a refund row cannot itself be refunded - only original payments are refundable'
);

-- ---------------------------------------------------------------------------
-- Idempotency
-- ---------------------------------------------------------------------------

-- authenticated has no direct insert on payments (RPC-only) - this fixture
-- row is inserted as the script's own default role, matching the same
-- pattern established in online_fee_payments.sql.
reset role;
insert into public.payments (
  id, tenant_id, student_id, payment_category_id, amount, payment_date,
  idempotency_key, receipt_number, source
) values (
  'd9960000-0000-0000-0000-000000000003', 'd9910000-0000-0000-0000-000000000001', 'd9930000-0000-0000-0000-000000000001',
  'd9940000-0000-0000-0000-000000000001', 8000, current_date, gen_random_uuid(), 100, 'manual'
);
set local role authenticated;
set local "request.jwt.claim.sub" = 'd9900000-0000-0000-0000-000000000001';

select id as idem_refund_id from public.refund_payment(
  'd9910000-0000-0000-0000-000000000001', 'refund-school-a', 'd9970000-0000-0000-0000-000000000001'::uuid, 'd9960000-0000-0000-0000-000000000003'::uuid, 3000, 'Idempotent refund'
) \gset

select is(
  (select id from public.refund_payment(
    'd9910000-0000-0000-0000-000000000001', 'refund-school-a', 'd9970000-0000-0000-0000-000000000001'::uuid, 'd9960000-0000-0000-0000-000000000003'::uuid, 3000, 'Idempotent refund'
  )),
  :'idem_refund_id'::uuid,
  'an identical-key AND identical-payload replay returns the same id, not a new one'
);

select throws_ok(
  $$ select * from public.refund_payment('d9910000-0000-0000-0000-000000000001', 'refund-school-a', 'd9970000-0000-0000-0000-000000000001'::uuid, 'd9960000-0000-0000-0000-000000000003'::uuid, 4000, 'Different amount') $$,
  'P0001',
  'FINANCE_REFUND_IDEMPOTENCY_KEY_REUSED',
  'the same idempotency key reused with a DIFFERENT refund amount is rejected rather than silently replayed with the old amount'
);

select is(
  (select count(*)::integer from public.payments where corrects_payment_id = 'd9960000-0000-0000-0000-000000000003'::uuid),
  1,
  'the idempotency replay never created a second refund row'
);

reset role;

select * from finish();
rollback;
