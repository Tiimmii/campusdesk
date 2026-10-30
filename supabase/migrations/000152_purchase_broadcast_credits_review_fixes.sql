-- S15-7 (Epic 11, Story 11.7) code-review fixes.
--
-- 000151 already pushed to remote before this review ran (this sprint's own
-- migration-immutability rule) - all fixes land here as a new migration,
-- not an edit to 000151.
--
-- Two independent review layers (Blind Hunter and the Acceptance Auditor)
-- flagged the same real, undisclosed deviation from Subtask 1.2's own
-- stated design: get_broadcast_credit_pricing() had no authorization check
-- at all - any authenticated user of any tenant (or none) could read the
-- platform-wide price, looser than the story's own "gated on broadcast_
-- credits.view OR platform_super_admin" instruction. Fixed below by giving the
-- function real tenant/platform context to check against, rather than
-- adding a genuine RLS policy on the table itself - this table is RPC-only
-- by design (mirrors payment_commission_settings' own posture, Story 11.2),
-- so the authorization boundary belongs in the function, not a policy.
--
-- Edge Case Hunter separately flagged two real, cheap gaps against the
-- Story 11.3 precedent this story mirrors throughout: no
-- record_*_authorization_url RPC (online_payment_transactions has one;
-- broadcast_credit_purchase_transactions' own authorization_url column was
-- never actually written to after the initial insert), and no upper bound
-- on the price itself (credits_amount has one, price_per_credit_naira did
-- not).

-- ---------------------------------------------------------------------------
-- get_broadcast_credit_pricing - now takes optional tenant context and
-- enforces a real authorization check, matching Subtask 1.2's own intent:
-- a tenant caller must hold broadcast_credits.view on an email_broadcasting-
-- active tenant; a caller with no tenant context (Platform's own pricing page)
-- must hold has_platform_role('platform_super_admin'). Postgres refuses
-- `create or replace` across an added-parameter signature change - drop
-- first (this sprint's own established convention, mirrors 000146's own
-- get_own_student_fee_summary forward-fix).
-- ---------------------------------------------------------------------------

drop function if exists public.get_broadcast_credit_pricing();

create or replace function public.get_broadcast_credit_pricing(
  p_tenant_id uuid default null,
  p_tenant_slug text default null
)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tenant public.tenants%rowtype;
begin
  if p_tenant_id is not null then
    select *
    into v_tenant
    from public.tenants t
    where t.id = p_tenant_id
      and t.slug = p_tenant_slug
      and t.tenant_type = 'school'
      and t.deleted_at is null;

    if v_tenant.id is null then
      raise exception 'BROADCAST_CREDIT_PRICING_TENANT_NOT_FOUND';
    end if;

    if not public.has_active_tenant_module(p_tenant_id, 'email_broadcasting') then
      raise exception 'BROADCAST_CREDIT_PRICING_MODULE_DISABLED';
    end if;

    if not public.has_tenant_permission(p_tenant_id, 'broadcast_credits.view') then
      raise exception 'BROADCAST_CREDIT_PRICING_FORBIDDEN';
    end if;
  else
    if not public.has_platform_role('platform_super_admin') then
      raise exception 'BROADCAST_CREDIT_PRICING_FORBIDDEN';
    end if;
  end if;

  return (
    select price_per_credit_naira
    from public.broadcast_credit_pricing
    where id = '00000000-0000-0000-0000-000000000001'::uuid
  );
end;
$$;

revoke all on function public.get_broadcast_credit_pricing(uuid, text) from public, anon;
grant execute on function public.get_broadcast_credit_pricing(uuid, text) to authenticated;

comment on function public.get_broadcast_credit_pricing is 'Reads the single platform-wide broadcast credit price, null if unconfigured (AC3). Review fix (Story 11.7): now requires either a real tenant context with broadcast_credits.view on an email_broadcasting-active tenant, or has_platform_role(''platform_super_admin'') - previously readable by any authenticated user regardless of tenant/permission.';

-- ---------------------------------------------------------------------------
-- set_broadcast_credit_pricing - review fix: an upper bound, matching
-- credits_amount's own 1,000,000 ceiling on the purchase side. A data-entry
-- typo (an extra zero) previously had no server-side guard until Paystack
-- itself rejected the resulting absurd total at checkout time.
-- ---------------------------------------------------------------------------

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

  if p_price_per_credit_naira is null or p_price_per_credit_naira <= 0 or p_price_per_credit_naira > 1000000 then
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
-- record_broadcast_credit_purchase_authorization_url - review fix: mirrors
-- record_online_payment_authorization_url (000146) exactly.
-- broadcast_credit_purchase_transactions.authorization_url was never
-- actually written after the initial insert, so an idempotency-key replay
-- would always see it null and needlessly re-call Paystack's /transaction/
-- initialize for an already-registered reference (which Paystack rejects).
-- Low practical impact today (the Server Action generates a fresh
-- idempotency key on every call, so a same-key replay never currently
-- happens from the UI), but this closes the gap for the RPC's own stated
-- contract and any future caller that does reuse a key.
-- ---------------------------------------------------------------------------

create or replace function public.record_broadcast_credit_purchase_authorization_url(
  p_transaction_id uuid,
  p_authorization_url text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_user_id uuid := auth.uid();
  v_txn public.broadcast_credit_purchase_transactions%rowtype;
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
  if v_txn.status <> 'initiated' then
    raise exception 'BROADCAST_CREDIT_PURCHASE_TRANSACTION_NOT_INITIATED';
  end if;

  update public.broadcast_credit_purchase_transactions
  set authorization_url = p_authorization_url
  where id = p_transaction_id;
end;
$$;

revoke all on function public.record_broadcast_credit_purchase_authorization_url(uuid, text) from public, anon, authenticated;
grant execute on function public.record_broadcast_credit_purchase_authorization_url(uuid, text) to authenticated;
