-- S15-6 (Epic 11, Story 11.6): Extended financial reporting and export.
--
-- export_tenant_payment_ledger mirrors get_payment_receipt_detail's own
-- RLS-bypass pattern (students/payment_categories read via security
-- definer, not the caller's own RLS) but - unlike that single-payment
-- receipt view - includes every row: originals, corrections, refunds.

begin;

select plan(15);

-- ---------------------------------------------------------------------------
-- Structural
-- ---------------------------------------------------------------------------

select has_function('public', 'export_tenant_payment_ledger', ARRAY['uuid','text','date','date'], 'export_tenant_payment_ledger RPC exists');

select ok(
  not has_function_privilege('anon', 'public.export_tenant_payment_ledger(uuid,text,date,date)', 'EXECUTE'),
  'anon cannot execute export_tenant_payment_ledger'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('d9a00000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'export-admin-a@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9a00000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'export-student-a1@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('d9a10000-0000-0000-0000-000000000001', 'export-school-a', 'Export School A', 'school', 'active'),
  ('d9a10000-0000-0000-0000-000000000002', 'export-school-b', 'Export School B', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id in ('d9a10000-0000-0000-0000-000000000001', 'd9a10000-0000-0000-0000-000000000002') and m.slug = 'finance';

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('d9a20000-0000-0000-0000-000000000001', 'd9a00000-0000-0000-0000-000000000001', 'export-admin-a@example.test', 'Export Admin A', 'active'),
  ('d9a20000-0000-0000-0000-000000000002', 'd9a00000-0000-0000-0000-000000000002', 'export-student-a1@example.test', 'Export Student A1', 'active');

insert into public.students (id, tenant_id, first_name, last_name, status)
values
  ('d9a30000-0000-0000-0000-000000000001', 'd9a10000-0000-0000-0000-000000000001', 'A1', 'Student', 'active'),
  ('d9a30000-0000-0000-0000-000000000002', 'd9a10000-0000-0000-0000-000000000002', 'B1', 'Student', 'active');

insert into public.payment_categories (id, tenant_id, name)
values
  ('d9a40000-0000-0000-0000-000000000001', 'd9a10000-0000-0000-0000-000000000001', 'Cash'),
  ('d9a40000-0000-0000-0000-000000000002', 'd9a10000-0000-0000-0000-000000000002', 'Cash');

-- Self-sufficient workaround for the documented, deliberately-deferred
-- infrastructure gap (see online_fee_payments.sql/finance_refunds.sql's
-- own identical workaround and deferred-work.md).
insert into public.permissions (code, module_id, area, action, description, sensitivity)
select v.code, m.id, v.area, v.action, v.description, 'sensitive'
from (values
  ('finance.reports.read', 'reports', 'read', 'View finance summary dashboards and reports.')
) as v(code, area, action, description)
join public.modules m on m.slug = 'finance'
on conflict (code) do nothing;

insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select rt.id, p.id, true, true
from (values
  ('school_administrator', 'finance.reports.read')
) as v(role_slug, permission_code)
join public.role_templates rt on rt.slug = v.role_slug
join public.permissions p on p.code = v.permission_code
on conflict (role_template_id, permission_id) do update set granted = excluded.granted, locked = excluded.locked;

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status)
select 'd9a50000-0000-0000-0000-000000000001'::uuid, 'd9a10000-0000-0000-0000-000000000001'::uuid, 'd9a20000-0000-0000-0000-000000000001'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'd9a50000-0000-0000-0000-000000000002'::uuid, 'd9a10000-0000-0000-0000-000000000001'::uuid, 'd9a20000-0000-0000-0000-000000000002'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'student';

-- Tenant A: a manual payment (Jan 5), an online payment (Jan 10), a
-- correction against the manual payment (Jan 12). Tenant B: one payment,
-- used only to prove tenant isolation.
insert into public.payments (
  id, tenant_id, student_id, payment_category_id, amount, payment_date,
  idempotency_key, receipt_number, source
) values (
  'd9a60000-0000-0000-0000-000000000001', 'd9a10000-0000-0000-0000-000000000001', 'd9a30000-0000-0000-0000-000000000001',
  'd9a40000-0000-0000-0000-000000000001', 10000, '2026-01-05', gen_random_uuid(), 1, 'manual'
);
insert into public.payments (
  id, tenant_id, student_id, payment_category_id, amount, payment_date,
  idempotency_key, receipt_number, source, provider, provider_reference
) values (
  'd9a60000-0000-0000-0000-000000000002', 'd9a10000-0000-0000-0000-000000000001', 'd9a30000-0000-0000-0000-000000000001',
  null, 5000, '2026-01-10', gen_random_uuid(), 2, 'online', 'paystack', 'ams_export_test_reference'
);
insert into public.payments (
  id, tenant_id, student_id, payment_category_id, amount, payment_date,
  idempotency_key, receipt_number, source, corrects_payment_id, note
) values (
  'd9a60000-0000-0000-0000-000000000003', 'd9a10000-0000-0000-0000-000000000001', 'd9a30000-0000-0000-0000-000000000001',
  'd9a40000-0000-0000-0000-000000000001', -2000, '2026-01-12', gen_random_uuid(), 3, 'manual', 'd9a60000-0000-0000-0000-000000000001', 'Partial refund'
);
insert into public.payments (
  id, tenant_id, student_id, payment_category_id, amount, payment_date,
  idempotency_key, receipt_number, source
) values (
  'd9a60000-0000-0000-0000-000000000004', 'd9a10000-0000-0000-0000-000000000002', 'd9a30000-0000-0000-0000-000000000002',
  'd9a40000-0000-0000-0000-000000000002', 7000, '2026-01-08', gen_random_uuid(), 1, 'manual'
);

-- ---------------------------------------------------------------------------
-- Authorization
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9a00000-0000-0000-0000-000000000002';
select throws_ok(
  $$ select * from public.export_tenant_payment_ledger('d9a10000-0000-0000-0000-000000000001', 'export-school-a', null, null) $$,
  'P0001',
  'FINANCE_FORBIDDEN',
  'a caller without finance.reports.read (a student) cannot export the ledger'
);

set local "request.jwt.claim.sub" = 'd9a00000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- Tenant isolation
-- ---------------------------------------------------------------------------

select is(
  (select count(*)::integer from public.export_tenant_payment_ledger('d9a10000-0000-0000-0000-000000000001', 'export-school-a', null, null)),
  3,
  'tenant A''s export includes exactly its own 3 rows (manual, online, correction) - not tenant B''s'
);

select ok(
  not exists (
    select 1 from public.export_tenant_payment_ledger('d9a10000-0000-0000-0000-000000000001', 'export-school-a', null, null)
    where payment_id = 'd9a60000-0000-0000-0000-000000000004'::uuid
  ),
  'tenant B''s payment never leaks into tenant A''s export'
);

-- ---------------------------------------------------------------------------
-- Content
-- ---------------------------------------------------------------------------

select ok(
  (
    select category_name = 'Online Payments' and source = 'online'
    from public.export_tenant_payment_ledger('d9a10000-0000-0000-0000-000000000001', 'export-school-a', null, null)
    where payment_id = 'd9a60000-0000-0000-0000-000000000002'::uuid
  ),
  'an online-sourced row resolves category_name to the synthetic label, matching get_payment_receipt_detail''s own precedent'
);

select ok(
  (
    select category_name = 'Cash'
    from public.export_tenant_payment_ledger('d9a10000-0000-0000-0000-000000000001', 'export-school-a', null, null)
    where payment_id = 'd9a60000-0000-0000-0000-000000000001'::uuid
  ),
  'a manual payment resolves its real payment_categories.name'
);

select ok(
  (
    select corrects_payment_id = 'd9a60000-0000-0000-0000-000000000001'::uuid and corrects_receipt_number = 1 and amount = -2000
    from public.export_tenant_payment_ledger('d9a10000-0000-0000-0000-000000000001', 'export-school-a', null, null)
    where payment_id = 'd9a60000-0000-0000-0000-000000000003'::uuid
  ),
  'a correction/refund row appears in the export with corrects_receipt_number resolved to the original''s receipt number (AC2)'
);

select ok(
  (
    select student_first_name = 'A1' and student_last_name = 'Student'
    from public.export_tenant_payment_ledger('d9a10000-0000-0000-0000-000000000001', 'export-school-a', null, null)
    where payment_id = 'd9a60000-0000-0000-0000-000000000001'::uuid
  ),
  'student name resolves via the security-definer join, not the caller''s own RLS (an Accountant lacks records.student.read)'
);

-- ---------------------------------------------------------------------------
-- Date-range filtering (AC4)
-- ---------------------------------------------------------------------------

select is(
  (select count(*)::integer from public.export_tenant_payment_ledger('d9a10000-0000-0000-0000-000000000001', 'export-school-a', '2026-01-01'::date, '2026-01-31'::date)),
  3,
  'both bounds set, covering every row, returns all 3'
);
select is(
  (select count(*)::integer from public.export_tenant_payment_ledger('d9a10000-0000-0000-0000-000000000001', 'export-school-a', '2026-01-09'::date, null)),
  2,
  'a start-date-only filter excludes the earlier manual payment (Jan 5), includes the online payment (Jan 10) and correction (Jan 12)'
);
select is(
  (select count(*)::integer from public.export_tenant_payment_ledger('d9a10000-0000-0000-0000-000000000001', 'export-school-a', null, '2026-01-09'::date)),
  1,
  'an end-date-only filter includes only the manual payment (Jan 5), excludes the online payment (Jan 10) and correction (Jan 12)'
);
select is(
  (select count(*)::integer from public.export_tenant_payment_ledger('d9a10000-0000-0000-0000-000000000001', 'export-school-a', '2026-02-01'::date, '2026-02-28'::date)),
  0,
  'a range with no matching rows returns empty, not an error'
);

-- ---------------------------------------------------------------------------
-- Ordering
-- ---------------------------------------------------------------------------

select is(
  (
    select array_agg(receipt_number)
    from public.export_tenant_payment_ledger('d9a10000-0000-0000-0000-000000000001', 'export-school-a', null, null)
  ),
  ARRAY[1, 2, 3]::bigint[],
  'results are ordered chronologically by payment_date, receipt_number'
);

-- ---------------------------------------------------------------------------
-- Report access is itself audited (matches get_finance_dashboard_summary's
-- own established precedent for finance.reports.read)
-- ---------------------------------------------------------------------------

-- Code review fix: this previously hardcoded absolute audit-row counts
-- derived by manually counting every preceding successful call earlier in
-- this file - any future edit adding/removing/reordering a call above
-- this point would silently desynchronize the expected number. Capture
-- the count immediately before this block instead, so the assertion is
-- self-contained and structurally tied to what it actually tests: one
-- more successful call adds exactly one more audit row, regardless of
-- how many ran earlier. PERFORM is PL/pgSQL-only, not valid bare SQL - a
-- plain SELECT discarding the result is the correct way to call a
-- function purely for its side effect here.
select count(*)::integer as audit_count_before
from public.audit_events
where tenant_id = 'd9a10000-0000-0000-0000-000000000001' and action = 'finance.report.exported' \gset

select public.export_tenant_payment_ledger('d9a10000-0000-0000-0000-000000000001', 'export-school-a', null, null);

select is(
  (
    select count(*)::integer from public.audit_events
    where tenant_id = 'd9a10000-0000-0000-0000-000000000001' and action = 'finance.report.exported'
  ),
  :audit_count_before + 1,
  'a successful call to export_tenant_payment_ledger writes exactly one finance.report.exported audit event - matches get_finance_dashboard_summary''s established report-access-is-audited precedent, and confirms this is not a fixed/one-shot insert'
);

reset role;

select * from finish();
rollback;
