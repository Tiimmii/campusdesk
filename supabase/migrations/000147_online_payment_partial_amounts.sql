-- S15-4 (Epic 11, Story 11.4): Partial payments and installments.
--
-- Rewritten in full after a direct conversation with the user replaced this
-- story's original design (payer types an amount, validated against the
-- balance) with the actual requirement: a School Administrator configures a
-- per-fee-category percentage installment split (e.g. [60, 40] or
-- [30, 30, 40]); the payer never types an amount at all, they just see
-- "Pay Tuition: NGN 6,000 online" (the already-computed next installment)
-- and click. Each fee category is paid separately, in its own checkout -
-- confirmed with the user, and it's also what keeps this schema change
-- tractable: every online transaction/payment row belongs to exactly one
-- fee category, never split across categories.
--
-- This resolves, for online payments only, the long-deferred gap 000124's
-- own header documented: payments carries no fee_category_id at all
-- (payment_category_id is a payment-METHOD concept - Cash, Bank Transfer -
-- unrelated). Manual/staff-recorded payments are untouched by this
-- migration and keep fee_category_id = null exactly as today, per explicit
-- user approval - no backfill, no change to record_payment.
--
-- 000146 (Story 11.3, committed in ddf819a) is left untouched - everything
-- here is additive (new table/functions, ALTERs, and `create or replace`/
-- `drop function + create` on 000146's own functions), consistent with not
-- rewriting an already-committed migration file.

-- ---------------------------------------------------------------------------
-- fee_category_payment_plans
--
-- One row per (tenant, fee_category): an ordered percentage split that must
-- sum to exactly 100. A category with no row here defaults to a single
-- 100% installment (pay in full) everywhere this is read - so every school
-- already using online payment (S15-1-S15-3) keeps working unmodified.
-- Write-gated through set_fee_category_payment_plan only (finance.fees.
-- manage, the same permission fee_categories/fee_structures/payment_
-- categories CRUD already uses) - no direct insert/update/delete grant.
-- ---------------------------------------------------------------------------

create table public.fee_category_payment_plans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  fee_category_id uuid not null,
  installment_percentages numeric[] not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fee_category_payment_plans_tenant_category_fk
    foreign key (tenant_id, fee_category_id)
    references public.fee_categories(tenant_id, id) on delete cascade,
  constraint fee_category_payment_plans_tenant_category_key
    unique (tenant_id, fee_category_id)
);

create trigger fee_category_payment_plans_set_updated_at
before update on public.fee_category_payment_plans
for each row execute function public.set_updated_at();

alter table public.fee_category_payment_plans enable row level security;
create policy fee_category_payment_plans_select_permitted
on public.fee_category_payment_plans for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'finance')
  and public.has_tenant_permission(tenant_id, 'finance.fees.read')
);
revoke all on public.fee_category_payment_plans from public, anon, authenticated;
grant select on public.fee_category_payment_plans to authenticated;

comment on table public.fee_category_payment_plans is 'School-configured percentage installment split per fee category (Story 11.4) - installment_percentages must sum to 100, enforced by set_fee_category_payment_plan, not a table constraint (numeric[] has no convenient check-constraint aggregate). A category absent here defaults to array[100] (pay in full) everywhere it is read.';

-- ---------------------------------------------------------------------------
-- fee_category_next_installment_amount - internal pure-calculation helper,
-- never granted directly, called only from security definer RPCs below.
--
-- Walks the cumulative percentage thresholds against amount_paid to find
-- the next amount due. The LAST step's target is forced to the exact
-- amount_due (not the theoretically-rounded percentage sum) - this is the
-- single most important correctness property in this story: it guarantees
-- the balance reaches precisely 0 after the final installment for any
-- percentage split against any amount, regardless of per-step rounding.
-- ---------------------------------------------------------------------------

create or replace function public.fee_category_next_installment_amount(
  p_amount_due numeric,
  p_amount_paid numeric,
  p_installment_percentages numeric[]
)
returns numeric
language plpgsql
stable
set search_path = public
as $$
declare
  v_count int := array_length(p_installment_percentages, 1);
  v_cumulative numeric := 0;
  v_target numeric;
  v_i int;
begin
  if p_amount_paid >= p_amount_due then
    return 0;
  end if;

  if v_count is null then
    return p_amount_due - p_amount_paid;
  end if;

  for v_i in 1..v_count loop
    if v_i = v_count then
      v_target := p_amount_due;
    else
      v_cumulative := v_cumulative + round(p_installment_percentages[v_i] / 100.0 * p_amount_due, 2);
      v_target := v_cumulative;
    end if;

    if v_target > p_amount_paid then
      return v_target - p_amount_paid;
    end if;
  end loop;

  return p_amount_due - p_amount_paid;
end;
$$;

revoke all on function public.fee_category_next_installment_amount(numeric, numeric, numeric[]) from public, anon, authenticated;

comment on function public.fee_category_next_installment_amount is 'Internal pure-calculation helper (Story 11.4) - never granted directly. Returns the next installment amount given amount_due/amount_paid/an ordered percentage split; the last step always targets amount_due exactly, never the rounded percentage sum, so a balance always reaches exactly 0 on the final installment.';

-- ---------------------------------------------------------------------------
-- set_fee_category_payment_plan - School Administrator / Accountant write
-- path, gated on finance.fees.manage via resolve_finance_actor, mirroring
-- create_fee_category/update_fee_category's exact shape (000051). Plain
-- upsert, no idempotency key (a low-stakes single-admin settings save, not
-- a financial transaction - deliberately simpler than record_payment's
-- idempotency shape).
-- ---------------------------------------------------------------------------

create or replace function public.set_fee_category_payment_plan(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_fee_category_id uuid,
  p_installment_percentages numeric[]
)
returns table (plan_id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_category public.fee_categories%rowtype;
  v_sum numeric;
  v_id uuid;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.fees.manage');

  select * into v_category
  from public.fee_categories fc
  where fc.id = p_fee_category_id and fc.tenant_id = p_tenant_id and fc.status = 'active';

  if v_category.id is null then
    raise exception 'FEE_CATEGORY_PAYMENT_PLAN_CATEGORY_NOT_FOUND';
  end if;

  if p_installment_percentages is null or array_length(p_installment_percentages, 1) is null then
    raise exception 'FEE_CATEGORY_PAYMENT_PLAN_INVALID_PERCENTAGE';
  end if;

  if exists (select 1 from unnest(p_installment_percentages) pct where pct <= 0) then
    raise exception 'FEE_CATEGORY_PAYMENT_PLAN_INVALID_PERCENTAGE';
  end if;

  select sum(pct) into v_sum from unnest(p_installment_percentages) pct;
  if v_sum is distinct from 100 then
    raise exception 'FEE_CATEGORY_PAYMENT_PLAN_MUST_SUM_TO_100';
  end if;

  insert into public.fee_category_payment_plans (tenant_id, fee_category_id, installment_percentages)
  values (p_tenant_id, p_fee_category_id, p_installment_percentages)
  on conflict (tenant_id, fee_category_id)
  do update set installment_percentages = excluded.installment_percentages, updated_at = now()
  returning id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.fee_category_payment_plan.set', 'fee_category_payment_plan', v_id, 'success', 'server_action',
    jsonb_build_object('fee_category_id', p_fee_category_id, 'installment_percentages', p_installment_percentages),
    jsonb_build_object('description', 'Fee category installment plan was set through the finance RPC.')
  );

  return query select v_id;
end;
$$;

revoke all on function public.set_fee_category_payment_plan(uuid, text, uuid, numeric[]) from public, anon, authenticated;
grant execute on function public.set_fee_category_payment_plan(uuid, text, uuid, numeric[]) to authenticated;

comment on function public.set_fee_category_payment_plan is 'School Administrator / Accountant write path (Story 11.4) - finance.fees.manage via resolve_finance_actor. Upserts one row per (tenant, fee_category); percentages must be all > 0 and sum to exactly 100.';

-- ---------------------------------------------------------------------------
-- get_own_student_fee_category_next_installments /
-- get_own_linked_students_fee_category_next_installments - payer-facing
-- preview reads, mirroring get_own_student_fee_category_breakdown / get_own_
-- linked_students_fee_category_breakdown's exact auth chains (000124).
-- Return the SAME figure initiate_online_payment would actually charge -
-- both call fee_category_next_installment_amount, never two copies of the
-- walk logic. Only categories with balance_due > 0 are returned - nothing
-- left to show a "Pay" button for once a category is fully paid.
-- ---------------------------------------------------------------------------

create or replace function public.get_own_student_fee_category_next_installments(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  fee_category_id uuid,
  fee_category_name text,
  balance_due numeric,
  next_installment_amount numeric
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_user_id uuid := auth.uid();
  v_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_student_account public.student_accounts%rowtype;
  v_student public.students%rowtype;
begin
  if v_auth_user_id is null then
    raise exception 'STUDENT_FEE_CATEGORY_AUTH_REQUIRED';
  end if;

  select up.id into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id and up.status = 'active' and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'STUDENT_FEE_CATEGORY_PROFILE_REQUIRED';
  end if;

  select * into v_tenant
  from public.tenants t
  where t.id = p_tenant_id and t.slug = p_tenant_slug and t.tenant_type = 'school' and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'STUDENT_FEE_CATEGORY_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STUDENT_FEE_CATEGORY_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'finance') then
    raise exception 'STUDENT_FEE_CATEGORY_MODULE_DISABLED';
  end if;

  select sa.* into v_student_account
  from public.student_accounts sa
  where sa.user_profile_id = v_profile_id and sa.tenant_id = p_tenant_id;

  if v_student_account.id is null then
    raise exception 'STUDENT_FEE_CATEGORY_NO_STUDENT_ACCOUNT';
  end if;

  select * into v_student
  from public.students s
  where s.id = v_student_account.student_id and s.tenant_id = p_tenant_id and s.status = 'active';

  if v_student.id is null then
    raise exception 'STUDENT_FEE_CATEGORY_STUDENT_NOT_FOUND';
  end if;

  return query
    select
      b.fee_category_id,
      b.fee_category_name,
      (b.amount_due - coalesce(paid.amount_paid, 0))::numeric as balance_due,
      public.fee_category_next_installment_amount(
        b.amount_due,
        coalesce(paid.amount_paid, 0),
        coalesce(plan.installment_percentages, array[100])
      ) as next_installment_amount
    from public.finance_student_balances_by_category_base(p_tenant_id) b
    left join lateral (
      select sum(pmt.amount) as amount_paid
      from public.payments pmt
      where pmt.tenant_id = p_tenant_id
        and pmt.student_id = v_student_account.student_id
        and pmt.fee_category_id = b.fee_category_id
    ) paid on true
    left join public.fee_category_payment_plans plan
      on plan.tenant_id = p_tenant_id and plan.fee_category_id = b.fee_category_id
    where b.student_id = v_student_account.student_id
      and (b.amount_due - coalesce(paid.amount_paid, 0)) > 0
    order by b.fee_category_name;
end;
$$;

revoke all on function public.get_own_student_fee_category_next_installments(uuid, text) from public, anon, authenticated;
grant execute on function public.get_own_student_fee_category_next_installments(uuid, text) to authenticated;

comment on function public.get_own_student_fee_category_next_installments is 'Self-service (auth.uid()) per-category next-installment preview for the caller''s own linked student (Story 11.4) - mirrors get_own_student_fee_category_breakdown''s exact auth chain. Returns the same figure initiate_online_payment would actually charge; only categories with balance_due > 0.';

create or replace function public.get_own_linked_students_fee_category_next_installments(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  student_id uuid,
  fee_category_id uuid,
  fee_category_name text,
  balance_due numeric,
  next_installment_amount numeric
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_user_id uuid := auth.uid();
  v_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_guardian_account public.guardian_accounts%rowtype;
begin
  if v_auth_user_id is null then
    raise exception 'GUARDIAN_DASHBOARD_AUTH_REQUIRED';
  end if;

  select up.id into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id and up.status = 'active' and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'GUARDIAN_DASHBOARD_PROFILE_REQUIRED';
  end if;

  select * into v_tenant
  from public.tenants t
  where t.id = p_tenant_id and t.slug = p_tenant_slug and t.tenant_type = 'school' and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'GUARDIAN_DASHBOARD_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'GUARDIAN_DASHBOARD_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'finance') then
    raise exception 'GUARDIAN_DASHBOARD_MODULE_DISABLED';
  end if;

  select ga.* into v_guardian_account
  from public.guardian_accounts ga
  where ga.user_profile_id = v_profile_id and ga.tenant_id = p_tenant_id;

  if v_guardian_account.id is null then
    raise exception 'GUARDIAN_DASHBOARD_NO_GUARDIAN_ACCOUNT';
  end if;

  return query
    select
      b.student_id,
      b.fee_category_id,
      b.fee_category_name,
      (b.amount_due - coalesce(paid.amount_paid, 0))::numeric as balance_due,
      public.fee_category_next_installment_amount(
        b.amount_due,
        coalesce(paid.amount_paid, 0),
        coalesce(plan.installment_percentages, array[100])
      ) as next_installment_amount
    from public.finance_student_balances_by_category_base(p_tenant_id) b
    left join lateral (
      select sum(pmt.amount) as amount_paid
      from public.payments pmt
      where pmt.tenant_id = p_tenant_id
        and pmt.student_id = b.student_id
        and pmt.fee_category_id = b.fee_category_id
    ) paid on true
    left join public.fee_category_payment_plans plan
      on plan.tenant_id = p_tenant_id and plan.fee_category_id = b.fee_category_id
    where b.student_id in (
      select sg.student_id
      from public.student_guardians sg
      join public.students s on s.id = sg.student_id
      where sg.guardian_id = v_guardian_account.guardian_id
        and sg.tenant_id = p_tenant_id
        and s.status = 'active'
    )
    and (b.amount_due - coalesce(paid.amount_paid, 0)) > 0
    order by b.student_id, b.fee_category_name;
end;
$$;

revoke all on function public.get_own_linked_students_fee_category_next_installments(uuid, text) from public, anon, authenticated;
grant execute on function public.get_own_linked_students_fee_category_next_installments(uuid, text) to authenticated;

comment on function public.get_own_linked_students_fee_category_next_installments is 'Self-service (auth.uid()) per-category next-installment preview for every active student linked to the caller''s own guardian account (Story 11.4) - mirrors get_own_linked_students_fee_category_breakdown''s exact one-hop-deeper chain.';

-- ---------------------------------------------------------------------------
-- payments.fee_category_id / online_payment_transactions.fee_category_id
--
-- Nullable on payments - manual/staff-recorded payments never set it, stay
-- null exactly as today (Scope Decision #4). Only online payments populate
-- it, going forward, via confirm_online_payment below. A manual payment
-- recorded against a category with an online plan won't be recognized by
-- the per-category math above (it only sums payments carrying a matching
-- fee_category_id) - a known, bounded limitation (see the story's Dev
-- Notes), not a silent bug: it can never cause an underpayment, only a
-- next-installment figure that doesn't account for an untracked manual
-- payment on the same category.
-- ---------------------------------------------------------------------------

alter table public.payments
  add column fee_category_id uuid,
  add constraint payments_tenant_fee_category_fk
    foreign key (tenant_id, fee_category_id)
    references public.fee_categories(tenant_id, id) on delete restrict;

alter table public.online_payment_transactions
  add column fee_category_id uuid references public.fee_categories(id);

-- ---------------------------------------------------------------------------
-- initiate_online_payment - the payer no longer supplies an amount at all.
-- p_amount is replaced with p_fee_category_id; the amount is computed
-- server-side from that category's own due/paid figures and its configured
-- (or default array[100]) installment plan. Reproduces 000146's entire
-- self-service auth chain, subaccount-verified gate, and unique_violation
-- handler unchanged - only the "where does the amount come from" section
-- and the two guards that now scope by fee_category_id actually changed.
--
-- Postgres refuses `create or replace` across a parameter-list change (the
-- same restriction already hit for 000146's own return-type changes) - an
-- explicit drop of the prior (uuid, text, uuid, uuid) signature (tenant_id,
-- tenant_slug, student_id, idempotency_key - 000146's actual, committed
-- shape, which never had an amount parameter) is required first.
-- ---------------------------------------------------------------------------

drop function if exists public.initiate_online_payment(uuid, text, uuid, uuid);

create or replace function public.initiate_online_payment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid,
  p_fee_category_id uuid,
  p_idempotency_key uuid
)
returns table (
  transaction_id uuid,
  paystack_reference text,
  base_amount numeric,
  commission_amount numeric,
  service_fee_amount numeric,
  total_amount numeric,
  subaccount_code text,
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
  v_student public.students%rowtype;
  v_category public.fee_categories%rowtype;
  v_is_own_student boolean := false;
  v_existing record;
  v_category_amount_due numeric;
  v_category_amount_paid numeric;
  v_installment_percentages numeric[];
  v_commission_percentage numeric;
  v_service_fee_percentage numeric;
  v_service_fee_cap_amount numeric;
  v_subaccount_code text;
  v_base_amount numeric;
  v_commission_amount numeric;
  v_service_fee_amount numeric;
  v_total_amount numeric;
  v_reference text;
  v_transaction_id uuid;
begin
  if v_auth_user_id is null then
    raise exception 'ONLINE_PAYMENT_AUTH_REQUIRED';
  end if;

  select up.id, up.email
  into v_profile_id, v_payer_email
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'ONLINE_PAYMENT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ONLINE_PAYMENT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ONLINE_PAYMENT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'finance') then
    raise exception 'ONLINE_PAYMENT_MODULE_DISABLED';
  end if;

  select *
  into v_student
  from public.students s
  where s.id = p_student_id
    and s.tenant_id = p_tenant_id
    and s.status = 'active';

  if v_student.id is null then
    raise exception 'ONLINE_PAYMENT_STUDENT_NOT_FOUND';
  end if;

  select *
  into v_category
  from public.fee_categories fc
  where fc.id = p_fee_category_id
    and fc.tenant_id = p_tenant_id
    and fc.status = 'active';

  if v_category.id is null then
    raise exception 'ONLINE_PAYMENT_FEE_CATEGORY_NOT_FOUND';
  end if;

  -- Caller is either the student themself...
  if exists (
    select 1 from public.student_accounts sa
    where sa.user_profile_id = v_profile_id
      and sa.tenant_id = p_tenant_id
      and sa.student_id = p_student_id
  ) then
    v_is_own_student := true;
  end if;

  -- ...or an active guardian linked to that student.
  if not v_is_own_student and exists (
    select 1
    from public.guardian_accounts ga
    join public.student_guardians sg on sg.guardian_id = ga.guardian_id and sg.tenant_id = ga.tenant_id
    where ga.user_profile_id = v_profile_id
      and ga.tenant_id = p_tenant_id
      and sg.student_id = p_student_id
  ) then
    v_is_own_student := true;
  end if;

  if not v_is_own_student then
    raise exception 'ONLINE_PAYMENT_FORBIDDEN';
  end if;

  -- Idempotency-key-first, mirroring record_payment's exact shape. Story
  -- 11.4: compares fee_category_id, not an amount - the payer no longer
  -- supplies one. A stale key resubmitted for a *different* category must
  -- be rejected the same way a different student_id already is.
  select opt.id, opt.student_id, opt.fee_category_id, opt.paystack_reference, opt.base_amount, opt.commission_amount,
         opt.service_fee_amount, opt.total_amount, opt.status, opt.authorization_url
    into v_existing
  from public.online_payment_transactions opt
  where opt.tenant_id = p_tenant_id and opt.idempotency_key = p_idempotency_key;

  if v_existing.id is not null then
    if v_existing.student_id is distinct from p_student_id
      or v_existing.fee_category_id is distinct from p_fee_category_id
    then
      raise exception 'ONLINE_PAYMENT_IDEMPOTENCY_KEY_REUSED';
    end if;

    select ps.subaccount_code into v_subaccount_code
    from public.payment_subaccounts ps
    where ps.tenant_id = p_tenant_id and ps.verification_status = 'verified';

    return query select
      v_existing.id, v_existing.paystack_reference, v_existing.base_amount, v_existing.commission_amount,
      v_existing.service_fee_amount, v_existing.total_amount, v_subaccount_code, v_payer_email,
      v_existing.status, v_existing.authorization_url;
    return;
  end if;

  if not exists (
    select 1 from public.payment_subaccounts ps
    where ps.tenant_id = p_tenant_id and ps.verification_status = 'verified'
  ) then
    raise exception 'ONLINE_PAYMENT_SUBACCOUNT_NOT_VERIFIED';
  end if;

  -- Story 11.4: scoped to (student, fee_category), not just student - each
  -- category is paid independently now, so a parent must be able to have a
  -- Tuition payment and a Transport payment both genuinely in flight at
  -- once. Sequential installments on the SAME category (confirm one, then
  -- initiate the next) are still unaffected - this only ever blocks a
  -- second concurrently open attempt for the same category.
  if exists (
    select 1 from public.online_payment_transactions opt
    where opt.tenant_id = p_tenant_id and opt.student_id = p_student_id
      and opt.fee_category_id = p_fee_category_id and opt.status = 'initiated'
  ) then
    raise exception 'ONLINE_PAYMENT_ALREADY_INITIATED';
  end if;

  select b.amount_due
  into v_category_amount_due
  from public.finance_student_balances_by_category_base(p_tenant_id) b
  where b.student_id = p_student_id and b.fee_category_id = p_fee_category_id;

  select coalesce(sum(pmt.amount), 0)
  into v_category_amount_paid
  from public.payments pmt
  where pmt.tenant_id = p_tenant_id
    and pmt.student_id = p_student_id
    and pmt.fee_category_id = p_fee_category_id;

  if v_category_amount_due is null or v_category_amount_due - v_category_amount_paid <= 0 then
    raise exception 'ONLINE_PAYMENT_NO_BALANCE_DUE';
  end if;

  select plan.installment_percentages
  into v_installment_percentages
  from public.fee_category_payment_plans plan
  where plan.tenant_id = p_tenant_id and plan.fee_category_id = p_fee_category_id;

  -- Story 11.4's actual new behavior: the next installment, computed
  -- server-side from the category's own due/paid figures and its
  -- configured (or default array[100], pay-in-full) plan - never client-
  -- supplied, never client-computed.
  v_base_amount := public.fee_category_next_installment_amount(
    v_category_amount_due,
    v_category_amount_paid,
    coalesce(v_installment_percentages, array[100])
  );

  select gcs.commission_percentage, gcs.service_fee_percentage, gcs.service_fee_cap_amount
  into v_commission_percentage, v_service_fee_percentage, v_service_fee_cap_amount
  from public.get_effective_payment_commission_settings(p_tenant_id) gcs;

  v_commission_amount := round(v_base_amount * v_commission_percentage / 100, 2);
  v_service_fee_amount := round(
    least(
      v_base_amount * v_service_fee_percentage / 100,
      case when v_service_fee_cap_amount > 0 then v_service_fee_cap_amount else v_base_amount * v_service_fee_percentage / 100 end
    ),
    2
  );
  v_total_amount := v_base_amount + v_service_fee_amount;

  v_reference := 'ams_' || replace(gen_random_uuid()::text, '-', '');

  select ps.subaccount_code into v_subaccount_code
  from public.payment_subaccounts ps
  where ps.tenant_id = p_tenant_id;

  begin
    insert into public.online_payment_transactions (
      tenant_id, student_id, fee_category_id, initiated_by_profile_id, initiated_by_auth_user_id,
      base_amount, commission_amount, service_fee_amount, total_amount,
      paystack_reference, idempotency_key
    ) values (
      p_tenant_id, p_student_id, p_fee_category_id, v_profile_id, v_auth_user_id,
      v_base_amount, v_commission_amount, v_service_fee_amount, v_total_amount,
      v_reference, p_idempotency_key
    ) returning id into v_transaction_id;
  exception
    when unique_violation then
      select opt.id into v_transaction_id
      from public.online_payment_transactions opt
      where opt.tenant_id = p_tenant_id and opt.idempotency_key = p_idempotency_key;
  end;

  return query select
    v_transaction_id, v_reference, v_base_amount, v_commission_amount,
    v_service_fee_amount, v_total_amount, v_subaccount_code, v_payer_email,
    'initiated'::text, null::text;
end;
$$;

revoke all on function public.initiate_online_payment(uuid, text, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.initiate_online_payment(uuid, text, uuid, uuid, uuid) to authenticated;

comment on function public.initiate_online_payment is 'Self-service (auth.uid()) online-payment initiation for the caller''s own student or a linked student, one fee category per call (Story 11.3, redesigned Story 11.4 for school-configured per-category installments) - never a staff action, no permission code. The amount is always the next installment, computed server-side from fee_category_next_installment_amount off that category''s own due/paid figures and its configured (or default array[100]) plan - never client-supplied.';

-- ---------------------------------------------------------------------------
-- confirm_online_payment - signature unchanged, `create or replace` only.
-- The only change: the payments insert now copies fee_category_id through
-- from the transaction it is confirming.
-- ---------------------------------------------------------------------------

create or replace function public.confirm_online_payment(
  p_paystack_reference text,
  p_paystack_status text,
  p_gateway_response jsonb default null
)
returns table (
  payment_id uuid,
  already_processed boolean
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_txn public.online_payment_transactions%rowtype;
  v_payment_id uuid;
  v_receipt_number bigint;
  v_module_id uuid;
begin
  select * into v_txn
  from public.online_payment_transactions
  where paystack_reference = p_paystack_reference
  for update;

  if v_txn.id is null then
    raise exception 'ONLINE_PAYMENT_TRANSACTION_NOT_FOUND';
  end if;

  if v_txn.status = 'confirmed' then
    return query select v_txn.payment_id, true;
    return;
  end if;

  if p_paystack_status is distinct from 'success' then
    update public.online_payment_transactions
    set status = 'failed', failure_reason = coalesce(p_paystack_status, 'unknown')
    where id = v_txn.id;

    return query select null::uuid, false;
    return;
  end if;

  if p_gateway_response is not null and p_gateway_response ? 'amount' then
    if (p_gateway_response->>'amount')::numeric is distinct from round(v_txn.total_amount * 100) then
      update public.online_payment_transactions
      set status = 'failed', failure_reason = 'amount_mismatch'
      where id = v_txn.id;

      return query select null::uuid, false;
      return;
    end if;
  end if;

  perform 1 from public.tenants where id = v_txn.tenant_id for update;

  select coalesce(max(p.receipt_number), 0) + 1
  into v_receipt_number
  from public.payments p
  where p.tenant_id = v_txn.tenant_id;

  begin
    insert into public.payments (
      tenant_id, student_id, payment_category_id, fee_category_id, amount, payment_date, reference, note,
      idempotency_key, receipt_number, source, provider, provider_reference,
      commission_amount, service_fee_amount
    ) values (
      v_txn.tenant_id, v_txn.student_id, null, v_txn.fee_category_id, v_txn.base_amount, current_date, p_paystack_reference, null,
      v_txn.id, v_receipt_number, 'online', 'paystack', p_paystack_reference,
      v_txn.commission_amount, v_txn.service_fee_amount
    ) returning payments.id into v_payment_id;
  exception
    when unique_violation then
      select p.id into v_payment_id
      from public.payments p
      where p.tenant_id = v_txn.tenant_id and p.provider_reference = p_paystack_reference;
  end;

  update public.online_payment_transactions
  set status = 'confirmed', payment_id = v_payment_id, confirmed_at = now()
  where id = v_txn.id;

  select m.id into v_module_id from public.modules m where m.slug = 'finance';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    v_txn.tenant_id, null, v_txn.initiated_by_auth_user_id, null, v_module_id,
    'finance.payment.recorded', 'payment', v_payment_id, 'success', 'paystack_webhook',
    jsonb_build_object(
      'student_id', v_txn.student_id,
      'fee_category_id', v_txn.fee_category_id,
      'source', 'online',
      'amount', v_txn.base_amount,
      'commission_amount', v_txn.commission_amount,
      'service_fee_amount', v_txn.service_fee_amount,
      'provider_reference', p_paystack_reference,
      'receipt_number', v_receipt_number
    ),
    jsonb_build_object('description', 'Payment was confirmed via the Paystack webhook.', 'gatewayResponse', p_gateway_response)
  );

  return query select v_payment_id, false;
end;
$$;

revoke all on function public.confirm_online_payment(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.confirm_online_payment(text, text, jsonb) to service_role;

comment on function public.confirm_online_payment is 'Atomic check-and-apply webhook confirmation (Story 11.3, fee_category_id passthrough added Story 11.4) - service_role ONLY, no auth.uid() check by design. A confirmed transaction short-circuits to a no-op; anything other than a literal ''success'' status marks the transaction failed without ever touching payments or any balance.';

-- No new `permissions` row for the self-service RPCs above (initiate/
-- record-url/get-status/confirm) - same as 000146, deliberately no
-- finance.* permission for any of that flow. set_fee_category_payment_plan
-- reuses the existing finance.fees.manage permission code.
