-- Live feedback (2026-09-03): correcting an online payment (e.g. an
-- overstated amount) made the payer's "Pay online" button for that fee
-- category disappear entirely, even though a real balance was left owing.
--
-- Root cause: correct_payment (last redefined in 000146, Story 11.3) predates
-- payments.fee_category_id, which 000147 (Story 11.4) only added afterward -
-- its insert was never revisited to carry that column through, so every
-- correction row it creates has fee_category_id = null regardless of what
-- the original payment being corrected had. Three places compute a payer's
-- per-category "amount paid" by filtering `payments.fee_category_id = X`
-- (get_own_student_fee_category_next_installments and its linked-guardian
-- sibling, both 000147; initiate_online_payment itself, also 000147) - all
-- three silently ignore a correct_payment correction row, since it can never
-- match that filter. The category still reads as fully paid, so
-- next_installment_amount computes to 0, the row is excluded entirely (both
-- RPCs already filter to balance_due > 0), and PayOnlineControl never
-- renders a button for it.
--
-- refund_payment (000149, Story 11.5, written after fee_category_id already
-- existed) already gets this right - it copies v_original.fee_category_id
-- through correctly. This migration brings correct_payment in line with
-- that already-correct sibling, nothing else changes.
--
-- Same signature as 000146's version - plain create or replace, no drop
-- needed.

create or replace function public.correct_payment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_idempotency_key uuid,
  p_payment_id uuid,
  p_adjustment_amount numeric,
  p_reason text
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_existing_id uuid;
  v_existing_payment_id uuid;
  v_existing_amount numeric;
  v_existing_note text;
  v_original public.payments%rowtype;
  v_reason text := nullif(trim(p_reason), '');
  v_receipt_number bigint;
  v_id uuid;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.payments.correct');

  select payments.id, payments.corrects_payment_id, payments.amount, payments.note
    into v_existing_id, v_existing_payment_id, v_existing_amount, v_existing_note
  from public.payments
  where payments.tenant_id = p_tenant_id and payments.idempotency_key = p_idempotency_key;

  if v_existing_id is not null then
    if v_existing_payment_id is distinct from p_payment_id
      or v_existing_amount is distinct from p_adjustment_amount
      or v_existing_note is distinct from v_reason
    then
      raise exception 'FINANCE_PAYMENT_IDEMPOTENCY_KEY_REUSED';
    end if;
    return query select v_existing_id;
    return;
  end if;

  select * into v_original
  from public.payments
  where payments.id = p_payment_id and payments.tenant_id = p_tenant_id;

  if v_original.id is null then
    raise exception 'FINANCE_PAYMENT_NOT_FOUND';
  end if;
  if v_original.corrects_payment_id is not null then
    raise exception 'FINANCE_PAYMENT_CANNOT_CORRECT_A_CORRECTION';
  end if;
  if p_adjustment_amount is null or p_adjustment_amount = 0 then
    raise exception 'FINANCE_PAYMENT_CORRECTION_INVALID_AMOUNT';
  end if;
  if v_reason is null then
    raise exception 'FINANCE_PAYMENT_CORRECTION_REASON_REQUIRED';
  end if;

  v_receipt_number := coalesce((select max(p.receipt_number) from public.payments p where p.tenant_id = p_tenant_id), 0) + 1;

  begin
    insert into public.payments (
      tenant_id, student_id, payment_category_id, amount, payment_date, reference, note, idempotency_key, receipt_number, corrects_payment_id,
      source, provider, fee_category_id
    ) values (
      p_tenant_id, v_original.student_id, v_original.payment_category_id, p_adjustment_amount, current_date, null, v_reason, p_idempotency_key, v_receipt_number, p_payment_id,
      v_original.source, v_original.provider, v_original.fee_category_id
    ) returning payments.id into v_id;
  exception
    when unique_violation then
      if exists (
        select 1 from public.payments
        where payments.tenant_id = p_tenant_id and payments.idempotency_key = p_idempotency_key
      ) then
        select payments.id into v_id
        from public.payments
        where payments.tenant_id = p_tenant_id and payments.idempotency_key = p_idempotency_key;
        return query select v_id;
        return;
      end if;
      raise;
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.payment.corrected', 'payment', v_id, 'success', 'server_action',
    jsonb_build_object(
      'corrects_payment_id', p_payment_id,
      'adjustment_amount', p_adjustment_amount,
      'reason', v_reason,
      'receipt_number', v_receipt_number
    ),
    jsonb_build_object('description', 'Payment correction was recorded through the finance RPC.')
  );

  return query select v_id;
end;
$$;

revoke all on function public.correct_payment(uuid, text, uuid, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.correct_payment(uuid, text, uuid, uuid, numeric, text) to authenticated;

comment on function public.correct_payment is 'Records an additive, audited correction against an existing payment (Story 6.4) - never mutates or deletes the original row. Carries the original''s source/provider (Story 11.3) and fee_category_id (live-feedback fix, 2026-09-03 - previously dropped, silently hiding the payer''s online "Pay" button for any corrected online payment) forward.';
