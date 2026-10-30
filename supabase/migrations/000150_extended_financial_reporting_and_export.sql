-- S15-6 (Epic 11, Story 11.6): Extended financial reporting and export.
--
-- A tenant-wide payment ledger export (CSV + a branded PDF, both built
-- client-side and both fed by this one RPC's response - see the story's
-- own Scope Decision #7). Reads students/payment_categories via
-- security definer for the exact same reason get_payment_receipt_detail
-- (000056, forward-fixed 000057/000146) already had to: an Accountant
-- holds finance.reports.read but not records.student.read, so a direct
-- PostgREST embed of students would silently return null under RLS. This
-- mirrors that fix rather than rediscovering it - including the
-- coalesce(pc.name, 'Online Payment (Paystack)') pattern 000146 already
-- established for online-sourced rows (payment_category_id is null for
-- those).
--
-- Unlike get_payment_receipt_detail (which deliberately excludes
-- correction/refund rows - it's a single-payment receipt view), this
-- export includes every row: originals, corrections, and refunds
-- (Scope Decision #5, AC2's "including partial payments and refunds").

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
    coalesce(pc.name, case when p.source = 'online' then 'Online Payment (Paystack)' else null end),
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

comment on function public.export_tenant_payment_ledger is 'Tenant-wide payment ledger for CSV/PDF export (Story 11.6) - security definer, gated on finance.reports.read, mirroring get_payment_receipt_detail''s RLS-bypass pattern for students/payment_categories. Includes every payment row (originals, corrections, refunds), optionally bounded by an inclusive payment_date range; both bounds null exports the full history. Ordered chronologically (payment_date, receipt_number).';
