-- ---------------------------------------------------------------------------
-- Prospect application confirmation (Story 10.5, Epic 10)
--
-- "As an Platform operator, I want every automatic email sent to a Prospect to
-- draw from the school's credit balance, so that Prospect-facing email is
-- billed consistently whether it's manual or automatic."
--
-- Scope decision, confirmed with the user: this is the "application
-- received" confirmation - fired the moment a Prospect applies through the
-- public admissions portal, not the admissions-decision event Story 10.4
-- already stubbed as a deliberate no-op inside update_prospect_record. That
-- decision hook is untouched by this migration.
--
-- This is a genuinely different authorization shape from every other RPC in
-- the broadcast-credits family: there is no authenticated actor at all. The
-- public admissions submission flow (public-portal-service.ts) runs entirely
-- with the service-role client - no auth.uid(), no session. Every RPC below
-- is service_role-only, mirroring mark_broadcast_sending/
-- record_broadcast_send_results's exact grant shape, not
-- queue_broadcast/grant_broadcast_credits's actor-resolving shape.
-- ---------------------------------------------------------------------------

-- One row per prospect - unique(prospect_id) is the idempotency mechanism.
-- A prospect can only ever apply once through this flow, so a second
-- billing attempt for the same prospect (however it might happen) must
-- never double-spend or double-send.
create table public.prospect_application_confirmations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  status text not null check (status in ('sent', 'blocked', 'module_inactive')),
  ledger_entry_id uuid references public.broadcast_credit_ledger(id) on delete set null,
  email_status text not null default 'pending' check (email_status in ('pending', 'sent', 'failed')),
  send_error text,
  created_at timestamptz not null default now(),
  constraint prospect_application_confirmations_unique_per_prospect unique (prospect_id)
);

create index prospect_application_confirmations_tenant_id_idx on public.prospect_application_confirmations (tenant_id);

alter table public.prospect_application_confirmations enable row level security;

-- Same permission gate as broadcasts/broadcast_attachments (000138/000141) -
-- a staff-facing read surface for this same communication-history area, not
-- a write surface for anyone but the RPCs below.
create policy prospect_application_confirmations_select_permitted
on public.prospect_application_confirmations for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'email_broadcasting')
  and public.has_tenant_permission(tenant_id, 'broadcast_credits.view')
);
revoke all on public.prospect_application_confirmations from public, anon, authenticated;
grant select on public.prospect_application_confirmations to authenticated;

-- ---------------------------------------------------------------------------
-- bill_prospect_application_confirmation RPC
-- ---------------------------------------------------------------------------

-- Called once, right after a public admissions submission creates a
-- prospect row (see prospect-confirmation-trigger.ts). No auth.uid() to
-- resolve - the caller is a Route Handler running as service_role with no
-- session, exactly like create_notification's callers are triggering RPCs
-- rather than direct human actors, except here there is no triggering RPC
-- transaction to piggyback on (public-portal-service.ts is explicitly NOT
-- a single transaction - see its own header comment), so billing happens
-- in its own RPC call after the fact rather than inside the prospect
-- insert itself.
create or replace function public.bill_prospect_application_confirmation(
  p_tenant_id uuid,
  p_prospect_id uuid
)
returns table (
  status text,
  confirmation_id uuid,
  ledger_entry_id uuid,
  new_balance numeric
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
  -- Idempotent: a second attempt for a prospect already processed replays
  -- the original outcome rather than re-billing or erroring. Matches
  -- queue_broadcast's own idempotent-replay posture, keyed on prospect_id
  -- (the natural, stable key here) instead of a client-supplied
  -- idempotency key - there is no client session to have generated one.
  select pac.id, pac.status, pac.ledger_entry_id
  into v_existing_id, v_existing_status, v_existing_ledger_entry_id
  from public.prospect_application_confirmations pac
  where pac.prospect_id = p_prospect_id;

  if v_existing_status is not null then
    select public.broadcast_credit_ledger_balance(p_tenant_id) into v_balance;
    return query select v_existing_status, v_existing_id, v_existing_ledger_entry_id, v_balance;
    return;
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'email_broadcasting') then
    insert into public.prospect_application_confirmations (tenant_id, prospect_id, status)
    values (p_tenant_id, p_prospect_id, 'module_inactive')
    returning id into v_confirmation_id;

    return query select 'module_inactive'::text, v_confirmation_id, null::uuid, null::numeric;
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
    return query select 'blocked'::text, v_confirmation_id, v_ledger_entry_id, v_balance;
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
  return query select 'sent'::text, v_confirmation_id, v_ledger_entry_id, v_balance;
end;
$$;

revoke execute on function public.bill_prospect_application_confirmation(uuid, uuid) from public;
revoke execute on function public.bill_prospect_application_confirmation(uuid, uuid) from anon;
revoke execute on function public.bill_prospect_application_confirmation(uuid, uuid) from authenticated;
grant execute on function public.bill_prospect_application_confirmation(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- get_prospect_confirmation_send_payload RPC
-- ---------------------------------------------------------------------------

-- Same service_role-has-no-implicit-table-SELECT gap as
-- get_broadcast_send_payload (000138) - the Inngest job reads everything it
-- needs to send through this single call. Resolves both possible recipient
-- addresses (the prospect's own email, and their primary-contact
-- guardian's) - the caller decides which to actually use (see
-- prospect-application-confirmation.ts's own recipient-resolution comment).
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

-- ---------------------------------------------------------------------------
-- mark_prospect_confirmation_email_result RPC
-- ---------------------------------------------------------------------------

create or replace function public.mark_prospect_confirmation_email_result(
  p_confirmation_id uuid,
  p_email_status text,
  p_send_error text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_email_status not in ('sent', 'failed') then
    raise exception 'PROSPECT_CONFIRMATION_INVALID_EMAIL_STATUS';
  end if;

  update public.prospect_application_confirmations
  set email_status = p_email_status, send_error = p_send_error
  where id = p_confirmation_id;
end;
$$;

revoke execute on function public.mark_prospect_confirmation_email_result(uuid, text, text) from public;
revoke execute on function public.mark_prospect_confirmation_email_result(uuid, text, text) from anon;
revoke execute on function public.mark_prospect_confirmation_email_result(uuid, text, text) from authenticated;
grant execute on function public.mark_prospect_confirmation_email_result(uuid, text, text) to service_role;
