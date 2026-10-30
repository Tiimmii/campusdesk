-- Platform platform revenue visibility (s15-support, scoped directly from a
-- live conversation on 2026-09-03 - no Epic/FR number, see the story file's
-- own header for why).
--
-- Scoped to ONLINE payments only (source = 'online') - manual payments
-- generate zero revenue for CampusDesk (no Paystack split, no commission at
-- all, the school just collects cash/bank-transfer directly), so including
-- them in a REVENUE view would misleadingly inflate "payment volume" with
-- money CampusDesk never touched or earned from. This narrows the story's own
-- "total payment volume" AC language to what's actually meaningful here.
--
-- Refund netting (see the story's own "Refund netting" section, and the
-- root cause it documents): a correction/refund row against an online
-- payment never sets its own commission_amount/service_fee_amount (they
-- default to 0) - only the original row carries those. So the amount
-- actually kept is computed by scaling the original's commission/service
-- fee by how much of the original amount is still standing after every
-- correction against it, regardless of the correction's own payment_date -
-- a refund always reduces its ORIGINAL payment's attributed period, not
-- the period the refund itself happened in. This is a deliberate
-- "current state, attributed to the original period" view.

-- ---------------------------------------------------------------------------
-- get_platform_revenue_summary - platform-wide total, Platform-only.
-- ---------------------------------------------------------------------------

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
        (select sum(c.amount) from public.payments c where c.corrects_payment_id = p.id),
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
      o.amount + o.corrections_total as net_amount,
      -- amount > 0 is a table-level check constraint on every original
      -- row (never 0), so this division is always safe.
      o.commission_amount * (o.amount + o.corrections_total) / o.amount as net_commission,
      o.service_fee_amount * (o.amount + o.corrections_total) / o.amount as net_service_fee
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

revoke all on function public.get_platform_revenue_summary(date, date) from public, anon, authenticated;
grant execute on function public.get_platform_revenue_summary(date, date) to authenticated;

comment on function public.get_platform_revenue_summary is 'Platform-wide net commission/service-fee revenue across every school (s15-support, 2026-09-03) - Platform-only (has_platform_role(''platform_super_admin'')), online payments only. Refund/correction rows are netted against their original payment regardless of the correction''s own payment_date - see this migration''s header comment.';

-- ---------------------------------------------------------------------------
-- list_platform_revenue_by_tenant - per-school drill-down, same gate/netting.
-- ---------------------------------------------------------------------------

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
        (select sum(c.amount) from public.payments c where c.corrects_payment_id = p.id),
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
      o.amount + o.corrections_total as net_amount,
      o.commission_amount * (o.amount + o.corrections_total) / o.amount as net_commission,
      o.service_fee_amount * (o.amount + o.corrections_total) / o.amount as net_service_fee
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
  join public.tenants t on t.id = n.tenant_id
  group by n.tenant_id, t.display_name, t.slug
  order by sum(n.net_commission) desc;
end;
$$;

revoke all on function public.list_platform_revenue_by_tenant(date, date) from public, anon, authenticated;
grant execute on function public.list_platform_revenue_by_tenant(date, date) to authenticated;

comment on function public.list_platform_revenue_by_tenant is 'Per-school net commission/service-fee revenue breakdown (s15-support, 2026-09-03), sorted by commission descending - same gate/netting as get_platform_revenue_summary. A tenant with zero qualifying online payments in range is simply absent (inner-joined), not shown at 0.';
