-- Live feedback (2026-09-03): Story 11.4's installment split was designed
-- so a payer never types an amount and just pays "the next installment
-- already worked out for them" - correct as the default, but it left no
-- way for a payer who genuinely wants to clear a category in full right
-- now (even though a split is configured) to do that. Adds an explicit,
-- opt-in p_pay_in_full flag to initiate_online_payment - the default
-- (false) behavior is completely unchanged, this is additive.
--
-- No new preview RPC needed: get_own_student_fee_category_next_
-- installments/get_own_linked_students_fee_category_next_installments
-- already return balance_due alongside next_installment_amount (000147) -
-- the payer-facing UI already has both figures, it just never exposed a
-- second action using the fuller one.

-- Postgres refuses `create or replace` across a parameter-list change
-- (this sprint's own recurring gotcha) - drop the prior 5-arg signature
-- first.
drop function if exists public.initiate_online_payment(uuid, text, uuid, uuid, uuid);

create or replace function public.initiate_online_payment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid,
  p_fee_category_id uuid,
  p_idempotency_key uuid,
  p_pay_in_full boolean default false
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
  -- p_pay_in_full is deliberately NOT compared here on replay, matching
  -- this RPC's existing precedent of only checking the identity fields
  -- (student/category), not every input - a same-key replay only happens
  -- from a genuine client retry of the identical submission anyway.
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

  if p_pay_in_full then
    -- Live feedback (2026-09-03): a payer can opt to clear the whole
    -- remaining balance in one payment even when a plan is configured -
    -- the school's installment split stays the sensible default, this is
    -- an explicit, opt-in choice, never the button a payer sees first.
    v_base_amount := v_category_amount_due - v_category_amount_paid;
  else
    select plan.installment_percentages
    into v_installment_percentages
    from public.fee_category_payment_plans plan
    where plan.tenant_id = p_tenant_id and plan.fee_category_id = p_fee_category_id;

    -- Story 11.4's own established behavior: the next installment,
    -- computed server-side from the category's own due/paid figures and
    -- its configured (or default array[100], pay-in-full) plan - never
    -- client-supplied, never client-computed.
    v_base_amount := public.fee_category_next_installment_amount(
      v_category_amount_due,
      v_category_amount_paid,
      coalesce(v_installment_percentages, array[100])
    );
  end if;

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

revoke all on function public.initiate_online_payment(uuid, text, uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.initiate_online_payment(uuid, text, uuid, uuid, uuid, boolean) to authenticated;

comment on function public.initiate_online_payment is 'Self-service (auth.uid()) online-payment initiation for the caller''s own student or a linked student, one fee category per call (Story 11.3, redesigned Story 11.4 for school-configured per-category installments). The amount is the next installment by default, computed server-side from fee_category_next_installment_amount - or, when p_pay_in_full is true (review fix, 2026-09-03), the category''s full remaining balance instead. Never client-supplied either way.';
