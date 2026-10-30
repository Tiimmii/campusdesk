-- S14-3 (Epic 10, Story 10.3): Compose and send targeted broadcasts.
--
-- Two atomicity domains, deliberately kept separate (see this story's own
-- Context Dev Notes): billing is a fast, atomic RPC (this migration);
-- actually sending potentially hundreds of emails is a slow background
-- Inngest job (src/lib/inngest/functions/broadcast-send.ts) triggered by
-- the TS Server Action AFTER this RPC returns 'queued' - Postgres cannot
-- reach out to Inngest directly, matching how staff-bulk-import's own
-- trigger function is a plain TS call, not something the DB does.
--
-- "Insufficient credits" is a normal business outcome, not an exception:
-- raising an exception would roll back the whole transaction, including
-- the blocked_attempt ledger row this design deliberately wants to
-- persist (matching 000137's own entry_type design intent - a blocked
-- attempt is real, auditable activity). So queue_broadcast returns
-- status='blocked' as data, not an error - only genuine input/auth
-- failures (forbidden, invalid recipient, empty audience, tenant not
-- found, reused idempotency key with a different payload) raise.

-- ---------------------------------------------------------------------------
-- Permission (belongs in this migration, not the seed file - broadcast
-- credits' own permissions already established this precedent in 000137
-- after getting it wrong once; not repeating that mistake here).
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('broadcast.send', 'email_broadcasting', 'broadcast', 'send', 'Compose and send a targeted email broadcast, spending broadcast credits.', 'sensitive')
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

-- Self-sufficient against the from-scratch reset ordering bug (000137's
-- own header comment explains this in full) for the specific role
-- templates this mapping needs - not the whole catalog.
with role_rows(slug, display_name, description, template_scope, display_order) as (
  values
    ('school_administrator', 'School Administrator', 'Primary school administrator for tenant setup and operations.', 'tenant', 20),
    ('ict_administrator', 'ICT Administrator', 'School technical administrator for users, access, and configuration support.', 'tenant', 30),
    ('admissions_officer', 'Admissions Officer', 'Admissions team member for tenant admissions workflows when enabled.', 'tenant', 70)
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

-- admissions_officer -> broadcast_credits.view (in addition to broadcast.send
-- below): communication-history viewing on this same page reuses that
-- permission (see broadcasts_select_permitted's own comment) rather than a
-- new one - without this grant, an Admissions Officer could send a
-- broadcast but not see it (or the ledger) on the very page that sending
-- redirects to (a real gap caught in code review; broadcast_credits.view
-- was only granted to school_administrator/ict_administrator in 000137,
-- written before admissions_officer had any broadcast-related permission at
-- all). Granted here, not 000137: admissions_officer's own role_templates
-- row doesn't exist until this migration (see 000137's own role_rows
-- comment on why it only declares the 3 roles its own mapping needs) - a
-- fresh `db reset` would insert zero rows if this join ran before that.
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'broadcast.send', true),
    ('ict_administrator', 'broadcast.send', true),
    ('admissions_officer', 'broadcast.send', true),
    ('admissions_officer', 'broadcast_credits.view', true)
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
-- broadcasts
-- ---------------------------------------------------------------------------

-- status: 'blocked' (insufficient credits, no send attempted) and
-- 'queued'/'sending'/'sent'/'failed' are this story's own flow.
-- 'pending_approval' is reserved, unused by this story - see Context Dev
-- Notes for the future Epic 12 dual-sign-off seam this makes room for.
create table public.broadcasts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  sent_by_profile_id uuid references public.user_profiles(id) on delete set null,
  subject text not null,
  body text not null,
  audience_label text not null,
  recipient_count integer not null,
  credits_spent integer not null default 0,
  status text not null default 'queued'
    check (status in ('pending_approval', 'queued', 'sending', 'sent', 'failed', 'blocked')),
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint broadcasts_recipient_count_non_negative check (recipient_count >= 0),
  constraint broadcasts_credits_spent_non_negative check (credits_spent >= 0),
  constraint broadcasts_tenant_idempotency_key unique (tenant_id, idempotency_key)
);

create index broadcasts_tenant_id_idx on public.broadcasts (tenant_id, created_at desc);

alter table public.broadcasts enable row level security;

-- Same tenant-side branch shape as broadcast_credit_ledger_select_permitted
-- (000137) - module-active AND permission-granted. Communication-history
-- viewing reuses broadcast_credits.view (this story's own Dev Notes
-- decision), not a new permission code.
create policy broadcasts_select_permitted
on public.broadcasts for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'email_broadcasting')
  and public.has_tenant_permission(tenant_id, 'broadcast_credits.view')
);
revoke all on public.broadcasts from public, anon, authenticated;
grant select on public.broadcasts to authenticated;

-- ---------------------------------------------------------------------------
-- broadcast_recipients
-- ---------------------------------------------------------------------------

-- One row per resolved recipient - drives both the Inngest job's own
-- per-recipient send tracking and (indirectly, via broadcasts.recipient_count)
-- AC3's "how many credits it cost". recipient_id is deliberately NOT a
-- foreign key - recipients are polymorphic (an enrolled user's
-- user_profiles.id, or a Prospect's prospects.id), and no single column
-- can carry a FK to two different tables. email/display_name are snapshots
-- taken at billing time (not a live join) so a later profile edit or
-- deletion can't silently change who the Inngest job actually emails after
-- credits were already spent on a specific, named audience.
create table public.broadcast_recipients (
  id uuid primary key default gen_random_uuid(),
  broadcast_id uuid not null references public.broadcasts(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  -- 'profile' = an enrolled Staff/Student recipient with an active
  -- membership (validated against user_profiles via memberships).
  -- 'guardian' = a Parent, validated directly against public.guardians -
  -- deliberately NOT 'profile', since guardians are reachable via their
  -- own guardians.email column with no account/membership required (see
  -- this story's own Context Dev Notes - corrected mid-research after
  -- initially, wrongly, assuming guardians needed an account like
  -- students do). 'prospect' = validated directly against public.prospects.
  recipient_type text not null check (recipient_type in ('profile', 'guardian', 'prospect')),
  recipient_id uuid not null,
  email text not null,
  display_name text,
  send_status text not null default 'pending'
    check (send_status in ('pending', 'sent', 'failed')),
  send_error text,
  sent_at timestamptz,
  constraint broadcast_recipients_unique_per_broadcast unique (broadcast_id, recipient_type, recipient_id)
);

create index broadcast_recipients_broadcast_id_idx on public.broadcast_recipients (broadcast_id);
create index broadcast_recipients_tenant_id_idx on public.broadcast_recipients (tenant_id);

alter table public.broadcast_recipients enable row level security;

-- Same permission gate as broadcasts itself - viewing recipient-level
-- detail is part of the same communication-history surface, not a
-- separately gated feature.
create policy broadcast_recipients_select_permitted
on public.broadcast_recipients for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'email_broadcasting')
  and public.has_tenant_permission(tenant_id, 'broadcast_credits.view')
);
revoke all on public.broadcast_recipients from public, anon, authenticated;
grant select on public.broadcast_recipients to authenticated;

-- ---------------------------------------------------------------------------
-- queue_broadcast RPC
-- ---------------------------------------------------------------------------

-- Tenant-scoped actor resolution mirrors resolve_finance_actor's exact
-- shape (000052/000055) - the closest precedent for "a school staff member
-- acts within their own tenant" (unlike grant_broadcast_credits, which is
-- an platform-actor-acts-on-a-different-tenant shape - genuinely
-- different auth posture, not reused here). Inlined rather than factored
-- into a shared resolve_broadcast_actor() helper: this story only has one
-- caller, and 000055's own forward-fix documents a real incident caused by
-- `create or replace function` silently creating a second overload instead
-- of replacing one when a helper's signature later changes - inlining
-- avoids that whole class of risk for a single-use function.
create or replace function public.queue_broadcast(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_idempotency_key uuid,
  p_subject text,
  p_body text,
  p_audience_label text,
  p_recipients jsonb
)
returns table (
  broadcast_id uuid,
  status text,
  recipient_count integer,
  credits_spent integer,
  new_balance numeric,
  audit_event_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_membership_id uuid;
  v_broadcast_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_existing_broadcast_id uuid;
  v_existing_status text;
  v_existing_recipient_count integer;
  v_existing_credits_spent integer;
  v_existing_subject text;
  v_existing_body text;
  v_existing_audience_label text;
  v_recipient_count integer;
  v_balance numeric;
  v_broadcast_id uuid;
  v_status text;
  v_credits_spent integer;
  v_new_balance numeric;
  v_audit_event_id uuid;
  v_ledger_idempotency_key uuid;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'BROADCAST_QUEUE_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_tenant.id is null then
    raise exception 'BROADCAST_QUEUE_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'BROADCAST_QUEUE_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'email_broadcasting') then
    raise exception 'BROADCAST_QUEUE_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'broadcast.send') then
    raise exception 'BROADCAST_QUEUE_FORBIDDEN';
  end if;

  select m.id
  into v_membership_id
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_broadcast_module_id
  from public.modules mo
  where mo.slug = 'email_broadcasting'
    and mo.is_active = true;

  if v_broadcast_module_id is null then
    raise exception 'BROADCAST_QUEUE_AUDIT_MODULE_NOT_FOUND';
  end if;

  if p_subject is null or length(trim(p_subject)) = 0 then
    raise exception 'BROADCAST_QUEUE_INVALID_SUBJECT';
  end if;

  if p_body is null or length(trim(p_body)) = 0 then
    raise exception 'BROADCAST_QUEUE_INVALID_BODY';
  end if;

  -- Idempotency-key-first, same convention as grant_broadcast_credits
  -- (000137): a resubmission with the same key and an identical payload is
  -- a safe no-op; a mismatched payload under a reused key raises rather
  -- than silently replaying the old result. Exception: a previously
  -- `'blocked'` broadcast is NOT a terminal state to replay verbatim - a
  -- retry (same key, same payload) after Platform tops up credits must be
  -- able to actually succeed, not be handed the exact same stale `blocked`
  -- result forever (a real bug caught in code review: nothing about the
  -- original replay logic distinguished "already fully processed, never
  -- touch again" from "was blocked, retry is the whole point"). Every
  -- other status (`queued`/`sending`/`sent`/`failed`) IS terminal and
  -- replays as before - only `blocked` falls through to re-validate and
  -- re-attempt, updating the existing row in place rather than inserting a
  -- second one (the `unique (tenant_id, idempotency_key)` constraint would
  -- reject a second insert anyway).
  select b.id, b.status, b.recipient_count, b.credits_spent, b.subject, b.body, b.audience_label
  into v_existing_broadcast_id, v_existing_status, v_existing_recipient_count,
    v_existing_credits_spent, v_existing_subject, v_existing_body, v_existing_audience_label
  from public.broadcasts b
  where b.tenant_id = p_tenant_id
    and b.idempotency_key = p_idempotency_key;

  if v_existing_broadcast_id is not null then
    if v_existing_subject is distinct from p_subject
      or v_existing_body is distinct from p_body
      or v_existing_audience_label is distinct from p_audience_label
    then
      raise exception 'BROADCAST_QUEUE_IDEMPOTENCY_KEY_REUSED';
    end if;

    if v_existing_status is distinct from 'blocked' then
      select public.broadcast_credit_ledger_balance(p_tenant_id) into v_new_balance;

      return query
      select v_existing_broadcast_id, v_existing_status, v_existing_recipient_count,
        v_existing_credits_spent, v_new_balance, null::uuid;
      return;
    end if;
    -- else: v_existing_status = 'blocked' - fall through to re-validate
    -- recipients and re-attempt below. v_existing_broadcast_id remaining
    -- non-null signals the insert branches further down to UPDATE this row
    -- instead of inserting a new one. The blocked path never persisted any
    -- broadcast_recipients rows (see below), so there is nothing to clean
    -- up from the prior attempt.
  end if;

  -- broadcast_credit_ledger has its own `unique (tenant_id,
  -- idempotency_key)` constraint (000137), separate from broadcasts' own -
  -- the original blocked_attempt row already consumed p_idempotency_key
  -- there, so a retry's ledger write (blocked_attempt again, or the
  -- eventual spend) needs a fresh key of its own, or it collides with that
  -- earlier row (a real bug caught by pgTAP actually running this path).
  -- A fresh retry is a logically distinct ledger event anyway - only a
  -- non-retry (fresh) call keeps using p_idempotency_key directly, exactly
  -- as before.
  v_ledger_idempotency_key := case
    when v_existing_broadcast_id is not null then gen_random_uuid()
    else p_idempotency_key
  end;

  -- Validate and deduplicate the submitted recipient list. Each entry must
  -- name a real, tenant-scoped, deliverable recipient - this RPC validates
  -- the client's selection, it does not independently resolve an audience
  -- from a category (see Context Dev Notes: the filter+tick UI already
  -- did that resolution; re-deriving it here would let the two drift).
  --
  -- `if not exists` + `truncate` rather than a bare `create temporary
  -- table ... on commit drop`: PostgREST gives each RPC call its own
  -- transaction in production, but that assumption doesn't hold for every
  -- caller (a multi-call pgTAP test transaction hit this directly - two
  -- `queue_broadcast` calls in the same transaction failed with "relation
  -- already exists" on the second, since `on commit drop` only clears at
  -- transaction end, not per call). This is robust either way.
  --
  -- recipient_id is nullable here (not `not null`) so a malformed payload
  -- entry with a missing/null id surfaces through this function's own
  -- `BROADCAST_QUEUE_INVALID_RECIPIENT` check below, not a raw Postgres
  -- constraint violation - the Zod-validated Server Action already
  -- guarantees a non-null uuid, but the RPC is this codebase's real
  -- security boundary (matches this migration's own established posture
  -- elsewhere), and a direct RPC call bypassing that layer should still
  -- get a mapped error, not a raw exception.
  create temporary table if not exists tmp_broadcast_recipients (
    recipient_type text not null,
    recipient_id uuid,
    email text not null,
    display_name text
  );
  truncate tmp_broadcast_recipients;

  insert into tmp_broadcast_recipients (recipient_type, recipient_id, email, display_name)
  select distinct on (r.recipient_type, r.recipient_id)
    r.recipient_type, r.recipient_id, r.email, r.display_name
  from jsonb_to_recordset(p_recipients) as r(
    recipient_type text, recipient_id uuid, email text, display_name text
  );

  if not exists (select 1 from tmp_broadcast_recipients) then
    raise exception 'BROADCAST_QUEUE_EMPTY_AUDIENCE';
  end if;

  if exists (
    select 1 from tmp_broadcast_recipients t
    where t.recipient_type not in ('profile', 'guardian', 'prospect')
      or t.recipient_id is null
      or t.email is null or length(trim(t.email)) = 0
  ) then
    raise exception 'BROADCAST_QUEUE_INVALID_RECIPIENT';
  end if;

  select count(*) into v_recipient_count from tmp_broadcast_recipients;

  -- Defense-in-depth cap matching the Zod schema's own max() - the RPC is
  -- this codebase's real security boundary, not just the client-side
  -- schema (same posture as every other validation in this function).
  -- Checked here, before the per-row existence/email-match subqueries
  -- below, so an oversized payload fails fast rather than running those
  -- subqueries against thousands of rows first.
  if v_recipient_count > 5000 then
    raise exception 'BROADCAST_QUEUE_TOO_MANY_RECIPIENTS';
  end if;

  -- Each branch below also confirms the submitted email matches the
  -- canonical email on file for that id, not just that the id itself
  -- exists - without this, a client could submit a real recipient's id
  -- (passing the existence check) paired with an arbitrary email address,
  -- billing that recipient's credits while actually delivering the
  -- message somewhere else entirely (a real gap caught in code review).
  if exists (
    select 1 from tmp_broadcast_recipients t
    where t.recipient_type = 'profile'
      and not exists (
        select 1 from public.memberships m
        join public.user_profiles up on up.id = m.user_profile_id
        where m.tenant_id = p_tenant_id
          and up.id = t.recipient_id
          and m.status = 'active'
          and m.deleted_at is null
          and up.status = 'active'
          and up.deleted_at is null
          and lower(trim(up.email)) = lower(trim(t.email))
      )
  ) then
    raise exception 'BROADCAST_QUEUE_INVALID_RECIPIENT';
  end if;

  -- Guardians need no membership/account - reachable via guardians.email
  -- directly (see this story's own Context Dev Notes).
  if exists (
    select 1 from tmp_broadcast_recipients t
    where t.recipient_type = 'guardian'
      and not exists (
        select 1 from public.guardians g
        where g.tenant_id = p_tenant_id
          and g.id = t.recipient_id
          and g.deleted_at is null
          and lower(trim(g.email)) = lower(trim(t.email))
      )
  ) then
    raise exception 'BROADCAST_QUEUE_INVALID_RECIPIENT';
  end if;

  if exists (
    select 1 from tmp_broadcast_recipients t
    where t.recipient_type = 'prospect'
      and not exists (
        select 1 from public.prospects p
        where p.tenant_id = p_tenant_id
          and p.id = t.recipient_id
          and lower(trim(p.email)) = lower(trim(t.email))
      )
  ) then
    raise exception 'BROADCAST_QUEUE_INVALID_RECIPIENT';
  end if;

  select public.broadcast_credit_ledger_balance(p_tenant_id) into v_balance;

  if v_balance < v_recipient_count then
    -- Insufficient credits is a normal outcome, not an exception (see this
    -- file's own header comment) - the blocked_attempt ledger row and the
    -- broadcasts row must both persist even though nothing gets sent.
    insert into public.broadcast_credit_ledger (tenant_id, entry_type, amount, granted_by_profile_id, note, idempotency_key)
    values (p_tenant_id, 'blocked_attempt', 0, v_actor_profile_id,
      'Broadcast blocked: needed ' || v_recipient_count || ' credits, had ' || v_balance, v_ledger_idempotency_key);

    if v_existing_broadcast_id is not null then
      -- Retrying a previously-blocked broadcast that is still blocked -
      -- update the same row rather than inserting a second one.
      update public.broadcasts
      set recipient_count = v_recipient_count, credits_spent = 0,
        status = 'blocked', updated_at = now()
      where id = v_existing_broadcast_id;

      v_broadcast_id := v_existing_broadcast_id;
    else
      insert into public.broadcasts (
        tenant_id, sent_by_profile_id, subject, body, audience_label,
        recipient_count, credits_spent, status, idempotency_key
      )
      values (
        p_tenant_id, v_actor_profile_id, p_subject, p_body, p_audience_label,
        v_recipient_count, 0, 'blocked', p_idempotency_key
      )
      returning id into v_broadcast_id;
    end if;

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, data
    )
    values (
      p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_broadcast_module_id,
      'broadcast.blocked', 'broadcasts', v_broadcast_id, 'denied', 'server_action',
      jsonb_build_object('recipientCount', v_recipient_count, 'balance', v_balance,
        'description', 'A broadcast was blocked because the school did not have enough credits.')
    )
    returning id into v_audit_event_id;

    return query select v_broadcast_id, 'blocked'::text, v_recipient_count, 0, v_balance, v_audit_event_id;
    return;
  end if;

  insert into public.broadcast_credit_ledger (tenant_id, entry_type, amount, granted_by_profile_id, note, idempotency_key)
  values (p_tenant_id, 'spend', -v_recipient_count, v_actor_profile_id,
    'Broadcast: ' || p_subject, v_ledger_idempotency_key);

  if v_existing_broadcast_id is not null then
    -- Retrying a previously-blocked broadcast that now has enough credits
    -- - update the same row rather than inserting a second one.
    update public.broadcasts
    set recipient_count = v_recipient_count, credits_spent = v_recipient_count,
      status = 'queued', updated_at = now()
    where id = v_existing_broadcast_id;

    v_broadcast_id := v_existing_broadcast_id;
  else
    insert into public.broadcasts (
      tenant_id, sent_by_profile_id, subject, body, audience_label,
      recipient_count, credits_spent, status, idempotency_key
    )
    values (
      p_tenant_id, v_actor_profile_id, p_subject, p_body, p_audience_label,
      v_recipient_count, v_recipient_count, 'queued', p_idempotency_key
    )
    returning id into v_broadcast_id;
  end if;

  insert into public.broadcast_recipients (broadcast_id, tenant_id, recipient_type, recipient_id, email, display_name)
  select v_broadcast_id, p_tenant_id, t.recipient_type, t.recipient_id, t.email, t.display_name
  from tmp_broadcast_recipients t;

  select public.broadcast_credit_ledger_balance(p_tenant_id) into v_new_balance;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_broadcast_module_id,
    'broadcast.queued', 'broadcasts', v_broadcast_id, 'success', 'server_action',
    jsonb_build_object('recipientCount', v_recipient_count, 'creditsSpent', v_recipient_count, 'newBalance', v_new_balance),
    jsonb_build_object('subject', p_subject, 'audienceLabel', p_audience_label,
      'description', 'A broadcast was queued and billed; sending happens asynchronously.')
  )
  returning id into v_audit_event_id;

  return query select v_broadcast_id, 'queued'::text, v_recipient_count, v_recipient_count, v_new_balance, v_audit_event_id;
end;
$$;

revoke execute on function public.queue_broadcast(uuid, text, uuid, text, text, text, jsonb) from public;
revoke execute on function public.queue_broadcast(uuid, text, uuid, text, text, text, jsonb) from anon;
grant execute on function public.queue_broadcast(uuid, text, uuid, text, text, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- record_broadcast_send_results RPC
-- ---------------------------------------------------------------------------

-- Called by the Inngest background job to record per-recipient outcomes in
-- bulk (one call per batch, not one per recipient - hundreds of individual
-- round trips would be wasteful). security definer + service-role-only:
-- 000023_bulk_staff_import.sql's own header comment documents, from a real
-- "permission denied for table" incident, that service_role does NOT get
-- implicit table write access in this codebase and every service-role
-- consumer goes through an RPC instead of a direct table write - matched
-- here rather than having the Inngest job UPDATE broadcast_recipients
-- directly with its service-role client.
create or replace function public.record_broadcast_send_results(
  p_broadcast_id uuid,
  p_results jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.broadcast_recipients br
  set send_status = r.send_status,
      send_error = r.send_error,
      sent_at = case when r.send_status = 'sent' then now() else br.sent_at end
  from jsonb_to_recordset(p_results) as r(
    recipient_type text, recipient_id uuid, send_status text, send_error text
  )
  where br.broadcast_id = p_broadcast_id
    and br.recipient_type = r.recipient_type
    and br.recipient_id = r.recipient_id;
end;
$$;

revoke execute on function public.record_broadcast_send_results(uuid, jsonb) from public;
revoke execute on function public.record_broadcast_send_results(uuid, jsonb) from anon;
revoke execute on function public.record_broadcast_send_results(uuid, jsonb) from authenticated;
grant execute on function public.record_broadcast_send_results(uuid, jsonb) to service_role;

-- Also update broadcasts.status to 'sending' once the job actually starts
-- processing (queued -> sending is a simple status flip, no need for a
-- dedicated RPC just for that one column) - matches complete_broadcast_send's
-- service-role-only posture.
create or replace function public.mark_broadcast_sending(
  p_broadcast_id uuid
)
returns void
language sql
security definer
set search_path = public
as $$
  update public.broadcasts set status = 'sending', updated_at = now()
  where id = p_broadcast_id and status = 'queued';
$$;

revoke execute on function public.mark_broadcast_sending(uuid) from public;
revoke execute on function public.mark_broadcast_sending(uuid) from anon;
revoke execute on function public.mark_broadcast_sending(uuid) from authenticated;
grant execute on function public.mark_broadcast_sending(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- complete_broadcast_send RPC
-- ---------------------------------------------------------------------------

-- Called once by the Inngest background job after every broadcast_recipients
-- row has been attempted - mirrors complete_staff_bulk_import_job's shape
-- (000023/000025): the job reports final per-recipient outcomes (already
-- written directly to broadcast_recipients by the job itself, row by row,
-- as sends complete - not batched here), and this RPC just resolves the
-- broadcasts row's own terminal status from what's already there.
-- security definer + service-role-only (the Inngest job runs with the
-- service-role client, never a user session) - not exposed to
-- `authenticated` at all, unlike queue_broadcast.
create or replace function public.complete_broadcast_send(
  p_broadcast_id uuid
)
returns table (
  broadcast_id uuid,
  status text,
  sent_count integer,
  failed_count integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sent_count integer;
  v_failed_count integer;
  v_pending_count integer;
  v_status text;
begin
  select
    count(*) filter (where br.send_status = 'sent'),
    count(*) filter (where br.send_status = 'failed'),
    count(*) filter (where br.send_status = 'pending')
  into v_sent_count, v_failed_count, v_pending_count
  from public.broadcast_recipients br
  where br.broadcast_id = p_broadcast_id;

  if v_pending_count > 0 then
    raise exception 'BROADCAST_COMPLETE_RECIPIENTS_STILL_PENDING';
  end if;

  -- All-or-nothing distinction: if EVERY recipient failed, the broadcast
  -- itself failed; any successful send counts the whole broadcast as sent
  -- (a partial-failure broadcast is still "sent" from the sender's
  -- perspective - recipient-level detail is available via
  -- broadcast_recipients for anyone who needs to see which ones bounced).
  v_status := case when v_sent_count > 0 then 'sent' else 'failed' end;

  update public.broadcasts
  set status = v_status, updated_at = now()
  where id = p_broadcast_id;

  return query select p_broadcast_id, v_status, v_sent_count, v_failed_count;
end;
$$;

revoke execute on function public.complete_broadcast_send(uuid) from public;
revoke execute on function public.complete_broadcast_send(uuid) from anon;
revoke execute on function public.complete_broadcast_send(uuid) from authenticated;
grant execute on function public.complete_broadcast_send(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- get_tenant_branding_for_send RPC
-- ---------------------------------------------------------------------------

-- The Inngest job needs the sending tenant's display name and branding
-- (logo path, colors) to render EmailLayout per recipient - service_role
-- has no implicit SELECT on public.tenants (same gap this migration's
-- other service-role RPCs already worked around), and a tenants table has
-- far more sensitive columns than a single-tenant SELECT grant would be
-- comfortable exposing wholesale (unlike role_templates' precedent in
-- 000023, which is a genuinely non-sensitive global catalog). Returns only
-- what a branded email actually needs, for exactly one tenant.
create or replace function public.get_tenant_branding_for_send(
  p_tenant_id uuid
)
returns table (
  display_name text,
  branding_metadata jsonb
)
language sql
security definer
set search_path = public
as $$
  select t.display_name, t.metadata->'branding'
  from public.tenants t
  where t.id = p_tenant_id;
$$;

revoke execute on function public.get_tenant_branding_for_send(uuid) from public;
revoke execute on function public.get_tenant_branding_for_send(uuid) from anon;
revoke execute on function public.get_tenant_branding_for_send(uuid) from authenticated;
grant execute on function public.get_tenant_branding_for_send(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- get_broadcast_send_payload RPC
-- ---------------------------------------------------------------------------

-- Same service_role-has-no-implicit-table-SELECT gap as this migration's
-- other service-role RPCs - the Inngest job reads the broadcast's own
-- subject/body plus every one of its recipients through this single call
-- rather than direct table reads.
create or replace function public.get_broadcast_send_payload(
  p_broadcast_id uuid
)
returns table (
  subject text,
  body text,
  tenant_id uuid,
  recipient_type text,
  recipient_id uuid,
  email text,
  display_name text
)
language sql
security definer
set search_path = public
as $$
  select b.subject, b.body, b.tenant_id, br.recipient_type, br.recipient_id, br.email, br.display_name
  from public.broadcasts b
  join public.broadcast_recipients br on br.broadcast_id = b.id
  where b.id = p_broadcast_id
  order by br.recipient_type, br.recipient_id;
$$;

revoke execute on function public.get_broadcast_send_payload(uuid) from public;
revoke execute on function public.get_broadcast_send_payload(uuid) from anon;
revoke execute on function public.get_broadcast_send_payload(uuid) from authenticated;
grant execute on function public.get_broadcast_send_payload(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- fail_all_pending_broadcast_recipients RPC
-- ---------------------------------------------------------------------------

-- Catch-all for the Inngest job's own top-level failure handler: if
-- something throws before every recipient was individually attempted (a
-- crashed payload/branding load, an unexpected error outside the per-
-- recipient step), there is no reliable per-recipient result list to pass
-- to record_broadcast_send_results - this marks whatever is still 'pending'
-- as 'failed' in one call, so complete_broadcast_send's own
-- still-pending guard can always resolve the broadcast to a terminal
-- status, matching staff-bulk-import.ts's own "never leave a job stuck"
-- requirement.
create or replace function public.fail_all_pending_broadcast_recipients(
  p_broadcast_id uuid,
  p_error text
)
returns void
language sql
security definer
set search_path = public
as $$
  update public.broadcast_recipients
  set send_status = 'failed', send_error = coalesce(send_error, p_error)
  where broadcast_id = p_broadcast_id and send_status = 'pending';
$$;

revoke execute on function public.fail_all_pending_broadcast_recipients(uuid, text) from public;
revoke execute on function public.fail_all_pending_broadcast_recipients(uuid, text) from anon;
revoke execute on function public.fail_all_pending_broadcast_recipients(uuid, text) from authenticated;
grant execute on function public.fail_all_pending_broadcast_recipients(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- staff_directory: expose user_profiles.id
-- ---------------------------------------------------------------------------

-- The broadcast recipient picker (Staff audience) needs the underlying
-- user_profiles.id to submit as a 'profile'-type recipient to
-- queue_broadcast (which validates against user_profiles.id via
-- memberships, not memberships.id) - staff_directory.id is the
-- MEMBERSHIP's id (000033's own view definition), not the profile's.
-- `create or replace view` requires every existing column to stay in the
-- same position/type - this only appends a new one, safe for every
-- existing consumer of the view.
create or replace view public.staff_directory
with (security_invoker = true) as
select
  m.id,
  m.tenant_id,
  m.role_template_id,
  m.scope,
  m.deleted_at,
  m.created_at,
  up.display_name,
  up.email,
  m.invitation_status,
  m.status as membership_status,
  up.status as profile_status,
  up.id as user_profile_id
from public.memberships m
join public.user_profiles up on up.id = m.user_profile_id;

comment on view public.staff_directory
is 'Read-only flattening of memberships + user_profiles for the Staff table - exists so display_name/email can be searched, filtered, and ordered as genuine top-level columns instead of a PostgREST embed (embeds cannot correctly filter/order the parent row set - see 000033''s migration header comment). user_profile_id (000138) is separate from this view''s own `id` (the membership id) - needed to identify the underlying account for broadcast recipient targeting. Not used for writes; all staff/membership mutations still go through the existing security-definer RPCs against the base tables.';
