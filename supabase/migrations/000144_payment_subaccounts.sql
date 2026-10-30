-- S15-1 (Epic 11, Story 11.1): Subaccount onboarding and verification.
--
-- First schema for the Paystack integration (Epic 11). `payment_subaccounts`
-- is a genuine two-phase state machine (pending -> verified/failed, see the
-- story's Scope Decision #3) - `initiate_payment_subaccount` creates the
-- 'pending' row before Paystack is ever called, `finalize_payment_subaccount`
-- updates it once the Server Action's Edge Function call chain resolves.
--
-- RLS design note: the story asks for "a separate, narrower policy" so a
-- Parent/Student (AC3) can read verification_status without seeing bank
-- account details. A second row-level SELECT policy on the same table
-- cannot achieve that on its own - Postgres RLS is row-scoped, not
-- column-scoped, and this codebase uses a single shared `authenticated`
-- Postgres role for every app user, so any column grant given to that role
-- would apply uniformly to every row a payer can see via either policy,
-- including bank details. The only correct way to expose a narrower slice of
-- the same row to a different audience under one shared role is a separate
-- read path that decides what to return - get_payment_subaccount_status
-- below, mirroring resolve_finance_actor/list_student_fee_balances' own
-- "the RPC is the real boundary" precedent rather than a leaky RLS+column
-- grant combination.

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('finance.subaccount.manage', 'finance', 'subaccount', 'manage', 'Set up and manage the tenant''s Paystack subaccount (bank account details).', 'critical')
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

-- school_administrator only - deliberately not ict_administrator, unlike
-- student-records-adjacent permissions. There is no support/troubleshooting
-- use case for touching a school's own bank settlement details.
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'finance.subaccount.manage', true)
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
-- payment_subaccounts
-- ---------------------------------------------------------------------------

create table public.payment_subaccounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null unique references public.tenants(id) on delete cascade,
  business_name text not null,
  settlement_bank_code text not null,
  settlement_bank_name text not null,
  account_number text not null,
  account_name text,
  subaccount_code text,
  percentage_charge numeric not null check (percentage_charge >= 0 and percentage_charge <= 100),
  verification_status text not null default 'pending' check (verification_status in ('pending', 'verified', 'failed')),
  verification_error text,
  -- Code review fix: set true only when a 'failed' outcome came from the
  -- Paystack call itself being unreachable/unconfirmed (network failure,
  -- Edge Function down) rather than a definite Paystack-reported rejection.
  -- initiate_payment_subaccount's retry path refuses to silently reset a
  -- row in this state - Paystack may have actually created a subaccount for
  -- the prior attempt, and there is no documented Paystack idempotency-key
  -- parameter on Create Subaccount to make a blind retry provably safe.
  verification_outcome_unknown boolean not null default false,
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger payment_subaccounts_set_updated_at
before update on public.payment_subaccounts
for each row execute function public.set_updated_at();

alter table public.payment_subaccounts enable row level security;

-- Staff-facing read: full row, gated on the module being active and the
-- actor holding finance.subaccount.manage - matches fee_categories/payments'
-- exact select-policy shape (000051/000054).
create policy payment_subaccounts_select_staff
on public.payment_subaccounts for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'finance')
  and public.has_tenant_permission(tenant_id, 'finance.subaccount.manage')
);

revoke all on public.payment_subaccounts from public, anon, authenticated;
grant select on public.payment_subaccounts to authenticated;

comment on table public.payment_subaccounts is 'Tenant-owned Paystack subaccount onboarding/verification state - one per tenant. Bank account details are staff-only; see get_payment_subaccount_status for the payer-facing narrow read.';

-- ---------------------------------------------------------------------------
-- initiate_payment_subaccount
--
-- security definer, gated via resolve_finance_actor(..., 'finance.subaccount.
-- manage') - a real authenticated actor, same posture as record_payment.
-- resolve_finance_actor's existing membership+permission requirement already
-- rejects an Platform platform actor (no school tenant membership row exists
-- for them) with FINANCE_FORBIDDEN, matching every other Finance RPC's
-- posture - no separate explicit platform-actor check is needed here.
--
-- Idempotent on (tenant_id, idempotency_key): an exact key replay is a safe
-- no-op (mirrors record_payment, 000054). A resubmission with a *different*
-- key against an existing non-verified row (status 'pending' or 'failed')
-- updates that same row back to 'pending' rather than erroring on the
-- table's own unique(tenant_id) - covers both the explicit "retry after
-- failed" case and a stuck 'pending' row (e.g. the Edge Function call never
-- reached finalize_payment_subaccount) rather than leaving either
-- permanently unrecoverable. An existing 'verified' row rejects outright -
-- re-onboarding an already-verified school is out of this story's scope.
-- ---------------------------------------------------------------------------

create or replace function public.initiate_payment_subaccount(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_idempotency_key uuid,
  p_business_name text,
  p_settlement_bank_code text,
  p_settlement_bank_name text,
  p_account_number text,
  p_percentage_charge numeric
)
returns table (subaccount_id uuid, status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.payment_subaccounts%rowtype;
  v_business_name text := nullif(trim(p_business_name), '');
  v_settlement_bank_code text := nullif(trim(p_settlement_bank_code), '');
  v_settlement_bank_name text := nullif(trim(p_settlement_bank_name), '');
  v_account_number text := nullif(trim(p_account_number), '');
  v_subaccount_id uuid;
  v_status text;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.subaccount.manage');

  select * into v_existing
  from public.payment_subaccounts ps
  where ps.tenant_id = p_tenant_id
  for update;

  if v_existing.id is not null and v_existing.idempotency_key = p_idempotency_key then
    return query select v_existing.id, v_existing.verification_status;
    return;
  end if;

  if v_existing.id is not null and v_existing.verification_status = 'verified' then
    raise exception 'PAYMENT_SUBACCOUNT_ALREADY_VERIFIED';
  end if;

  -- Code review fix: a row left 'failed' with an unknown outcome (Paystack
  -- may or may not have actually created a subaccount for the prior
  -- attempt) must not be silently reset to 'pending' by an ordinary retry -
  -- that risks creating a second, real Paystack subaccount for the same
  -- tenant. Force a manual-review path instead of an automatic retry.
  if v_existing.id is not null and v_existing.verification_outcome_unknown then
    raise exception 'PAYMENT_SUBACCOUNT_OUTCOME_UNKNOWN_MANUAL_REVIEW_REQUIRED';
  end if;

  if v_business_name is null then
    raise exception 'PAYMENT_SUBACCOUNT_BUSINESS_NAME_REQUIRED';
  end if;
  if v_settlement_bank_code is null or v_settlement_bank_name is null then
    raise exception 'PAYMENT_SUBACCOUNT_INVALID_BANK';
  end if;
  -- Code review fix: re-validate the 10-digit NUBAN format server-side, not
  -- just null/blank-check it - the RPC is the real boundary, matching this
  -- story's own stated principle, not just the client Zod schema.
  if v_account_number is null or v_account_number !~ '^\d{10}$' then
    raise exception 'PAYMENT_SUBACCOUNT_INVALID_ACCOUNT_NUMBER';
  end if;
  if p_percentage_charge is null or p_percentage_charge < 0 or p_percentage_charge > 100 then
    raise exception 'PAYMENT_SUBACCOUNT_INVALID_PERCENTAGE_CHARGE';
  end if;

  if v_existing.id is not null then
    update public.payment_subaccounts
    set business_name = v_business_name,
        settlement_bank_code = v_settlement_bank_code,
        settlement_bank_name = v_settlement_bank_name,
        account_number = v_account_number,
        account_name = null,
        subaccount_code = null,
        percentage_charge = p_percentage_charge,
        verification_status = 'pending',
        verification_error = null,
        verification_outcome_unknown = false,
        idempotency_key = p_idempotency_key
    where payment_subaccounts.id = v_existing.id
    returning payment_subaccounts.id into v_subaccount_id;
  else
    insert into public.payment_subaccounts (
      tenant_id, business_name, settlement_bank_code, settlement_bank_name,
      account_number, percentage_charge, idempotency_key
    ) values (
      p_tenant_id, v_business_name, v_settlement_bank_code, v_settlement_bank_name,
      v_account_number, p_percentage_charge, p_idempotency_key
    )
    returning payment_subaccounts.id into v_subaccount_id;
  end if;

  v_status := 'pending';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.payment_subaccount.initiated', 'payment_subaccount', v_subaccount_id, 'success', 'server_action',
    jsonb_build_object(
      'business_name', v_business_name,
      'settlement_bank_code', v_settlement_bank_code,
      'settlement_bank_name', v_settlement_bank_name
    ),
    jsonb_build_object('description', 'Paystack subaccount onboarding initiated through the finance RPC.')
  );

  return query select v_subaccount_id, v_status;
exception
  when unique_violation then
    -- Genuine concurrent double-submit racing on the table's own
    -- unique(tenant_id) constraint between this transaction's own initial
    -- lookup and its insert - mirrors record_payment's unique_violation
    -- handler (000054): return the winning row rather than raising.
    select ps.id, ps.verification_status into v_subaccount_id, v_status
    from public.payment_subaccounts ps
    where ps.tenant_id = p_tenant_id;
    return query select v_subaccount_id, v_status;
end;
$$;

revoke all on function public.initiate_payment_subaccount(uuid, text, uuid, text, text, text, text, numeric) from public, anon, authenticated;
grant execute on function public.initiate_payment_subaccount(uuid, text, uuid, text, text, text, text, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- finalize_payment_subaccount
--
-- Called from the Server Action after the Edge Function's resolve+create
-- call chain resolves (success or failure). No p_tenant_id/p_tenant_slug
-- parameter - tenant context is derived from the subaccount row itself, then
-- passed into resolve_finance_actor to re-validate the actor still holds
-- finance.subaccount.manage for that tenant, rather than trusting the first
-- call's authorization still holds.
-- ---------------------------------------------------------------------------

create or replace function public.finalize_payment_subaccount(
  p_subaccount_id uuid,
  p_status text,
  p_subaccount_code text default null,
  p_account_name text default null,
  p_verification_error text default null,
  -- Code review fix: true only when the caller genuinely does not know
  -- whether Paystack processed the request (the Edge Function call itself
  -- was unreachable/threw) - false for a definite Paystack-reported
  -- rejection, where no subaccount was actually created. Only meaningful
  -- when p_status = 'failed'; ignored for 'verified'.
  p_outcome_unknown boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.payment_subaccounts%rowtype;
  v_tenant_slug text;
begin
  if p_status not in ('verified', 'failed') then
    raise exception 'PAYMENT_SUBACCOUNT_INVALID_STATUS';
  end if;

  select * into v_existing
  from public.payment_subaccounts ps
  where ps.id = p_subaccount_id
  for update;

  if v_existing.id is null then
    raise exception 'PAYMENT_SUBACCOUNT_NOT_FOUND';
  end if;

  select t.slug into v_tenant_slug
  from public.tenants t
  where t.id = v_existing.tenant_id;

  select * into v_actor from public.resolve_finance_actor(v_existing.tenant_id, v_tenant_slug, 'finance.subaccount.manage');

  if p_status = 'verified' then
    update public.payment_subaccounts
    set verification_status = 'verified',
        subaccount_code = p_subaccount_code,
        account_name = p_account_name,
        verification_error = null,
        verification_outcome_unknown = false
    where id = p_subaccount_id;

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, previous_values, new_values, data
    )
    values (
      v_existing.tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
      'finance.payment_subaccount.verified', 'payment_subaccount', p_subaccount_id, 'success', 'server_action',
      jsonb_build_object('verification_status', v_existing.verification_status),
      jsonb_build_object('verification_status', 'verified', 'subaccount_code', p_subaccount_code, 'account_name', p_account_name),
      jsonb_build_object('description', 'Paystack subaccount verified through the finance RPC.')
    );
  else
    update public.payment_subaccounts
    set verification_status = 'failed',
        verification_error = p_verification_error,
        verification_outcome_unknown = p_outcome_unknown
    where id = p_subaccount_id;

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, previous_values, new_values, data
    )
    values (
      v_existing.tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
      'finance.payment_subaccount.verification_failed', 'payment_subaccount', p_subaccount_id, 'failure', 'server_action',
      jsonb_build_object('verification_status', v_existing.verification_status),
      jsonb_build_object('verification_status', 'failed', 'verification_error', p_verification_error),
      jsonb_build_object('description', 'Paystack subaccount verification failed.')
    );
  end if;
end;
$$;

revoke all on function public.finalize_payment_subaccount(uuid, text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.finalize_payment_subaccount(uuid, text, text, text, text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- get_payment_subaccount_status
--
-- AC3's payer-facing narrow read: any active tenant member (Parent/Student -
-- no finance.subaccount.manage permission required) can learn whether this
-- tenant's subaccount is verified, without ever being able to select bank
-- account details. Returns zero rows if no subaccount has been created yet
-- (the caller/query-helper treats that the same as 'pending' - payment
-- can't be available either way).
-- ---------------------------------------------------------------------------

create or replace function public.get_payment_subaccount_status(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (verification_status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = auth.uid()
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'FINANCE_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'FINANCE_TENANT_NOT_FOUND';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'finance') then
    raise exception 'FINANCE_MODULE_DISABLED';
  end if;

  if not exists (
    select 1
    from public.memberships m
    where m.tenant_id = p_tenant_id
      and m.user_profile_id = v_actor_profile_id
      and m.status = 'active'
      and m.deleted_at is null
  ) then
    raise exception 'FINANCE_FORBIDDEN';
  end if;

  return query
  select ps.verification_status
  from public.payment_subaccounts ps
  where ps.tenant_id = p_tenant_id;
end;
$$;

revoke all on function public.get_payment_subaccount_status(uuid, text) from public, anon, authenticated;
grant execute on function public.get_payment_subaccount_status(uuid, text) to authenticated;
