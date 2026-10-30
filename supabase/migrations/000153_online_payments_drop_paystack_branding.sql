-- Live feedback (2026-09-03): schools don't need to know CampusDesk's online
-- payment collection runs on Paystack specifically - that's an
-- implementation detail, not something to brand into school-facing
-- copy or records. Following on from this same session's earlier sweep of
-- Paystack subaccount onboarding copy, this migration removes the last
-- database-level occurrences: the synthetic "Online Payment (Paystack)"
-- category label three RPCs return whenever a payment has no
-- payment_category_id (i.e. it was paid online) - now "Online Payments".
-- Reproduces each function's current definition (000146/000150) exactly,
-- changing only that one literal string - no other behavior changes.

create or replace function public.get_payment_receipt_detail(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_payment_id uuid
)
returns table (
  id uuid,
  amount numeric,
  payment_date date,
  reference text,
  note text,
  receipt_number bigint,
  student_first_name text,
  student_last_name text,
  student_admission_number text,
  payment_category_name text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.payments.read');

  return query
  select
    p.id,
    p.amount,
    p.payment_date,
    p.reference,
    p.note,
    p.receipt_number,
    s.first_name,
    s.last_name,
    s.admission_number,
    coalesce(pc.name, case when p.source = 'online' then 'Online Payments' else null end)
  from public.payments p
  join public.students s on s.id = p.student_id and s.tenant_id = p.tenant_id
  left join public.payment_categories pc on pc.id = p.payment_category_id and pc.tenant_id = p.tenant_id
  where p.id = p_payment_id
    and p.tenant_id = p_tenant_id
    and p.corrects_payment_id is null;
end;
$$;

revoke all on function public.get_payment_receipt_detail(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.get_payment_receipt_detail(uuid, text, uuid) to authenticated;

comment on function public.get_payment_receipt_detail is 'Reads a single original payment plus student/category context for the receipt page, bypassing students/payment_categories RLS via security definer (Story 6.4 code-review fix). payment_categories join is LEFT (Story 11.3): an online payment has no payment_category_id and would otherwise vanish from its own receipt page. Online payments read as "Online Payments" (review fix, 2026-09-03) - schools don''t need to know it runs on Paystack.';

create or replace function public.get_finance_dashboard_summary(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_balance_summary jsonb;
  v_category_summary jsonb;
  v_academic_level_summary jsonb;
  v_department_summary jsonb;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.balances.read');

  select coalesce(jsonb_agg(jsonb_build_object(
    'balanceStatus', t.balance_status,
    'studentCount', t.student_count,
    'totalAmountDue', t.total_amount_due,
    'totalAmountPaid', t.total_amount_paid,
    'totalBalanceDue', t.total_balance_due
  )), '[]'::jsonb)
  into v_balance_summary
  from (
    select
      b.balance_status,
      count(*) as student_count,
      coalesce(sum(b.amount_due), 0) as total_amount_due,
      coalesce(sum(b.amount_paid), 0) as total_amount_paid,
      coalesce(sum(b.balance_due), 0) as total_balance_due
    from public.finance_student_balances_base(p_tenant_id) b
    group by b.balance_status
  ) t;

  select coalesce(jsonb_agg(jsonb_build_object(
    'paymentCategoryId', t.payment_category_id,
    'paymentCategoryName', t.payment_category_name,
    'totalAmount', t.total_amount,
    'paymentCount', t.payment_count
  )), '[]'::jsonb)
  into v_category_summary
  from (
    select
      pc.id as payment_category_id,
      pc.name as payment_category_name,
      coalesce(sum(p.amount), 0) as total_amount,
      count(p.id) as payment_count
    from public.payment_categories pc
    left join public.payments p on p.payment_category_id = pc.id and p.tenant_id = p_tenant_id
    where pc.tenant_id = p_tenant_id
    group by pc.id, pc.name

    union all

    -- Code review fix: the verification-status gate must be a HAVING
    -- clause, not a WHERE clause. This is an aggregate with no GROUP BY -
    -- it always collapses to exactly one row regardless of the WHERE
    -- filter (COALESCE/COUNT simply produce 0/0 for zero matching input
    -- rows), so a WHERE-based gate never actually hid this row when
    -- unverified, and - worse - would have zeroed out real historical
    -- online revenue for a tenant if its subaccount were ever
    -- un-verified after payments already existed, since WHERE also
    -- controls which `p` rows get summed. HAVING filters the resulting
    -- single aggregate row itself without touching which rows feed the
    -- sum, so verified tenants still see their real total and
    -- unverified tenants correctly get zero rows from this branch.
    select
      null::uuid as payment_category_id,
      'Online Payments' as payment_category_name,
      coalesce(sum(p.amount), 0) as total_amount,
      count(p.id) as payment_count
    from public.payments p
    where p.tenant_id = p_tenant_id
      and p.source = 'online'
    having exists (
      select 1 from public.payment_subaccounts ps
      where ps.tenant_id = p_tenant_id and ps.verification_status = 'verified'
    )
  ) t;

  select coalesce(jsonb_agg(jsonb_build_object(
    'academicLevelId', t.academic_level_id,
    'academicLevelName', t.academic_level_name,
    'studentCount', t.student_count,
    'totalAmountDue', t.total_amount_due,
    'totalAmountPaid', t.total_amount_paid
  )), '[]'::jsonb)
  into v_academic_level_summary
  from (
    select
      b.academic_level_id,
      b.academic_level_name,
      count(*) as student_count,
      coalesce(sum(b.amount_due), 0) as total_amount_due,
      coalesce(sum(b.amount_paid), 0) as total_amount_paid
    from public.finance_student_balances_base(p_tenant_id) b
    group by b.academic_level_id, b.academic_level_name
  ) t;

  select coalesce(jsonb_agg(jsonb_build_object(
    'departmentId', t.department_id,
    'departmentName', t.department_name,
    'studentCount', t.student_count,
    'totalAmountDue', t.total_amount_due,
    'totalAmountPaid', t.total_amount_paid
  )), '[]'::jsonb)
  into v_department_summary
  from (
    select
      b.department_id,
      b.department_name,
      count(*) as student_count,
      coalesce(sum(b.amount_due), 0) as total_amount_due,
      coalesce(sum(b.amount_paid), 0) as total_amount_paid
    from public.finance_student_balances_base(p_tenant_id) b
    group by b.department_id, b.department_name
  ) t;

  return jsonb_build_object(
    'balanceSummary', v_balance_summary,
    'categorySummary', v_category_summary,
    'academicLevelSummary', v_academic_level_summary,
    'departmentSummary', v_department_summary
  );
end;
$$;

revoke all on function public.get_finance_dashboard_summary(uuid, text) from public, anon, authenticated;
grant execute on function public.get_finance_dashboard_summary(uuid, text) to authenticated;

comment on function public.get_finance_dashboard_summary is 'Staff-facing finance dashboard aggregate (Story 6.5/10.5). categorySummary includes a synthetic "Online Payments" row (Story 11.3, renamed from "Online Payment (Paystack)" - review fix, 2026-09-03) once the tenant''s subaccount is verified - online payments have no payment_category_id and would otherwise be silently excluded from this breakdown.';

create or replace function public.export_tenant_payment_ledger(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_start_date date default null,
  p_end_date date default null
)
returns table (
  payment_id uuid,
  receipt_number bigint,
  payment_date date,
  student_id uuid,
  student_first_name text,
  student_last_name text,
  category_name text,
  amount numeric,
  source text,
  corrects_payment_id uuid,
  corrects_receipt_number bigint,
  note text,
  reference text
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.reports.read');

  return query
  select
    p.id,
    p.receipt_number,
    p.payment_date,
    p.student_id,
    s.first_name,
    s.last_name,
    coalesce(pc.name, case when p.source = 'online' then 'Online Payments' else null end),
    p.amount,
    p.source,
    p.corrects_payment_id,
    orig.receipt_number,
    p.note,
    p.reference
  from public.payments p
  join public.students s on s.id = p.student_id and s.tenant_id = p.tenant_id
  left join public.payment_categories pc on pc.id = p.payment_category_id and pc.tenant_id = p.tenant_id
  left join public.payments orig on orig.id = p.corrects_payment_id and orig.tenant_id = p.tenant_id
  where p.tenant_id = p_tenant_id
    and (p_start_date is null or p.payment_date >= p_start_date)
    and (p_end_date is null or p.payment_date <= p_end_date)
  order by p.payment_date, p.receipt_number;

  -- Financial report ACCESS itself is audited in this codebase, not just
  -- writes - matches get_finance_dashboard_summary's own established
  -- precedent (000058) for the same finance.reports.read permission
  -- class. return query above streams the result set; execution still
  -- continues to this statement afterward (RETURN QUERY does not exit the
  -- function early), so this fires exactly once per call.
  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.report.exported', 'finance_payment_ledger', null, 'success', 'server_action',
    jsonb_build_object('start_date', p_start_date, 'end_date', p_end_date),
    jsonb_build_object('description', 'Tenant payment ledger was exported.')
  );
end;
$$;

revoke all on function public.export_tenant_payment_ledger(uuid, text, date, date) from public, anon, authenticated;
grant execute on function public.export_tenant_payment_ledger(uuid, text, date, date) to authenticated;

comment on function public.export_tenant_payment_ledger is 'Tenant-wide payment ledger for CSV/PDF export (Story 11.6) - security definer, gated on finance.reports.read, mirroring get_payment_receipt_detail''s RLS-bypass pattern for students/payment_categories. Includes every payment row (originals, corrections, refunds), optionally bounded by an inclusive payment_date range; both bounds null exports the full history. Ordered chronologically (payment_date, receipt_number). Online payments read as "Online Payments" (review fix, 2026-09-03).';
