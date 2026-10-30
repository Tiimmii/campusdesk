-- Live feedback (2026-09-03): initiate_online_payment creates a transaction
-- row (status='initiated'), then the Server Action calls the paystack Edge
-- Function's initialize-transaction action. When that call definitively
-- fails (e.g. Paystack rejects the subaccount code), nothing ever marked
-- the row 'failed' - it stayed 'initiated' forever, tripping the
-- ONLINE_PAYMENT_ALREADY_INITIATED guard on every subsequent retry for the
-- same (student, fee_category) pair. This was a known/documented gap
-- (deferred-work.md) that a real Paystack test-mode failure just proved out
-- in practice.
--
-- mark_online_payment_failed is a best-effort, payer-callable cleanup RPC:
-- the Server Action calls it right after a definitive initialize-transaction
-- failure. Mirrors record_online_payment_authorization_url's exact
-- ownership-check shape, but idempotent rather than exception-raising on a
-- non-'initiated' row - this is a best-effort call from a failure branch,
-- never the authoritative source of truth for a transaction's outcome (the
-- webhook/verify-transaction remain that), so a race against either of
-- those resolving the row first is a harmless no-op, not an error.

create or replace function public.mark_online_payment_failed(
  p_transaction_id uuid,
  p_failure_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_user_id uuid := auth.uid();
  v_txn public.online_payment_transactions%rowtype;
begin
  select * into v_txn
  from public.online_payment_transactions
  where id = p_transaction_id;

  if v_txn.id is null then
    raise exception 'ONLINE_PAYMENT_TRANSACTION_NOT_FOUND';
  end if;
  if v_txn.initiated_by_auth_user_id is distinct from v_auth_user_id then
    raise exception 'ONLINE_PAYMENT_FORBIDDEN';
  end if;

  if v_txn.status <> 'initiated' then
    return;
  end if;

  update public.online_payment_transactions
  set status = 'failed', failure_reason = p_failure_reason
  where id = p_transaction_id;
end;
$$;

revoke all on function public.mark_online_payment_failed(uuid, text) from public, anon, authenticated;
grant execute on function public.mark_online_payment_failed(uuid, text) to authenticated;

comment on function public.mark_online_payment_failed is 'Marks an online_payment_transactions row failed when the Paystack initialize-transaction call itself definitively fails (live-feedback fix, 2026-09-03) - ownership-checked, idempotent no-op if the row already resolved via another path (webhook/verify-transaction), so this call can never clobber a real confirmation.';
