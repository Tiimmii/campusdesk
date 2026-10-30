-- S15-7 (Epic 11, Story 11.7): Purchase broadcast credits online.
--
-- Structurally mirrors 000146_online_fee_payments.sql (initiate/confirm,
-- idempotency-key-first, ownership-verified Edge Function reads,
-- service_role-only webhook confirmation) but adapted for a fundamentally
-- different shape: a School Administrator (not a payer) buys credits for
-- their own tenant (not a student), the charge is unsplit and settles
-- 100% to CampusDesk (not a school subaccount split), and the resulting write
-- is a 'grant' row on the pre-existing broadcast_credit_ledger (000137),
-- never a public.payments row - a different financial domain entirely.
-- See this story's own file for the ten scope decisions this migration
-- implements; not re-derived here.
--
-- New table `broadcast_credit_purchase_transactions` is deliberately
-- parallel to `online_payment_transactions`, not an extension of it -
-- that table's student_id not null/fee_category_id/commission columns
-- don't fit a no-student, no-split purchase without invasive constraint
-- loosening on an already-pushed, heavily-tested table.
--
-- New table `broadcast_credit_pricing` is a genuine platform-wide
-- singleton (no tenant_id) - CampusDesk sets one credit price for the whole
-- platform, schools don't negotiate their own. A fixed well-known id plus
-- `on conflict (id) do update` in set_broadcast_credit_pricing keeps it a
-- real singleton without a second table just to enforce that. Unlike
-- payment_commission_settings' inert 0/0/0 default (Story 11.2), an
-- unconfigured price must reject purchases outright rather than default to
-- 0 - a 0 price would mean free credits, a real bug, not a safe inert
-- default. Table access is fully revoked (mirrors
-- payment_commission_settings' own posture) - reads go through
-- get_broadcast_credit_pricing(), writes through
-- set_broadcast_credit_pricing().

-- ---------------------------------------------------------------------------
-- Permission: broadcast_credits.purchase
--
-- Distinct from the existing read-only broadcast_credits.view (000137) -
-- purchasing is a real financial write action, mirrors
-- finance.subaccount.manage's narrow single-role shape. school_administrator
-- only - deliberately not ict_administrator (no support/troubleshooting use
-- case for spending a school's money) and not accountant (matches this
-- platform's existing pattern of keeping Paystack-subaccount-adjacent
-- financial actions School-Administrator-only).
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('broadcast_credits.purchase', 'email_broadcasting', 'broadcast_credits', 'purchase', 'Purchase broadcast credits online via Paystack for this school tenant.', 'critical')
)
insert into public.permissions (code, module_id, area, action, description, sensitivity)
select pr.code, m.id, pr.area, pr.action, pr.description, pr.sensitivity
from permission_rows pr
join public.modules m on m.slug = pr.module_slug
on conflict (code) do update
set module_id = excluded.module_id,
    area = excluded.area,
    action = excluded.action,
    description = excluded.description,
    sensitivity = excluded.sensitivity,
    updated_at = now();

with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'broadcast_credits.purchase', true)
)
insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select rt.id, p.id, true, mr.locked
from mapping_rows mr
join public.role_templates rt on rt.slug = mr.role_slug
join public.permissions p on p.code = mr.permission_code
on conflict (role_template_id, permission_id) do update
set granted = excluded.granted,
    locked = excluded.locked,
    updated_at = now();

-- ---------------------------------------------------------------------------
-- broadcast_credit_pricing (platform-wide singleton)
-- ---------------------------------------------------------------------------

create table public.broadcast_credit_pricing (
  id uuid primary key default '00000000-0000-0000-0000-000000000001'::uuid
    check (id = '00000000-0000-0000-0000-000000000001'::uuid),
  price_per_credit_naira numeric not null check (price_per_credit_naira > 0),
  updated_by_profile_id uuid references public.user_profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.broadcast_credit_pricing enable row level security;
revoke all on public.broadcast_credit_pricing from public, anon, authenticated;

comment on table public.broadcast_credit_pricing is 'Single global row (Platform-set price per broadcast credit, Story 11.7) - not per-tenant. No row means "not yet configured"; purchases must reject outright rather than default to 0. No direct table access; see get_broadcast_credit_pricing/set_broadcast_credit_pricing.';

-- No auth.uid() gate beyond "a real, active profile" - a flat platform-wide
-- price is not competitively sensitive per-tenant data (unlike commission
-- percentages), and every School Administrator needs to see it before
-- purchasing (Task 4's dialog). security definer bypasses the table's own
-- revoke-all above. Returns null (no rows) when unconfigured - AC3's own
-- "not yet configured" state is a real, expected condition, not an edge
-- case to special-case away.
create or replace function public.get_broadcast_credit_pricing()
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select price_per_credit_naira
  from public.broadcast_credit_pricing
  where id = '00000000-0000-0000-0000-000000000001'::uuid
$$;

revoke all on function public.get_broadcast_credit_pricing() from public, anon;
grant execute on function public.get_broadcast_credit_pricing() to authenticated;

-- Platform-only, mirrors grant_broadcast_credits' exact platform-actor
-- authorization shape (000137) - this is a platform-wide setting, not
-- tenant-scoped, so resolve_finance_actor (tenant-permission-based) is the
-- wrong tool here, same reasoning Task 2's purchase RPC applies.
create or replace function public.set_broadcast_credit_pricing(
  p_price_per_credit_naira numeric
)
returns table (price_per_credit_naira numeric, updated_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_profile_id uuid;
  v_actor_auth_user_id uuid := auth.uid();
  v_platform_membership_id uuid;
  v_module_id uuid;
  v_row public.broadcast_credit_pricing%rowtype;
begin
  if not public.has_platform_role('platform_super_admin') then
    raise exception 'BROADCAST_CREDIT_PRICING_SET_FORBIDDEN';
  end if;

  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'BROADCAST_CREDIT_PRICING_SET_PROFILE_REQUIRED';
  end if;

  select m.id
  into v_platform_membership_id
  from public.memberships m
  join public.role_templates rt on rt.id = m.role_template_id
  join public.tenants t on t.id = m.tenant_id
  where m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
    and rt.slug = 'platform_super_admin'
    and t.tenant_type = 'platform'
    and t.status = 'active'
    and t.deleted_at is null
  limit 1;

  if v_platform_membership_id is null then
    raise exception 'BROADCAST_CREDIT_PRICING_SET_FORBIDDEN';
  end if;

  if p_price_per_credit_naira is null or p_price_per_credit_naira <= 0 then
    raise exception 'BROADCAST_CREDIT_PRICING_SET_INVALID_PRICE';
  end if;

  select m.id into v_module_id from public.modules m where m.slug = 'platform' and m.is_active = true;
  if v_module_id is null then
    raise exception 'BROADCAST_CREDIT_PRICING_SET_AUDIT_MODULE_NOT_FOUND';
  end if;

  insert into public.broadcast_credit_pricing (id, price_per_credit_naira, updated_by_profile_id, updated_at)
  values ('00000000-0000-0000-0000-000000000001'::uuid, p_price_per_credit_naira, v_actor_profile_id, now())
  on conflict (id) do update
  set price_per_credit_naira = excluded.price_per_credit_naira,
      updated_by_profile_id = excluded.updated_by_profile_id,
      updated_at = excluded.updated_at
  returning * into v_row;

  -- tenant_id is deliberately null - this is a platform-wide configuration
  -- change with no single target tenant, unlike grant_broadcast_credits'
  -- per-school audit event. audit_events.tenant_id is nullable for exactly
  -- this kind of platform-scoped action.
  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    null, v_actor_profile_id, v_actor_auth_user_id, v_platform_membership_id, v_module_id,
    'broadcast_credits.pricing_updated', 'broadcast_credit_pricing', v_row.id, 'success', 'server_action',
    jsonb_build_object('pricePerCreditNaira', p_price_per_credit_naira),
    jsonb_build_object('description', 'Broadcast credit price was updated by Platform.')
  );

  return query select v_row.price_per_credit_naira, v_row.updated_at;
end;
$$;

revoke all on function public.set_broadcast_credit_pricing(numeric) from public, anon, authenticated;
grant execute on function public.set_broadcast_credit_pricing(numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- broadcast_credit_purchase_transactions
--
-- Pre-confirmation lifecycle of a credit-purchase Paystack checkout,
-- mirroring online_payment_transactions' proven shape (000146) but
-- purpose-built - no student_id/fee_category_id/commission columns, since
-- none of that applies to a tenant-initiated, unsplit purchase.
-- ---------------------------------------------------------------------------

create table public.broadcast_credit_purchase_transactions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  initiated_by_profile_id uuid not null references public.user_profiles(id),
  initiated_by_auth_user_id uuid not null,
  credits_amount integer not null check (credits_amount > 0),
  -- Snapshotted at initiation, not just a reference to the (mutable)
  -- pricing row - Story 11.2's own established reasoning for why
  -- payments/online_payment_transactions store the computed amount: a
  -- later price change must never retroactively change what an in-flight
  -- or historical purchase actually cost.
  price_per_credit_naira numeric not null check (price_per_credit_naira > 0),
  total_amount numeric not null check (total_amount > 0),
  paystack_reference text not null,
  authorization_url text,
  status text not null default 'initiated' check (status in ('initiated', 'confirmed', 'failed')),
  failure_reason text,
  ledger_entry_id uuid references public.broadcast_credit_ledger(id),
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  confirmed_at timestamptz,
  constraint broadcast_credit_purchase_transactions_tenant_reference unique (tenant_id, paystack_reference),
  constraint broadcast_credit_purchase_transactions_tenant_idempotency_key unique (tenant_id, idempotency_key)
);

create index idx_broadcast_credit_purchase_transactions_tenant on public.broadcast_credit_purchase_transactions (tenant_id, created_at desc);
create index idx_broadcast_credit_purchase_transactions_initiator on public.broadcast_credit_purchase_transactions (initiated_by_auth_user_id);

create trigger broadcast_credit_purchase_transactions_set_updated_at
before update on public.broadcast_credit_purchase_transactions
for each row execute function public.set_updated_at();

alter table public.broadcast_credit_purchase_transactions enable row level security;

-- Own-initiated-only, mirrors online_payment_transactions_select_own
-- exactly (000146).
create policy broadcast_credit_purchase_transactions_select_own
on public.broadcast_credit_purchase_transactions for select to authenticated
using (initiated_by_auth_user_id = auth.uid());

revoke all on public.broadcast_credit_purchase_transactions from public, anon, authenticated;
grant select on public.broadcast_credit_purchase_transactions to authenticated;

comment on table public.broadcast_credit_purchase_transactions is 'Pre-confirmation lifecycle of a broadcast-credit-purchase Paystack checkout (Story 11.7) - initiated/confirmed/failed. Confirmed rows get a real broadcast_credit_ledger grant row via confirm_broadcast_credit_purchase; unconfirmed/failed rows never affect the ledger.';

-- ---------------------------------------------------------------------------
-- initiate_broadcast_credit_purchase
--
-- Tenant-permission-gated (has_tenant_permission ... 'broadcast_credits.
-- purchase'), NOT resolve_finance_actor - purchasing credits is an
-- email_broadcasting-domain action, not a Finance-module one, and NOT the
-- self-service payer auth chain initiate_online_payment uses either - the
-- caller here is acting on behalf of their own tenant, not paying as an
-- individual.
-- ---------------------------------------------------------------------------

create or replace function public.initiate_broadcast_credit_purchase(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_credits_amount integer,
  p_idempotency_key uuid
)
returns table (
  transaction_id uuid,
  paystack_reference text,
  credits_amount integer,
  total_amount numeric,
  payer_email text,
  status text,
  authorization_url text
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_auth_user_id uuid := auth.uid();
  v_profile_id uuid;
  v_payer_email text;
  v_tenant public.tenants%rowtype;
  v_existing record;
  v_price numeric;
  v_reference text;
  v_total_amount numeric;
  v_transaction_id uuid;
begin
  if v_auth_user_id is null then
    raise exception 'BROADCAST_CREDIT_PURCHASE_AUTH_REQUIRED';
  end if;

  select up.id, up.email
  into v_profile_id, v_payer_email
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'BROADCAST_CREDIT_PURCHASE_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'BROADCAST_CREDIT_PURCHASE_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'BROADCAST_CREDIT_PURCHASE_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'email_broadcasting') then
    raise exception 'BROADCAST_CREDIT_PURCHASE_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'broadcast_credits.purchase') then
    raise exception 'BROADCAST_CREDIT_PURCHASE_FORBIDDEN';
  end if;

  -- Idempotency-key-first, mirroring initiate_online_payment's exact shape
  -- (000146) - compares credits_amount on replay, not base_amount.
  select bcpt.id, bcpt.credits_amount, bcpt.paystack_reference,
         bcpt.total_amount, bcpt.status, bcpt.authorization_url
    into v_existing
  from public.broadcast_credit_purchase_transactions bcpt
  where bcpt.tenant_id = p_tenant_id and bcpt.idempotency_key = p_idempotency_key;

  if v_existing.id is not null then
    if v_existing.credits_amount is distinct from p_credits_amount then
      raise exception 'BROADCAST_CREDIT_PURCHASE_IDEMPOTENCY_KEY_REUSED';
    end if;

    return query select
      v_existing.id, v_existing.paystack_reference, v_existing.credits_amount,
      v_existing.total_amount, v_payer_email, v_existing.status, v_existing.authorization_url;
    return;
  end if;

  -- Reused as a blanket, one-time Paystack-KYC gate (Scope Decision #5) -
  -- this subaccount is never actually charged against (Scope Decision #4),
  -- but epics.md's own AC lists it as a Given clause for this story.
  if not exists (
    select 1 from public.payment_subaccounts ps
    where ps.tenant_id = p_tenant_id and ps.verification_status = 'verified'
  ) then
    raise exception 'BROADCAST_CREDIT_PURCHASE_SUBACCOUNT_NOT_VERIFIED';
  end if;

  select price_per_credit_naira into v_price
  from public.broadcast_credit_pricing
  where id = '00000000-0000-0000-0000-000000000001'::uuid;

  -- AC3: never silently treated as free.
  if v_price is null then
    raise exception 'BROADCAST_CREDIT_PURCHASE_PRICING_NOT_CONFIGURED';
  end if;

  -- Upper bound matches broadcast_credit_ledger's own
  -- broadcast_credit_ledger_grant_amount_bounded constraint (000137) - a
  -- purchase that exceeded it would charge the payer via Paystack and then
  -- fail confirm_broadcast_credit_purchase's own ledger insert, leaving the
  -- transaction stuck 'initiated' forever despite real money changing
  -- hands. Rejected here instead, before Paystack is ever involved.
  if p_credits_amount is null or p_credits_amount <= 0 or p_credits_amount > 1000000 then
    raise exception 'BROADCAST_CREDIT_PURCHASE_INVALID_AMOUNT';
  end if;

  v_total_amount := p_credits_amount * v_price;
  v_reference := 'amc_' || replace(gen_random_uuid()::text, '-', '');

  begin
    insert into public.broadcast_credit_purchase_transactions (
      tenant_id, initiated_by_profile_id, initiated_by_auth_user_id,
      credits_amount, price_per_credit_naira, total_amount,
      paystack_reference, idempotency_key
    ) values (
      p_tenant_id, v_profile_id, v_auth_user_id,
      p_credits_amount, v_price, v_total_amount,
      v_reference, p_idempotency_key
    ) returning id into v_transaction_id;
  exception
    when unique_violation then
      -- Genuine concurrent double-submit with the same idempotency key -
      -- mirrors initiate_online_payment's own handler exactly.
      select bcpt.id into v_transaction_id
      from public.broadcast_credit_purchase_transactions bcpt
      where bcpt.tenant_id = p_tenant_id and bcpt.idempotency_key = p_idempotency_key;
  end;

  return query select
    v_transaction_id, v_reference, p_credits_amount, v_total_amount,
    v_payer_email, 'initiated'::text, null::text;
end;
$$;

revoke all on function public.initiate_broadcast_credit_purchase(uuid, text, integer, uuid) from public, anon, authenticated;
grant execute on function public.initiate_broadcast_credit_purchase(uuid, text, integer, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- get_broadcast_credit_purchase_transaction_status
--
-- Self-service, ownership-checked status read, mirroring
-- get_online_payment_transaction_status's exact shape (000146) - the sole
-- authoritative source of amounts/identity the paystack Edge Function's new
-- actions (Task 3) use instead of trusting client-forwarded request-body
-- fields.
-- ---------------------------------------------------------------------------

create or replace function public.get_broadcast_credit_purchase_transaction_status(
  p_transaction_id uuid
)
returns table (
  status text,
  ledger_entry_id uuid,
  paystack_reference text,
  authorization_url text,
  total_amount numeric,
  payer_email text,
  credits_amount integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_user_id uuid := auth.uid();
  v_txn public.broadcast_credit_purchase_transactions%rowtype;
  v_payer_email text;
begin
  select * into v_txn
  from public.broadcast_credit_purchase_transactions
  where id = p_transaction_id;

  if v_txn.id is null then
    raise exception 'BROADCAST_CREDIT_PURCHASE_TRANSACTION_NOT_FOUND';
  end if;
  if v_txn.initiated_by_auth_user_id is distinct from v_auth_user_id then
    raise exception 'BROADCAST_CREDIT_PURCHASE_FORBIDDEN';
  end if;

  select up.email into v_payer_email
  from public.user_profiles up
  where up.id = v_txn.initiated_by_profile_id;

  return query select
    v_txn.status, v_txn.ledger_entry_id, v_txn.paystack_reference, v_txn.authorization_url,
    v_txn.total_amount, v_payer_email, v_txn.credits_amount;
end;
$$;

revoke all on function public.get_broadcast_credit_purchase_transaction_status(uuid) from public, anon, authenticated;
grant execute on function public.get_broadcast_credit_purchase_transaction_status(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- confirm_broadcast_credit_purchase
--
-- security definer, service_role ONLY - mirrors confirm_online_payment's
-- exact atomic check-and-apply shape (000146): row-locks the transaction
-- first (a retried/duplicate delivery is a pure no-op), anything other than
-- the literal 'success' status marks the transaction failed without ever
-- touching the ledger (AC2).
-- ---------------------------------------------------------------------------

create or replace function public.confirm_broadcast_credit_purchase(
  p_paystack_reference text,
  p_paystack_status text,
  p_gateway_response jsonb default null
)
returns table (
  ledger_entry_id uuid,
  already_processed boolean
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_txn public.broadcast_credit_purchase_transactions%rowtype;
  v_ledger_entry_id uuid;
  v_module_id uuid;
begin
  select * into v_txn
  from public.broadcast_credit_purchase_transactions
  where paystack_reference = p_paystack_reference
  for update;

  if v_txn.id is null then
    raise exception 'BROADCAST_CREDIT_PURCHASE_TRANSACTION_NOT_FOUND';
  end if;

  if v_txn.status = 'confirmed' then
    return query select v_txn.ledger_entry_id, true;
    return;
  end if;

  if p_paystack_status is distinct from 'success' then
    update public.broadcast_credit_purchase_transactions
    set status = 'failed', failure_reason = coalesce(p_paystack_status, 'unknown')
    where id = v_txn.id;

    return query select null::uuid, false;
    return;
  end if;

  -- Defense-in-depth cross-check, mirrors confirm_online_payment's own
  -- (000146/000148) - only checked when the gateway response actually
  -- carries an amount field, never invented or assumed.
  if p_gateway_response is not null and p_gateway_response ? 'amount' then
    if (p_gateway_response->>'amount')::numeric is distinct from round(v_txn.total_amount * 100) then
      update public.broadcast_credit_purchase_transactions
      set status = 'failed', failure_reason = 'amount_mismatch'
      where id = v_txn.id;

      return query select null::uuid, false;
      return;
    end if;
  end if;

  begin
    insert into public.broadcast_credit_ledger (
      tenant_id, entry_type, amount, granted_by_profile_id, note, idempotency_key
    ) values (
      v_txn.tenant_id, 'grant', v_txn.credits_amount, v_txn.initiated_by_profile_id, 'Purchased online', v_txn.id
    ) returning id into v_ledger_entry_id;
  exception
    when unique_violation then
      -- A genuine concurrent double-confirm - the other call already won;
      -- re-select and return its id as a safe no-op, mirroring
      -- confirm_online_payment's own handler.
      select id into v_ledger_entry_id
      from public.broadcast_credit_ledger
      where tenant_id = v_txn.tenant_id and idempotency_key = v_txn.id;
  end;

  update public.broadcast_credit_purchase_transactions
  set status = 'confirmed', ledger_entry_id = v_ledger_entry_id, confirmed_at = now()
  where id = v_txn.id;

  select m.id into v_module_id from public.modules m where m.slug = 'email_broadcasting' and m.is_active = true;

  -- Distinct action name from grant_broadcast_credits' own
  -- 'broadcast_credits.granted' (000137) - a reviewer must be able to tell
  -- an Platform manual grant apart from a self-service purchase in the audit
  -- log.
  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    v_txn.tenant_id, null, v_txn.initiated_by_auth_user_id, null, v_module_id,
    'broadcast_credits.purchased', 'broadcast_credit_ledger', v_ledger_entry_id, 'success', 'paystack_webhook',
    jsonb_build_object(
      'credits_amount', v_txn.credits_amount,
      'total_amount', v_txn.total_amount,
      'provider_reference', p_paystack_reference
    ),
    jsonb_build_object('description', 'Broadcast credits were purchased online and confirmed via the Paystack webhook.', 'gatewayResponse', p_gateway_response)
  );

  return query select v_ledger_entry_id, false;
end;
$$;

revoke all on function public.confirm_broadcast_credit_purchase(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.confirm_broadcast_credit_purchase(text, text, jsonb) to service_role;
