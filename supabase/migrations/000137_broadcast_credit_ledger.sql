-- S14-2 (Epic 10, Story 10.2): Broadcast credit ledger and balance visibility.
--
-- Real, pre-existing bug discovered while testing this migration locally
-- (`supabase db reset`), not introduced by this story: migrations apply
-- BEFORE `supabase/seeds/001_platform_catalog.sql` on a fresh reset, so any
-- migration that inserts a permission row joined against a module by slug
-- can only see modules that existed in the ORIGINAL seed - a module or
-- permission added by a LATER migration's own insert (like this one, or
-- like 000054_finance_manual_payments.sql's finance.payments.* permissions,
-- confirmed to have the identical problem) silently inserts zero rows on a
-- from-scratch reset, because the join finds nothing yet. This has
-- apparently never been noticed because the live linked project was never
-- fully reset from scratch with the complete migration history in one
-- pass - it was seeded once, early, then grew incrementally, so every
-- later migration's module reference already resolved by the time it
-- actually ran against that specific database. A fresh reset (new
-- environment, CI, a wiped local Docker volume) doesn't get that same
-- ordering luck. Out of scope to fix generally (pre-existing, affects
-- other migrations too - flagged in this story's Debug Log/deferred-work),
-- but this migration is made self-sufficient against it below: it inserts
-- its own `email_broadcasting` module row directly (same idempotent
-- `on conflict (slug) do update` shape as the seed file), rather than
-- assuming the seed file's copy of that same row has already run. The
-- seed file also keeps its own copy (catalog stays the readable, canonical
-- record of what modules exist) - the two are order-independent and
-- idempotent against each other.
--
-- The role_template_permissions mapping insert below has the identical
-- problem one level deeper: it joins against public.role_templates, which
-- (unlike email_broadcasting) is NOT this story's own data - it's the
-- foundational role catalog every migration implicitly depends on, seeded
-- once in 001_platform_catalog.sql. First attempt at this migration left it
-- unpatched on the theory that duplicating that catalog here would be scope
-- creep - but that produced a genuinely failing pgTAP suite on every
-- from-scratch `db reset` (the RLS tests below have nothing to check
-- against, since the grant/view permissions never actually get mapped to
-- any role template), which is not an acceptable state to ship a story in.
-- Reversed that call: the three specific role_template rows this mapping
-- needs (`platform_super_admin`, `school_administrator`, `ict_administrator`)
-- are inserted below using their exact canonical values from the seed file,
-- with the same idempotent `on conflict (slug) do update` shape - harmless
-- in any real environment (the seed's own copy just refreshes identical
-- values), and unlike re-inserting the *entire* role catalog, this only
-- self-sufficiently guarantees the rows this migration's own inserts
-- directly depend on.
--
-- Code-review pass (same story): grant_broadcast_credits() was restructured
-- to resolve and validate the target tenant BEFORE the idempotency lookup
-- (previously only the fresh-insert path did this, so a replay could echo
-- back an unvalidated tenant_slug); the concurrent-race unique_violation
-- handler now re-checks amount/note match too (previously only the
-- pre-check branch did); amount gained a whole-number/1,000,000 ceiling and
-- note gained a DB-side length constraint (both previously client-only);
-- and a broadcast_credit_ledger_balance() function was added so callers sum
-- server-side instead of fetching every row. See this story's own Review
-- Findings for the full list.

with module_rows(slug, display_name, description, category, is_future_domain) as (
  values
    ('email_broadcasting', 'Email Broadcasting', 'Broadcast credit ledger, targeted email broadcasts, and Prospect-facing email billing domain.', 'domain', false)
)
insert into public.modules (slug, display_name, description, category, is_future_domain)
select slug, display_name, description, category, is_future_domain
from module_rows
on conflict (slug) do update
set display_name = excluded.display_name,
    description = excluded.description,
    category = excluded.category,
    is_future_domain = excluded.is_future_domain,
    updated_at = now();

-- ---------------------------------------------------------------------------
-- Role templates this migration's own mapping depends on (see header comment)
-- ---------------------------------------------------------------------------

with role_rows(slug, display_name, description, template_scope, display_order) as (
  values
    ('platform_super_admin', 'Platform Super Admin', 'Platform operator with Platform administrative authority.', 'platform', 10),
    ('school_administrator', 'School Administrator', 'Primary school administrator for tenant setup and operations.', 'tenant', 20),
    ('ict_administrator', 'ICT Administrator', 'School technical administrator for users, access, and configuration support.', 'tenant', 30)
)
insert into public.role_templates (slug, display_name, description, template_scope, is_system_template, is_assignable, display_order)
select slug, display_name, description, template_scope, true, true, display_order
from role_rows
on conflict (slug) do update
set display_name = excluded.display_name,
    description = excluded.description,
    template_scope = excluded.template_scope,
    is_system_template = true,
    is_assignable = true,
    display_order = excluded.display_order,
    updated_at = now();

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('broadcast_credits.grant', 'email_broadcasting', 'broadcast_credits', 'grant', 'Grant broadcast credits to a school tenant.', 'critical'),
    ('broadcast_credits.view', 'email_broadcasting', 'broadcast_credits', 'view', 'View a school tenant''s broadcast credit balance and ledger history.', 'standard')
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

-- broadcast_credits.grant is scoped to platform_super_admin only, matching
-- module_activation.manage's own scoping (an Platform-only administrative
-- action, never granted to a tenant-side role template).
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('platform_super_admin', 'broadcast_credits.grant', true),
    ('school_administrator', 'broadcast_credits.view', true),
    ('ict_administrator', 'broadcast_credits.view', true)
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
-- Ledger table
-- ---------------------------------------------------------------------------

-- Append-only. Balance is always computed live via sum(amount), never a
-- cached column - matches this schema's existing finance-balance pattern
-- (public.payments / list_student_fee_balances) exactly. This story only
-- ever writes 'grant' rows; 'spend' and 'blocked_attempt' are Story
-- 10.3/10.5's job, but the entry_type enum accommodates them now so those
-- stories don't need their own schema migration just to add a row type.
create table public.broadcast_credit_ledger (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  entry_type text not null check (entry_type in ('grant', 'spend', 'blocked_attempt')),
  amount numeric not null default 0,
  granted_by_profile_id uuid references public.user_profiles(id) on delete set null,
  note text,
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  constraint broadcast_credit_ledger_grant_amount_positive
    check (entry_type <> 'grant' or amount > 0),
  constraint broadcast_credit_ledger_spend_amount_negative
    check (entry_type <> 'spend' or amount < 0),
  constraint broadcast_credit_ledger_blocked_attempt_amount_zero
    check (entry_type <> 'blocked_attempt' or amount = 0),
  -- Code-review fix: the client caps note at 500 characters, but that is a
  -- UX-layer constraint only - a direct RPC call could otherwise store an
  -- unbounded note. Enforced here too so the DB constraint is the real
  -- guarantee, not just the client's.
  constraint broadcast_credit_ledger_note_length
    check (note is null or char_length(note) <= 500),
  -- Code-review fix: the UI implies whole-number credits (step="1") but
  -- nothing enforced that at the amount check below - a grant could
  -- previously be fractional or arbitrarily large. 1,000,000 is a generous
  -- ceiling for a manually-administered credit grant; revisit if a real
  -- use case needs more.
  constraint broadcast_credit_ledger_grant_amount_bounded
    check (entry_type <> 'grant' or (amount = trunc(amount) and amount <= 1000000)),
  -- Guards a double-submitted grant form (or a client retry after a
  -- network failure/ambiguous outcome) from writing two grants, matching
  -- record_payment's exact idempotency-key convention (000054).
  constraint broadcast_credit_ledger_tenant_idempotency_key
    unique (tenant_id, idempotency_key)
);

create index broadcast_credit_ledger_tenant_id_idx
  on public.broadcast_credit_ledger (tenant_id, created_at desc);

alter table public.broadcast_credit_ledger enable row level security;

-- Tenant-side branch matches public.payments' own RLS policy (000054) -
-- module-active AND permission-granted, both enforced in the policy itself,
-- not just tenant membership. The Platform branch matches audit_events and
-- access_requests (000001) - an unconditional `has_platform_role` OR clause,
-- since Platform granted the credits and needs to see the resulting balance on
-- the tenant detail page without having (or needing) a tenant membership at
-- every school. All writes go through grant_broadcast_credits() (security
-- definer), not direct table access.
create policy broadcast_credit_ledger_select_permitted
on public.broadcast_credit_ledger for select to authenticated
using (
  (
    public.has_active_tenant_module(tenant_id, 'email_broadcasting')
    and public.has_tenant_permission(tenant_id, 'broadcast_credits.view')
  )
  or public.has_platform_role('platform_super_admin')
);
revoke all on public.broadcast_credit_ledger from public, anon, authenticated;
grant select on public.broadcast_credit_ledger to authenticated;

-- Code-review fix: the balance was originally computed by fetching every
-- ledger row to the client and summing in JavaScript - besides being
-- wasteful, PostgREST's default row cap would silently truncate the sum for
-- any tenant whose ledger grows past it, and a query error was
-- indistinguishable from a genuine zero balance. `security invoker` (the
-- default) so RLS still scopes the sum exactly like any other read - a
-- school actor only ever sums what they're already permitted to see, which
-- for this table is always their own tenant's full ledger anyway.
create or replace function public.broadcast_credit_ledger_balance(
  p_tenant_id uuid
)
returns numeric
language sql
stable
as $$
  select coalesce(sum(amount), 0)
  from public.broadcast_credit_ledger
  where tenant_id = p_tenant_id
$$;

revoke execute on function public.broadcast_credit_ledger_balance(uuid)
from public;

revoke execute on function public.broadcast_credit_ledger_balance(uuid)
from anon;

grant execute on function public.broadcast_credit_ledger_balance(uuid)
to authenticated;

-- ---------------------------------------------------------------------------
-- Grant RPC
-- ---------------------------------------------------------------------------

-- Mirrors update_tenant_module_activation's exact authorization/audit shape
-- (supabase/migrations/000005_platform_tenant_module_controls.sql) - the
-- closest existing precedent for "an Platform platform operator performs an
-- action targeting one specific school tenant." No advisory lock: unlike a
-- status toggle (read-modify-write), an append-only ledger insert has
-- nothing to race against - concurrent grants are just concurrent, valid
-- inserts, not a lock-worthy conflict.
--
-- Deliberately has no email_broadcasting module-active check: matching
-- update_tenant_module_activation's own posture, this RPC's job is to
-- enforce WHO can act (has_platform_role), not gate on some other module's
-- activation state. Module-active is enforced at the TS layer (the Server
-- Action passes moduleSlug to requirePermission) and, for reads, by this
-- table's own RLS policy above - not duplicated here.
--
-- Idempotency-key-first, mirroring record_payment's exact convention
-- (000054): a resubmission with the same key and the same payload (a
-- client retry after a network failure/ambiguous outcome) returns the
-- existing grant's result as a safe no-op rather than double-crediting the
-- tenant. A key reused with a *different* amount/note raises
-- BROADCAST_CREDITS_GRANT_IDEMPOTENCY_KEY_REUSED rather than silently
-- returning the old result, which would discard the edit. A genuine
-- concurrent double-submit (two transactions both passing the "no existing
-- row" check before either commits) is caught via the unique_violation
-- exception handler, same shape as record_payment's own handler - and,
-- code-review fix, that handler now re-validates amount/note match too
-- (it originally didn't, unlike the pre-check branch below - a race with a
-- mismatched payload would have silently returned the WINNING
-- transaction's amount/note as if it were the caller's own). The target
-- tenant is now resolved and validated unconditionally, before the
-- idempotency lookup, so a replay's returned tenant_slug is always the
-- tenant's real slug - not the caller's possibly-stale input echoed back
-- (also a code-review fix; the original replay path skipped tenant
-- resolution entirely).
create or replace function public.grant_broadcast_credits(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_idempotency_key uuid,
  p_amount numeric,
  p_note text default null
)
returns table (
  ledger_entry_id uuid,
  tenant_id uuid,
  tenant_slug text,
  amount numeric,
  new_balance numeric,
  granted_at timestamptz,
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
  v_new_balance numeric;
  v_audit_event_id uuid;
begin
  if not public.has_platform_role('platform_super_admin') then
    raise exception 'BROADCAST_CREDITS_GRANT_FORBIDDEN';
  end if;

  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = auth.uid()
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'BROADCAST_CREDITS_GRANT_PROFILE_REQUIRED';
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
    raise exception 'BROADCAST_CREDITS_GRANT_FORBIDDEN';
  end if;

  -- Resolved and validated unconditionally (moved ahead of the idempotency
  -- lookup below, code-review fix) - both the fresh-insert path and a
  -- replay need the tenant's real, current slug, not just a first-grant
  -- validation.
  select *
  into v_target_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.status in ('setup', 'active', 'suspended')
    and t.deleted_at is null;

  if v_target_tenant.id is null then
    raise exception 'BROADCAST_CREDITS_GRANT_TENANT_NOT_FOUND';
  end if;

  select bcl.id, bcl.amount, bcl.note, bcl.created_at
  into v_ledger_entry_id, v_existing_amount, v_existing_note, v_ledger_created_at
  from public.broadcast_credit_ledger bcl
  where bcl.tenant_id = p_tenant_id
    and bcl.idempotency_key = p_idempotency_key;

  if v_ledger_entry_id is not null then
    if v_existing_amount is distinct from p_amount
      or coalesce(v_existing_note, '') is distinct from coalesce(p_note, '')
    then
      raise exception 'BROADCAST_CREDITS_GRANT_IDEMPOTENCY_KEY_REUSED';
    end if;
    v_is_replay := true;
  else
    if p_amount is null or p_amount <= 0 or p_amount <> trunc(p_amount) or p_amount > 1000000 then
      raise exception 'BROADCAST_CREDITS_GRANT_INVALID_AMOUNT';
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
        'grant',
        p_amount,
        v_actor_profile_id,
        p_note,
        p_idempotency_key
      )
      returning id, created_at into v_ledger_entry_id, v_ledger_created_at;
    exception
      when unique_violation then
        -- Genuine concurrent double-submit with the same idempotency key:
        -- the other transaction's insert won the race. Treat it the same
        -- as a safe replay rather than raising - but (code-review fix)
        -- still verify the winning row's payload actually matches this
        -- call's, exactly like the pre-check branch above. Without this, a
        -- key reused with a genuinely different amount/note that happened
        -- to race would have silently returned the OTHER transaction's
        -- amount/note as if it were this caller's own request.
        select bcl.id, bcl.amount, bcl.note, bcl.created_at
        into v_ledger_entry_id, v_existing_amount, v_existing_note, v_ledger_created_at
        from public.broadcast_credit_ledger bcl
        where bcl.tenant_id = p_tenant_id
          and bcl.idempotency_key = p_idempotency_key;

        if v_existing_amount is distinct from p_amount
          or coalesce(v_existing_note, '') is distinct from coalesce(p_note, '')
        then
          raise exception 'BROADCAST_CREDITS_GRANT_IDEMPOTENCY_KEY_REUSED';
        end if;
        v_is_replay := true;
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
      and ae.action = 'broadcast_credits.granted'
    limit 1;
  else
    select m.id
    into v_platform_module_id
    from public.modules m
    where m.slug = 'platform'
      and m.is_active = true;

    if v_platform_module_id is null then
      raise exception 'BROADCAST_CREDITS_GRANT_AUDIT_MODULE_NOT_FOUND';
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
      'broadcast_credits.granted',
      'broadcast_credit_ledger',
      v_ledger_entry_id,
      'success',
      'server_action',
      jsonb_build_object('amount', p_amount, 'newBalance', v_new_balance),
      jsonb_build_object(
        'note', p_note,
        'description', 'Broadcast credits were granted to a school tenant by Platform.'
      )
    )
    returning id into v_audit_event_id;
  end if;

  return query
  select
    v_ledger_entry_id,
    p_tenant_id,
    p_tenant_slug,
    p_amount,
    v_new_balance,
    v_ledger_created_at,
    v_audit_event_id;
end;
$$;

revoke execute on function public.grant_broadcast_credits(uuid, text, uuid, numeric, text)
from public;

revoke execute on function public.grant_broadcast_credits(uuid, text, uuid, numeric, text)
from anon;

grant execute on function public.grant_broadcast_credits(uuid, text, uuid, numeric, text)
to authenticated;
