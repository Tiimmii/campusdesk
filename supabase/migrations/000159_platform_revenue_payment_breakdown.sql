-- Platform platform revenue visibility - payment-level breakdown (live
-- feedback, 2026-09-04, after the user manually verified list_platform_
-- revenue_by_tenant's totals against the raw payments and asked to see
-- that same receipt-by-receipt breakdown in the UI, not just totals).
--
-- Scoped to ONE tenant at a time (p_tenant_id required, not optional) -
-- this is the drill-down from a single row of list_platform_revenue_by_
-- tenant, not a second platform-wide view. Same online-only, same-netting-
-- formula posture as the other two RPCs in 000158 - read that migration's
-- own header comment for why.

create or replace function public.list_platform_revenue_payments(
  p_tenant_id uuid,
  p_date_from date default null,
  p_date_to date default null
)
returns table (
  receipt_number bigint,
  payment_date date,
  student_first_name text,
  student_last_name text,
  gross_amount numeric,
  net_amount numeric,
  net_commission_amount numeric,
  net_service_fee_amount numeric
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_platform_role('platform_super_admin') then
    raise exception 'PLATFORM_REVENUE_FORBIDDEN';
  end if;

  return query
  select
    p.receipt_number,
    p.payment_date,
    s.first_name,
    s.last_name,
    p.amount as gross_amount,
    p.amount + coalesce(
      (select sum(c.amount) from public.payments c where c.corrects_payment_id = p.id),
      0
    ) as net_amount,
    -- amount > 0 is a table-level check constraint on every original row
    -- (never 0), so this division is always safe.
    p.commission_amount * (
      p.amount + coalesce((select sum(c.amount) from public.payments c where c.corrects_payment_id = p.id), 0)
    ) / p.amount as net_commission_amount,
    p.service_fee_amount * (
      p.amount + coalesce((select sum(c.amount) from public.payments c where c.corrects_payment_id = p.id), 0)
    ) / p.amount as net_service_fee_amount
  from public.payments p
  join public.students s on s.id = p.student_id and s.tenant_id = p.tenant_id
  where p.tenant_id = p_tenant_id
    and p.source = 'online'
    and p.corrects_payment_id is null
    and (p_date_from is null or p.payment_date >= p_date_from)
    and (p_date_to is null or p.payment_date <= p_date_to)
  order by p.payment_date, p.receipt_number;
end;
$$;

revoke all on function public.list_platform_revenue_payments(uuid, date, date) from public, anon, authenticated;
grant execute on function public.list_platform_revenue_payments(uuid, date, date) to authenticated;

comment on function public.list_platform_revenue_payments is 'Payment-level revenue breakdown for one school (live feedback, 2026-09-04) - the drill-down from list_platform_revenue_by_tenant''s own per-tenant row. Same gate/netting/online-only posture as 000158''s two RPCs.';
