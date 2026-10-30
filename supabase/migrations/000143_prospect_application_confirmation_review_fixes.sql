-- ---------------------------------------------------------------------------
-- Prospect application confirmation - code review fixes (Story 10.5)
--
-- Addresses 4 findings from this story's own adversarial code review:
--
-- 1. bill_prospect_application_confirmation was check-then-insert with no
--    lock, unlike queue_broadcast's `for update` precedent it claimed to
--    mirror - two genuinely concurrent calls for the same prospect_id could
--    both pass the existence check and race on the unique(prospect_id)
--    insert. Fixed with a transaction-scoped advisory lock keyed on
--    prospect_id, taken before the existence check, so concurrent calls for
--    the same prospect now serialize instead of racing.
--
-- 2. The idempotent-replay branch returned status='sent' indistinguishable
--    from a fresh bill, so the TS trigger re-fired the Inngest send job on
--    every replay - a prospect billed/sent once, then somehow billed again,
--    would get the confirmation email sent twice. Fixed by adding a
--    was_fresh boolean to the return row (false on replay, true otherwise);
--    the trigger now only fires the send job when was_fresh is true.
--    Requires drop + recreate (adding a return column changes the function's
--    return type, which `create or replace` cannot do in place - the exact
--    gotcha this codebase has already been burned by once, see 000141's own
--    comment on this).
--
-- 3. get_prospect_confirmation_send_payload's guardian-email subquery
--    ordered by is_primary_contact/created_at only, never filtering for
--    g.email is not null - if the primary-contact guardian had no email but
--    a secondary guardian did, the function still returned null, and the
--    send job wrongly reported PROSPECT_CONFIRMATION_NO_RECIPIENT_EMAIL
--    after the credit was already spent. Fixed: only guardians who actually
--    have an email are eligible at all, primary-contact preferred among
--    those. Same signature/return shape, so `create or replace` is safe
--    here (only the body changes).
--
-- 4. bill_prospect_application_confirmation never verified p_prospect_id
--    actually belongs to p_tenant_id - low practical risk given today's
--    single, internally-trusted caller, but matches this codebase's own
--    "definer function bypasses RLS, re-verify everything" convention
--    (000059's own header comment) to add explicit defense in depth.
-- ---------------------------------------------------------------------------

drop function if exists public.bill_prospect_application_confirmation(uuid, uuid);

create or replace function public.bill_prospect_application_confirmation(
  p_tenant_id uuid,
  p_prospect_id uuid
)
returns table (
  status text,
  confirmation_id uuid,
  ledger_entry_id uuid,
  new_balance numeric,
  was_fresh boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing_id uuid;
  v_existing_status text;
  v_existing_ledger_entry_id uuid;
  v_balance numeric;
  v_ledger_entry_id uuid;
  v_confirmation_id uuid;
begin
  -- Serializes concurrent calls for the same prospect_id within this
  -- transaction - held until commit/rollback, released automatically.
  -- Two-int-key form namespaces this lock's keyspace away from any other
  -- advisory lock usage in this codebase, reducing hash-collision risk
  -- versus a single bigint key.
  perform pg_advisory_xact_lock(hashtext('prospect_confirmation'), hashtext(p_prospect_id::text));

  if not exists (
    select 1 from public.prospects p
    where p.id = p_prospect_id and p.tenant_id = p_tenant_id
  ) then
    raise exception 'PROSPECT_CONFIRMATION_TENANT_MISMATCH';
  end if;

  -- Idempotent: a second attempt for a prospect already processed replays
  -- the original outcome rather than re-billing or erroring. Matches
  -- queue_broadcast's own idempotent-replay posture, keyed on prospect_id
  -- (the natural, stable key here) instead of a client-supplied
  -- idempotency key - there is no client session to have generated one.
  -- was_fresh=false signals the caller this is a replay, not a new bill -
  -- the TS trigger uses this to avoid re-firing the send job.
  select pac.id, pac.status, pac.ledger_entry_id
  into v_existing_id, v_existing_status, v_existing_ledger_entry_id
  from public.prospect_application_confirmations pac
  where pac.prospect_id = p_prospect_id;

  if v_existing_status is not null then
    select public.broadcast_credit_ledger_balance(p_tenant_id) into v_balance;
    return query select v_existing_status, v_existing_id, v_existing_ledger_entry_id, v_balance, false;
    return;
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'email_broadcasting') then
    insert into public.prospect_application_confirmations (tenant_id, prospect_id, status)
    values (p_tenant_id, p_prospect_id, 'module_inactive')
    returning id into v_confirmation_id;

    return query select 'module_inactive'::text, v_confirmation_id, null::uuid, null::numeric, true;
    return;
  end if;

  select public.broadcast_credit_ledger_balance(p_tenant_id) into v_balance;

  if v_balance < 1 then
    -- Insufficient credits is a normal outcome, not an exception - matches
    -- queue_broadcast's own blocked_attempt posture exactly.
    insert into public.broadcast_credit_ledger (tenant_id, entry_type, amount, granted_by_profile_id, note, idempotency_key)
    values (
      p_tenant_id, 'blocked_attempt', 0, null,
      'Prospect application confirmation blocked: insufficient credits (prospect ' || p_prospect_id || ')',
      gen_random_uuid()
    )
    returning id into v_ledger_entry_id;

    insert into public.prospect_application_confirmations (tenant_id, prospect_id, status, ledger_entry_id)
    values (p_tenant_id, p_prospect_id, 'blocked', v_ledger_entry_id)
    returning id into v_confirmation_id;

    select public.broadcast_credit_ledger_balance(p_tenant_id) into v_balance;
    return query select 'blocked'::text, v_confirmation_id, v_ledger_entry_id, v_balance, true;
    return;
  end if;

  insert into public.broadcast_credit_ledger (tenant_id, entry_type, amount, granted_by_profile_id, note, idempotency_key)
  values (
    p_tenant_id, 'spend', -1, null,
    'Prospect application confirmation (prospect ' || p_prospect_id || ')',
    gen_random_uuid()
  )
  returning id into v_ledger_entry_id;

  insert into public.prospect_application_confirmations (tenant_id, prospect_id, status, ledger_entry_id)
  values (p_tenant_id, p_prospect_id, 'sent', v_ledger_entry_id)
  returning id into v_confirmation_id;

  select public.broadcast_credit_ledger_balance(p_tenant_id) into v_balance;
  return query select 'sent'::text, v_confirmation_id, v_ledger_entry_id, v_balance, true;
end;
$$;

revoke execute on function public.bill_prospect_application_confirmation(uuid, uuid) from public;
revoke execute on function public.bill_prospect_application_confirmation(uuid, uuid) from anon;
revoke execute on function public.bill_prospect_application_confirmation(uuid, uuid) from authenticated;
grant execute on function public.bill_prospect_application_confirmation(uuid, uuid) to service_role;

-- Same signature and return shape as before - only the guardian-email
-- resolution logic changes, so `create or replace` in place is safe here.
create or replace function public.get_prospect_confirmation_send_payload(
  p_confirmation_id uuid
)
returns table (
  tenant_id uuid,
  prospect_id uuid,
  first_name text,
  last_name text,
  email text,
  guardian_email text
)
language sql
security definer
set search_path = public
as $$
  select
    pac.tenant_id,
    p.id,
    p.first_name,
    p.last_name,
    p.email,
    (
      select g.email
      from public.prospect_guardians pg
      join public.guardians g on g.id = pg.guardian_id
      where pg.prospect_id = p.id
        and g.email is not null
      order by pg.is_primary_contact desc, pg.created_at asc
      limit 1
    )
  from public.prospect_application_confirmations pac
  join public.prospects p on p.id = pac.prospect_id
  where pac.id = p_confirmation_id;
$$;

revoke execute on function public.get_prospect_confirmation_send_payload(uuid) from public;
revoke execute on function public.get_prospect_confirmation_send_payload(uuid) from anon;
revoke execute on function public.get_prospect_confirmation_send_payload(uuid) from authenticated;
grant execute on function public.get_prospect_confirmation_send_payload(uuid) to service_role;
