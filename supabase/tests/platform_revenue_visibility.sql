-- Platform platform revenue visibility (s15-support, scoped directly from a
-- live conversation, 2026-09-03 - no Epic/FR number, see the story file's
-- own header).
--
-- Fixtures build a small, deliberate scenario to exercise the netting
-- formula precisely: an unrefunded online payment, a FULLY-refunded one
-- (correction dated in a LATER month than the original, to prove AC2's
-- "a refund outside the range still nets a payment inside it"), and a
-- PARTIALLY-refunded one (proportional scaling). A manual payment proves
-- exclusion. A second tenant proves per-school grouping/ordering; a third,
-- payment-less tenant proves it's simply absent from the breakdown, not
-- shown at 0.

begin;

select plan(21);

-- ---------------------------------------------------------------------------
-- Structural
-- ---------------------------------------------------------------------------

select has_function('public', 'get_platform_revenue_summary', ARRAY['date','date'], 'get_platform_revenue_summary RPC exists');
select has_function('public', 'list_platform_revenue_by_tenant', ARRAY['date','date'], 'list_platform_revenue_by_tenant RPC exists');

select ok(
  not has_function_privilege('anon', 'public.get_platform_revenue_summary(date,date)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.list_platform_revenue_by_tenant(date,date)', 'EXECUTE'),
  'anon cannot execute either RPC (both revoke-all then grant to authenticated only, per Subtask 1.4)'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('d9c00000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'revenue-platform-admin@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9c00000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'revenue-school-admin@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9c00000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'revenue-nomember@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('d9c10000-0000-0000-0000-000000000001', 'revenue-school-a', 'Revenue School A', 'school', 'active'),
  ('d9c10000-0000-0000-0000-000000000002', 'revenue-school-b', 'Revenue School B', 'school', 'active'),
  ('d9c10000-0000-0000-0000-000000000003', 'revenue-school-c', 'Revenue School C', 'school', 'active');

insert into public.students (id, tenant_id, first_name, last_name, status)
values
  ('d9c30000-0000-0000-0000-000000000001', 'd9c10000-0000-0000-0000-000000000001', 'A1', 'Student', 'active'),
  ('d9c30000-0000-0000-0000-000000000002', 'd9c10000-0000-0000-0000-000000000002', 'B1', 'Student', 'active'),
  ('d9c30000-0000-0000-0000-000000000003', 'd9c10000-0000-0000-0000-000000000003', 'C1', 'Student', 'active');

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('d9c20000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000001', 'revenue-platform-admin@example.test', 'Revenue Platform Admin', 'active'),
  ('d9c20000-0000-0000-0000-000000000002', 'd9c00000-0000-0000-0000-000000000002', 'revenue-school-admin@example.test', 'Revenue School Admin', 'active'),
  ('d9c20000-0000-0000-0000-000000000003', 'd9c00000-0000-0000-0000-000000000003', 'revenue-nomember@example.test', 'Revenue No Member', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select t.id, 'd9c20000-0000-0000-0000-000000000001'::uuid, rt.id, 'active'
from public.tenants t, public.role_templates rt
where t.tenant_type = 'platform' and rt.slug = 'platform_super_admin'
union all
select 'd9c10000-0000-0000-0000-000000000001'::uuid, 'd9c20000-0000-0000-0000-000000000002'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

-- Tenant A: unrefunded (P1), fully-refunded-in-a-later-month (P2 + its Feb
-- correction), partially-refunded (P3 + its same-month correction), and a
-- manual payment (P4) that must never contribute. Tenant B: one plain
-- online payment (P5). Tenant C: a manual payment only - zero online
-- payments, must be absent from the per-school breakdown entirely.
insert into public.payments (
  id, tenant_id, student_id, payment_category_id, amount, payment_date,
  idempotency_key, receipt_number, source, provider, provider_reference,
  commission_amount, service_fee_amount
) values
  ('d9c60000-0000-0000-0000-000000000001', 'd9c10000-0000-0000-0000-000000000001', 'd9c30000-0000-0000-0000-000000000001', null, 10000, '2026-01-05', gen_random_uuid(), 1, 'online', 'paystack', 'ams_revenue_p1', 500, 150),
  ('d9c60000-0000-0000-0000-000000000002', 'd9c10000-0000-0000-0000-000000000001', 'd9c30000-0000-0000-0000-000000000001', null, 8000, '2026-01-10', gen_random_uuid(), 2, 'online', 'paystack', 'ams_revenue_p2', 400, 120),
  ('d9c60000-0000-0000-0000-000000000003', 'd9c10000-0000-0000-0000-000000000001', 'd9c30000-0000-0000-0000-000000000001', null, 6000, '2026-01-15', gen_random_uuid(), 3, 'online', 'paystack', 'ams_revenue_p3', 300, 90),
  ('d9c60000-0000-0000-0000-000000000005', 'd9c10000-0000-0000-0000-000000000002', 'd9c30000-0000-0000-0000-000000000002', null, 4000, '2026-01-06', gen_random_uuid(), 1, 'online', 'paystack', 'ams_revenue_p5', 200, 60);

insert into public.payment_categories (id, tenant_id, name)
values
  ('d9c40000-0000-0000-0000-000000000001', 'd9c10000-0000-0000-0000-000000000001', 'Cash'),
  ('d9c40000-0000-0000-0000-000000000003', 'd9c10000-0000-0000-0000-000000000003', 'Cash');

insert into public.payments (
  id, tenant_id, student_id, payment_category_id, amount, payment_date,
  idempotency_key, receipt_number, source
) values
  ('d9c60000-0000-0000-0000-000000000004', 'd9c10000-0000-0000-0000-000000000001', 'd9c30000-0000-0000-0000-000000000001', 'd9c40000-0000-0000-0000-000000000001', 5000, '2026-01-08', gen_random_uuid(), 4, 'manual'),
  ('d9c60000-0000-0000-0000-000000000006', 'd9c10000-0000-0000-0000-000000000003', 'd9c30000-0000-0000-0000-000000000003', 'd9c40000-0000-0000-0000-000000000003', 3000, '2026-01-09', gen_random_uuid(), 1, 'manual');

-- P2's full refund, deliberately dated in FEBRUARY - the original is in
-- January. A Jan-only query below must still net this to 0.
insert into public.payments (
  id, tenant_id, student_id, payment_category_id, amount, payment_date,
  idempotency_key, receipt_number, source, corrects_payment_id, note
) values (
  'd9c60000-0000-0000-0000-000000000007', 'd9c10000-0000-0000-0000-000000000001', 'd9c30000-0000-0000-0000-000000000001',
  null, -8000, '2026-02-01', gen_random_uuid(), 5, 'online', 'd9c60000-0000-0000-0000-000000000002', 'Full refund'
);

-- P3's partial refund (half), same month.
insert into public.payments (
  id, tenant_id, student_id, payment_category_id, amount, payment_date,
  idempotency_key, receipt_number, source, corrects_payment_id, note
) values (
  'd9c60000-0000-0000-0000-000000000008', 'd9c10000-0000-0000-0000-000000000001', 'd9c30000-0000-0000-0000-000000000001',
  null, -3000, '2026-01-20', gen_random_uuid(), 6, 'online', 'd9c60000-0000-0000-0000-000000000003', 'Partial refund'
);

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Authorization
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'd9c00000-0000-0000-0000-000000000002';
select throws_ok(
  $$ select * from public.get_platform_revenue_summary(null, null) $$,
  'P0001',
  'PLATFORM_REVENUE_FORBIDDEN',
  'a school-tenant member (school_administrator, not an Platform platform role) cannot read the platform summary'
);

set local "request.jwt.claim.sub" = 'd9c00000-0000-0000-0000-000000000003';
select throws_ok(
  $$ select * from public.list_platform_revenue_by_tenant(null, null) $$,
  'P0001',
  'PLATFORM_REVENUE_FORBIDDEN',
  'an authenticated caller with zero memberships at all cannot read the per-school breakdown'
);

set local "request.jwt.claim.sub" = 'd9c00000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- Netting - all-time (no date filter)
-- ---------------------------------------------------------------------------

select is(
  (select net_commission_amount from public.get_platform_revenue_summary(null, null)),
  850::numeric,
  'platform-wide net commission = 500 (P1, unrefunded) + 0 (P2, fully refunded) + 150 (P3, half refunded: 300*0.5) + 200 (P5) = 850 - manual P4/P6 contribute nothing'
);
select is(
  (select net_service_fee_amount from public.get_platform_revenue_summary(null, null)),
  255::numeric,
  'platform-wide net service fee = 150 + 0 + 45 (90*0.5) + 60 = 255'
);
select is(
  (select payment_count from public.get_platform_revenue_summary(null, null)),
  4,
  'payment_count counts original online payments only (P1,P2,P3,P5) - never corrections, never manual payments'
);

-- ---------------------------------------------------------------------------
-- AC2's specific edge case: a January-only range still nets P2's February
-- refund against it, since the refund reduces its ORIGINAL payment's
-- attributed period regardless of the correction's own date.
-- ---------------------------------------------------------------------------

select is(
  (select net_commission_amount from public.get_platform_revenue_summary('2026-01-01'::date, '2026-01-31'::date)),
  850::numeric,
  'a January-only range still shows P2 fully netted to 0 - its February correction is outside the range but still applies (AC2)'
);

-- A range that excludes P3 (Jan 15) entirely proves the date filter
-- actually narrows results, not just a no-op.
select is(
  (select net_commission_amount from public.get_platform_revenue_summary('2026-01-01'::date, '2026-01-12'::date)),
  700::numeric,
  'a range excluding P3 (Jan 15) correctly drops its 150 - the filter narrows real results, not just passes everything through'
);

-- ---------------------------------------------------------------------------
-- Per-school breakdown
-- ---------------------------------------------------------------------------

select is(
  (select count(*)::integer from public.list_platform_revenue_by_tenant(null, null)),
  2,
  'exactly 2 tenants appear - School A and B have qualifying online payments; School C (manual-only) is absent, not shown at 0'
);
select is(
  (select net_commission_amount from public.list_platform_revenue_by_tenant(null, null) where tenant_id = 'd9c10000-0000-0000-0000-000000000001'::uuid),
  650::numeric,
  'School A''s own net commission = 500 + 0 + 150 = 650'
);
select is(
  (select net_commission_amount from public.list_platform_revenue_by_tenant(null, null) where tenant_id = 'd9c10000-0000-0000-0000-000000000002'::uuid),
  200::numeric,
  'School B''s own net commission = 200'
);
select is(
  (select array_agg(tenant_slug order by net_commission_amount desc) from public.list_platform_revenue_by_tenant(null, null)),
  ARRAY['revenue-school-a', 'revenue-school-b'],
  'results are ordered by net commission descending by default'
);
select is(
  (select tenant_slug from public.list_platform_revenue_by_tenant(null, null) limit 1),
  'revenue-school-a',
  'the RPC''s own default order already puts School A first, not relying on a client-side re-sort'
);

-- ---------------------------------------------------------------------------
-- Payment-level breakdown (live feedback, 2026-09-04) - the drill-down
-- from a single school row, same netting math verified at row granularity.
-- ---------------------------------------------------------------------------

select has_function('public', 'list_platform_revenue_payments', ARRAY['uuid','date','date'], 'list_platform_revenue_payments RPC exists');

select ok(
  not has_function_privilege('anon', 'public.list_platform_revenue_payments(uuid,date,date)', 'EXECUTE'),
  'anon cannot execute list_platform_revenue_payments'
);

set local "request.jwt.claim.sub" = 'd9c00000-0000-0000-0000-000000000002';
select throws_ok(
  $$ select * from public.list_platform_revenue_payments('d9c10000-0000-0000-0000-000000000001', null, null) $$,
  'P0001',
  'PLATFORM_REVENUE_FORBIDDEN',
  'a school-tenant member cannot read the payment-level breakdown either'
);
set local "request.jwt.claim.sub" = 'd9c00000-0000-0000-0000-000000000001';

select is(
  (select count(*)::integer from public.list_platform_revenue_payments('d9c10000-0000-0000-0000-000000000001', null, null)),
  3,
  'School A''s breakdown lists exactly its 3 original online payments (P1,P2,P3) - never corrections, never manual payments'
);
select is(
  (select net_amount from public.list_platform_revenue_payments('d9c10000-0000-0000-0000-000000000001', null, null) where receipt_number = 2),
  0::numeric,
  'P2''s own row nets to 0 - the same fully-refunded outcome the platform-wide total already reflected, now visible per-payment'
);
select is(
  (select net_commission_amount from public.list_platform_revenue_payments('d9c10000-0000-0000-0000-000000000001', null, null) where receipt_number = 3),
  150::numeric,
  'P3''s own row shows the proportionally-scaled 150, matching the aggregate'
);

select * from finish();
rollback;
