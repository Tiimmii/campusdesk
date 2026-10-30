-- Code review fixes for the three Platform platform revenue RPCs (000158,
-- 000159), reviewed 2026-09-04. Same signatures as before - plain
-- create or replace, no drop needed.
--
-- 1. Clamp net figures at 0 (greatest(...,0)). correct_payment has no
--    bound check against over-correcting past the original amount (unlike
--    refund_payment, which does) - an over-correction previously flowed
--    straight through into negative "platform revenue," uncapped.
-- 2. Tenant-scope the corrections-sum subquery (add c.tenant_id =
--    p.tenant_id). Defense-in-depth: the write path (correct_payment/
--    refund_payment) already only ever creates a same-tenant correction,
--    but this read path shouldn't rely on that alone.
-- 3. list_platform_revenue_by_tenant now filters t.deleted_at is null,
--    matching every other Platform tenant view - a soft-deleted school with
--    historical online payments no longer lingers in the breakdown forever.
-- 4. list_platform_revenue_payments now computes its corrections_total
--    once via a CTE (mirroring its sibling RPCs' own shape) instead of
--    the same correlated subquery three times per row.

create or replace function public.get_platform_revenue_summary(
  p_date_from date default null,
  p_date_to date default null
)
returns table (
  gross_base_amount numeric,
  net_base_amount numeric,
  net_commission_amount numeric,
  net_service_fee_amount numeric,
  payment_count integer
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
  with originals as (
    select
      p.id,
      p.amount,
      p.commission_amount,
      p.service_fee_amount,
      coalesce(
        (select sum(c.amount) from public.payments c where c.corrects_payment_id = p.id and c.tenant_id = p.tenant_id),
        0
      ) as corrections_total
    from public.payments p
    where p.source = 'online'
      and p.corrects_payment_id is null
      and (p_date_from is null or p.payment_date >= p_date_from)
      and (p_date_to is null or p.payment_date <= p_date_to)
  ),
  netted as (
    select
      o.amount as gross_amount,
      -- amount > 0 is a table-level check constraint on every original
      -- row (never 0), so this division is always safe. Clamped at 0 in
      -- case a correction ever over-corrects past the original amount.
      greatest(o.amount + o.corrections_total, 0) as net_amount,
      o.commission_amount * greatest(o.amount + o.corrections_total, 0) / o.amount as net_commission,
      o.service_fee_amount * greatest(o.amount + o.corrections_total, 0) / o.amount as net_service_fee
    from originals o
  )
  select
    coalesce(sum(gross_amount), 0),
    coalesce(sum(net_amount), 0),
    coalesce(sum(net_commission), 0),
    coalesce(sum(net_service_fee), 0),
    count(*)::integer
  from netted;
end;
$$;

comment on function public.get_platform_revenue_summary is 'Platform-wide net commission/service-fee revenue across every school (s15-support, 2026-09-03, review-fixed 2026-09-04) - Platform-only, online payments only, clamped at 0 against an over-correction, corrections subquery tenant-scoped.';

create or replace function public.list_platform_revenue_by_tenant(
  p_date_from date default null,
  p_date_to date default null
)
returns table (
  tenant_id uuid,
  tenant_display_name text,
  tenant_slug text,
  net_base_amount numeric,
  net_commission_amount numeric,
  net_service_fee_amount numeric,
  payment_count integer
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
  with originals as (
    select
      p.id,
      p.tenant_id,
      p.amount,
      p.commission_amount,
      p.service_fee_amount,
      coalesce(
        (select sum(c.amount) from public.payments c where c.corrects_payment_id = p.id and c.tenant_id = p.tenant_id),
        0
      ) as corrections_total
    from public.payments p
    where p.source = 'online'
      and p.corrects_payment_id is null
      and (p_date_from is null or p.payment_date >= p_date_from)
      and (p_date_to is null or p.payment_date <= p_date_to)
  ),
  netted as (
    select
      o.tenant_id,
      greatest(o.amount + o.corrections_total, 0) as net_amount,
      o.commission_amount * greatest(o.amount + o.corrections_total, 0) / o.amount as net_commission,
      o.service_fee_amount * greatest(o.amount + o.corrections_total, 0) / o.amount as net_service_fee
    from originals o
  )
  select
    n.tenant_id,
    t.display_name,
    t.slug,
    coalesce(sum(n.net_amount), 0),
    coalesce(sum(n.net_commission), 0),
    coalesce(sum(n.net_service_fee), 0),
    count(*)::integer
  from netted n
  join public.tenants t on t.id = n.tenant_id and t.deleted_at is null
  group by n.tenant_id, t.display_name, t.slug
  order by sum(n.net_commission) desc;
end;
$$;

comment on function public.list_platform_revenue_by_tenant is 'Per-school net commission/service-fee revenue breakdown (s15-support, 2026-09-03, review-fixed 2026-09-04), sorted by commission descending - same gate/netting/clamping as get_platform_revenue_summary, excludes soft-deleted tenants. A tenant with zero qualifying online payments in range is simply absent (inner-joined), not shown at 0.';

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
  with originals as (
    select
      p.id,
      p.receipt_number,
      p.payment_date,
      p.student_id,
      p.amount,
      p.commission_amount,
      p.service_fee_amount,
      coalesce(
        (select sum(c.amount) from public.payments c where c.corrects_payment_id = p.id and c.tenant_id = p.tenant_id),
        0
      ) as corrections_total
    from public.payments p
    where p.tenant_id = p_tenant_id
      and p.source = 'online'
      and p.corrects_payment_id is null
      and (p_date_from is null or p.payment_date >= p_date_from)
      and (p_date_to is null or p.payment_date <= p_date_to)
  )
  select
    o.receipt_number,
    o.payment_date,
    s.first_name,
    s.last_name,
    o.amount as gross_amount,
    greatest(o.amount + o.corrections_total, 0) as net_amount,
    o.commission_amount * greatest(o.amount + o.corrections_total, 0) / o.amount as net_commission_amount,
    o.service_fee_amount * greatest(o.amount + o.corrections_total, 0) / o.amount as net_service_fee_amount
  from originals o
  join public.students s on s.id = o.student_id and s.tenant_id = p_tenant_id
  order by o.payment_date, o.receipt_number;
end;
$$;

comment on function public.list_platform_revenue_payments is 'Payment-level revenue breakdown for one school (s15-support, 2026-09-04, review-fixed same day) - the drill-down from list_platform_revenue_by_tenant''s own per-tenant row. Same gate/netting/clamping posture, corrections_total now computed once via a CTE rather than three repeated correlated subqueries.';
