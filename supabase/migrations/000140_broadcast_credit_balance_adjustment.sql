-- Live feedback (2026-08-24): Platform could grant credits but never take them
-- back - the ledger only ever supported 'grant' (always positive) and
-- 'spend'/'blocked_attempt' (system-written by queue_broadcast). Asking an
-- Platform operator to "grant a negative amount" to correct an over-grant is
-- bad UX and the schema didn't even allow it (broadcast_credit_ledger_
-- grant_amount_positive requires amount > 0 for entry_type = 'grant').
--
-- Fix: a new 'adjustment' entry_type, distinct from both 'grant' (always a
-- fresh top-up) and 'spend' (always an actual broadcast send) - conflating
-- an Platform correction with either would make a school's own ledger history
-- misleading (a 'spend' row with no corresponding broadcast, or a 'grant'
-- row that can't go negative to represent taking credits back). The new
-- set_broadcast_credit_balance RPC gives the operator a "what should the
-- balance be" UX - they type a target balance, the RPC computes the signed
-- delta and posts exactly one 'adjustment' row - they never think in terms
-- of deltas or negative numbers themselves. The ledger stays append-only
-- (architecture.md's own "not a single balance column" decision) - this is
-- a UX layer on top of that design, not a departure from it.

-- ---------------------------------------------------------------------------
-- entry_type: add 'adjustment', with its own amount constraint (unlike
-- grant/spend, an adjustment can be positive OR negative, but never zero -
-- a no-op adjustment isn't worth a ledger row, and the RPC below skips
-- writing one when the computed delta is zero).
-- ---------------------------------------------------------------------------

alter table public.broadcast_credit_ledger
  drop constraint if exists broadcast_credit_ledger_entry_type_check;

alter table public.broadcast_credit_ledger
  add constraint broadcast_credit_ledger_entry_type_check
  check (entry_type in ('grant', 'spend', 'blocked_attempt', 'adjustment'));

alter table public.broadcast_credit_ledger
  add constraint broadcast_credit_ledger_adjustment_amount_bounded
  check (
    entry_type <> 'adjustment'
    or (amount <> 0 and amount = trunc(amount) and abs(amount) <= 1000000)
  );

-- ---------------------------------------------------------------------------
-- set_broadcast_credit_balance RPC
-- ---------------------------------------------------------------------------

-- Mirrors grant_broadcast_credits' exact authorization/idempotency/audit
-- shape (000137) - same actor resolution (platform_super_admin platform
-- membership), same idempotency-key-first pattern, same audit_events
-- posture. The one real difference: the caller supplies a target BALANCE,
-- not a signed amount - this function resolves the tenant's current
-- balance first, computes the delta, and inserts that delta as one
-- 'adjustment' row. If the computed delta is zero (the tenant is already
-- at the requested balance), no row is written and the existing balance is
-- simply returned - matches this codebase's general "don't write a no-op
-- ledger entry" posture.
--
-- Idempotency-key replay comparison is against the STORED delta (like
-- grant_broadcast_credits compares against its own stored amount), not a
-- freshly recomputed one - recomputing against the CURRENT balance on
-- every replay would be wrong if some other legitimate ledger activity
-- (a grant, a spend) happened between the original call and a retry of it;
-- the stored delta is what was actually applied and is what a genuine
-- retry should keep returning.
create or replace function public.set_broadcast_credit_balance(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_idempotency_key uuid,
  p_new_balance numeric,
  p_note text default null
)
returns table (
  ledger_entry_id uuid,
  tenant_id uuid,
  tenant_slug text,
  previous_balance numeric,
  new_balance numeric,
  delta numeric,
  adjusted_at timestamptz,
  audit_event_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_profile_id uuid;
  v_actor_auth_user_id uuid := auth.uid();
  v_platform_membership_id uuid;
  v_target_tenant public.tenants%rowtype;
  v_platform_module_id uuid;
  v_ledger_entry_id uuid;
  v_ledger_created_at timestamptz;
  v_existing_amount numeric;
  v_existing_note text;
  v_is_replay boolean := false;
  v_current_balance numeric;
  v_delta numeric;
  v_new_balance numeric;
  v_audit_event_id uuid;
begin
  if not public.has_platform_role('platform_super_admin') then
    raise exception 'BROADCAST_CREDITS_ADJUST_FORBIDDEN';
  end if;

  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = auth.uid()
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'BROADCAST_CREDITS_ADJUST_PROFILE_REQUIRED';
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
    raise exception 'BROADCAST_CREDITS_ADJUST_FORBIDDEN';
  end if;

  if p_new_balance is null or p_new_balance < 0 or p_new_balance <> trunc(p_new_balance) or p_new_balance > 1000000 then
    raise exception 'BROADCAST_CREDITS_ADJUST_INVALID_BALANCE';
  end if;

  -- Row-locked (for update) so a concurrent grant/spend/adjustment against
  -- this same tenant can't race the current-balance read below - matches
  -- grant_broadcast_credits' own tenant-row lock intent, just made
  -- explicit here since this function's correctness actually depends on
  -- reading a stable balance before computing its own delta.
  select *
  into v_target_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.status in ('setup', 'active', 'suspended')
    and t.deleted_at is null
  for update;

  if v_target_tenant.id is null then
    raise exception 'BROADCAST_CREDITS_ADJUST_TENANT_NOT_FOUND';
  end if;

  select bcl.id, bcl.amount, bcl.note, bcl.created_at
  into v_ledger_entry_id, v_existing_amount, v_existing_note, v_ledger_created_at
  from public.broadcast_credit_ledger bcl
  where bcl.tenant_id = p_tenant_id
    and bcl.idempotency_key = p_idempotency_key;

  if v_ledger_entry_id is not null then
    if coalesce(v_existing_note, '') is distinct from coalesce(p_note, '') then
      raise exception 'BROADCAST_CREDITS_ADJUST_IDEMPOTENCY_KEY_REUSED';
    end if;
    v_is_replay := true;
    v_delta := v_existing_amount;
  else
    select coalesce(sum(bcl.amount), 0)
    into v_current_balance
    from public.broadcast_credit_ledger bcl
    where bcl.tenant_id = p_tenant_id;

    v_delta := p_new_balance - v_current_balance;

    if v_delta = 0 then
      -- Already at the requested balance - nothing to write, return the
      -- current state as-is (no ledger_entry_id, matches "no-op" shape).
      return query
      select
        null::uuid,
        p_tenant_id,
        p_tenant_slug,
        v_current_balance,
        v_current_balance,
        0::numeric,
        now(),
        null::uuid;
      return;
    end if;

    begin
      insert into public.broadcast_credit_ledger (
        tenant_id,
        entry_type,
        amount,
        granted_by_profile_id,
        note,
        idempotency_key
      )
      values (
        p_tenant_id,
        'adjustment',
        v_delta,
        v_actor_profile_id,
        p_note,
        p_idempotency_key
      )
      returning id, created_at into v_ledger_entry_id, v_ledger_created_at;
    exception
      when unique_violation then
        -- Genuine concurrent double-submit with the same idempotency key -
        -- mirrors grant_broadcast_credits' own race-handler shape exactly.
        select bcl.id, bcl.amount, bcl.note, bcl.created_at
        into v_ledger_entry_id, v_existing_amount, v_existing_note, v_ledger_created_at
        from public.broadcast_credit_ledger bcl
        where bcl.tenant_id = p_tenant_id
          and bcl.idempotency_key = p_idempotency_key;

        if coalesce(v_existing_note, '') is distinct from coalesce(p_note, '') then
          raise exception 'BROADCAST_CREDITS_ADJUST_IDEMPOTENCY_KEY_REUSED';
        end if;
        v_is_replay := true;
        v_delta := v_existing_amount;
    end;
  end if;

  select coalesce(sum(bcl.amount), 0)
  into v_new_balance
  from public.broadcast_credit_ledger bcl
  where bcl.tenant_id = p_tenant_id;

  if v_is_replay then
    select ae.id
    into v_audit_event_id
    from public.audit_events ae
    where ae.entity_id = v_ledger_entry_id
      and ae.action = 'broadcast_credits.adjusted'
    limit 1;
  else
    select m.id
    into v_platform_module_id
    from public.modules m
    where m.slug = 'platform'
      and m.is_active = true;

    if v_platform_module_id is null then
      raise exception 'BROADCAST_CREDITS_ADJUST_AUDIT_MODULE_NOT_FOUND';
    end if;

    insert into public.audit_events (
      tenant_id,
      actor_profile_id,
      actor_auth_user_id,
      membership_id,
      module_id,
      action,
      entity_type,
      entity_id,
      outcome,
      source,
      new_values,
      data
    )
    values (
      p_tenant_id,
      v_actor_profile_id,
      v_actor_auth_user_id,
      v_platform_membership_id,
      v_platform_module_id,
      'broadcast_credits.adjusted',
      'broadcast_credit_ledger',
      v_ledger_entry_id,
      'success',
      'server_action',
      jsonb_build_object('delta', v_delta, 'newBalance', v_new_balance),
      jsonb_build_object(
        'note', p_note,
        'description', 'A school tenant''s broadcast credit balance was directly adjusted by Platform.'
      )
    )
    returning id into v_audit_event_id;
  end if;

  return query
  select
    v_ledger_entry_id,
    p_tenant_id,
    p_tenant_slug,
    v_new_balance - v_delta,
    v_new_balance,
    v_delta,
    v_ledger_created_at,
    v_audit_event_id;
end;
$$;

revoke execute on function public.set_broadcast_credit_balance(uuid, text, uuid, numeric, text)
from public;

revoke execute on function public.set_broadcast_credit_balance(uuid, text, uuid, numeric, text)
from anon;

grant execute on function public.set_broadcast_credit_balance(uuid, text, uuid, numeric, text)
to authenticated;

-- broadcast_credits.grant already gates this in the TS layer (same
-- permission code as the existing grant control - both are "Platform manages
-- this school's credits," not two separate capabilities); no new
-- permission code needed.
