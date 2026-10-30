-- S10-4 (Epic 6, Story 6.4) forward fix.
--
-- 000056_finance_receipts_and_corrections.sql was edited in place after it
-- had already been pushed to the remote database once (during this
-- story's code review, which added get_payment_receipt_detail to fix a
-- real bug: the receipt page's embedded `students` query silently
-- returned nothing for the Accountant role, who lacks records.student.read).
-- Supabase CLI's migration tracking only records whether a migration
-- FILENAME has been applied, not whether its content changed since - so
-- `supabase db push` reported "up to date" while the remote database never
-- received get_payment_receipt_detail at all (confirmed live via
-- `supabase db query --linked`: only record_payment/correct_payment
-- exist, get_payment_receipt_detail does not).
--
-- Mirrors 000053/000055's identical "forward hardening migration protects
-- an already-applied database" precedent: once a migration may have
-- touched a real database, it must never be edited again - corrections go
-- in a new migration. This file re-applies get_payment_receipt_detail's
-- exact current, correct definition from 000056 verbatim; every statement
-- here is idempotent (create or replace function, revoke/grant), so it is
-- safe to run regardless of which partial state the remote database is
-- actually in.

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
    pc.name
  from public.payments p
  join public.students s on s.id = p.student_id and s.tenant_id = p.tenant_id
  join public.payment_categories pc on pc.id = p.payment_category_id and pc.tenant_id = p.tenant_id
  where p.id = p_payment_id
    and p.tenant_id = p_tenant_id
    and p.corrects_payment_id is null;
end;
$$;

revoke all on function public.get_payment_receipt_detail(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.get_payment_receipt_detail(uuid, text, uuid) to authenticated;

comment on function public.get_payment_receipt_detail is 'Reads a single original payment plus student/category context for the receipt page, bypassing students/payment_categories RLS via security definer so an Accountant (who lacks records.student.read) can still view receipts (Story 6.4 code-review fix).';
