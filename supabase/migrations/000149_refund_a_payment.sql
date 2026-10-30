-- S15-5 (Epic 11, Story 11.5): Refund a payment.
--
-- Per architecture.md Section 5.1 (FR-42): a refund is an administrative
-- record only - no automated Paystack-side money movement is built here or
-- ever planned for V2 (explicitly investigated and rejected: once a
-- payment settles, the school's share is a completed bank transfer sitting
-- in the school's own account that Paystack cannot claw back automatically).
-- An authorized finance user marks a payment refunded (full or partial,
-- amount + reason), the balance updates as a natural consequence of the
-- existing aggregate-sum balance model, and an audit event is recorded.
--
-- Mirrors correct_payment's (000056, forward-fixed 000146) exact proven
-- shape - idempotency-key-first, additive corrects_payment_id-linked row,
-- same receipt-numbering, same unique_violation handler - rather than
-- calling correct_payment directly, so this gets its own distinctly-
-- labeled audit action (finance.payment.refunded, not .corrected) and its
-- own refund-specific validation: the amount is always a positive "how
-- much are you giving back" figure (never a signed adjustment), and it can
-- never exceed what remains of the original payment after any prior
-- corrections/refunds - a bound correct_payment deliberately does not
-- enforce (a correction may legitimately need to exceed the original
-- amount for other reasons; a refund never should).

create or replace function public.refund_payment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_idempotency_key uuid,
  p_payment_id uuid,
  p_refund_amount numeric,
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
  v_refundable_remainder numeric;
  v_receipt_number bigint;
  v_id uuid;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.payments.correct');

  -- Idempotency-key-first, mirroring correct_payment exactly. The stored
  -- row's amount is negative (a refund is recorded as a negative
  -- corrects_payment_id-linked row, same as any other correction) while
  -- p_refund_amount is always positive - compare against its negation.
  select payments.id, payments.corrects_payment_id, payments.amount, payments.note
    into v_existing_id, v_existing_payment_id, v_existing_amount, v_existing_note
  from public.payments
  where payments.tenant_id = p_tenant_id and payments.idempotency_key = p_idempotency_key;

  if v_existing_id is not null then
    if v_existing_payment_id is distinct from p_payment_id
      or v_existing_amount is distinct from (-p_refund_amount)
      or v_existing_note is distinct from v_reason
    then
      raise exception 'FINANCE_REFUND_IDEMPOTENCY_KEY_REUSED';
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
  if p_refund_amount is null or p_refund_amount <= 0 then
    raise exception 'FINANCE_REFUND_INVALID_AMOUNT';
  end if;
  if v_reason is null then
    raise exception 'FINANCE_REFUND_REASON_REQUIRED';
  end if;

  -- The one genuinely new validation a refund needs beyond correct_payment's
  -- own shape: it can never exceed what remains of the payment. The
  -- original amount plus every prior correction/refund already recorded
  -- against it (signed rows - refunds are negative, so this naturally
  -- nets out prior partial refunds) gives the true refundable remainder.
  select v_original.amount + coalesce(sum(p.amount), 0)
  into v_refundable_remainder
  from public.payments p
  where p.tenant_id = p_tenant_id and p.corrects_payment_id = p_payment_id;

  if p_refund_amount > v_refundable_remainder then
    raise exception 'FINANCE_REFUND_EXCEEDS_PAYMENT_AMOUNT';
  end if;

  v_receipt_number := coalesce((select max(p.receipt_number) from public.payments p where p.tenant_id = p_tenant_id), 0) + 1;

  begin
    insert into public.payments (
      tenant_id, student_id, payment_category_id, amount, payment_date, reference, note, idempotency_key, receipt_number, corrects_payment_id,
      source, provider, fee_category_id
    ) values (
      p_tenant_id, v_original.student_id, v_original.payment_category_id, -p_refund_amount, current_date, null, v_reason, p_idempotency_key, v_receipt_number, p_payment_id,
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
    'finance.payment.refunded', 'payment', v_id, 'success', 'server_action',
    jsonb_build_object(
      'corrects_payment_id', p_payment_id,
      'refund_amount', p_refund_amount,
      'reason', v_reason,
      'receipt_number', v_receipt_number
    ),
    jsonb_build_object('description', 'Payment was marked refunded through the finance RPC - an administrative record only, no funds were moved automatically. The school is responsible for actually returning the money to the payer.')
  );

  return query select v_id;
end;
$$;

revoke all on function public.refund_payment(uuid, text, uuid, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.refund_payment(uuid, text, uuid, uuid, numeric, text) to authenticated;

comment on function public.refund_payment is 'Records a refund as an additive, audited, corrects_payment_id-linked correction against an existing payment (Story 11.5) - mirrors correct_payment''s exact proven shape, never mutates or deletes the original row. Distinct from correct_payment: the amount is always positive input (negated internally), bounded to what remains of the payment after any prior corrections/refunds, and writes a distinctly-labeled finance.payment.refunded audit action. No Paystack API call is ever made - per architecture.md Section 5.1, this is an administrative record only.';
