-- ---------------------------------------------------------------------------
-- Broadcast attachments (Epic 10 live feedback, 2026-08-25)
--
-- "I was also expecting attachments being included in messages to be
-- broadcasted if user wants to" - adds an optional attachments step to
-- Story 10.3's compose flow. Mirrors school-branding's bucket-plus-RLS
-- pattern (000011) for storage, and broadcast_recipients' shape (000138)
-- for the new per-broadcast child table.
--
-- Scope, confirmed with the user: PDF, PNG, JPEG, .docx, .xlsx; 5MB per
-- file (matches examination-media/admissions-documents' own cap); 3 files
-- max per broadcast (keeps the aggregate well under Resend's documented
-- 40MB-per-email limit even with a long message body).
--
-- Files are uploaded client-side *before* the broadcast row exists (the
-- compose wizard only creates it on final submit), so the path is anchored
-- to the client-generated idempotency key rather than a broadcast_id:
-- tenants/{tenant_id}/broadcasts/{idempotency_key}/{file_id}.{ext}
-- queue_broadcast re-validates that every submitted path actually falls
-- under that exact prefix before persisting it - bucket RLS already
-- restricts who can upload under a given tenant_id, but the RPC is this
-- codebase's real security boundary (established posture throughout
-- 000138), and without this check a payload could reference an unrelated
-- object path that happens to live in the same bucket.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'broadcast-attachments',
  'broadcast-attachments',
  false,
  5242880,
  '{application/pdf,image/png,image/jpeg,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet}'
)
on conflict (id) do nothing;

-- Storage RLS: SELECT - any active tenant member reads their own tenant's
-- objects (matches school-branding's broad-read precedent - needed so the
-- compose wizard can preview/re-download what it just uploaded).
create policy broadcast_attachments_select_tenant_member
on storage.objects for select
to authenticated
using (
  bucket_id = 'broadcast-attachments'
  and auth.uid() is not null
  and exists (
    select 1
    from public.memberships m
    join public.user_profiles up on up.id = m.user_profile_id
    where m.tenant_id = (storage.foldername(name))[2]::uuid
      and up.auth_user_id = auth.uid()
      and up.status = 'active'
      and up.deleted_at is null
      and m.status = 'active'
      and m.deleted_at is null
  )
);

-- Storage RLS: INSERT - only actors who can actually send broadcasts may
-- upload an attachment for one.
create policy broadcast_attachments_insert_permitted
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'broadcast-attachments'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'broadcast.send'
  )
);

-- Storage RLS: DELETE - same guard as INSERT (removing an attachment
-- before final submit, e.g. the user changes their mind mid-compose).
create policy broadcast_attachments_delete_permitted
on storage.objects for delete
to authenticated
using (
  bucket_id = 'broadcast-attachments'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'broadcast.send'
  )
);

-- ---------------------------------------------------------------------------
-- broadcast_attachments
-- ---------------------------------------------------------------------------

-- One row per attachment actually persisted against a broadcast. Unique on
-- (broadcast_id, storage_path) so queue_broadcast's own idempotent retry of
-- a previously-blocked broadcast (000138's retry path) can re-insert
-- without erroring, via on conflict do nothing.
create table public.broadcast_attachments (
  id uuid primary key default gen_random_uuid(),
  broadcast_id uuid not null references public.broadcasts(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  storage_path text not null,
  file_name text not null,
  content_type text not null,
  file_size_bytes integer not null,
  created_at timestamptz not null default now(),
  constraint broadcast_attachments_unique_per_broadcast unique (broadcast_id, storage_path),
  constraint broadcast_attachments_file_size_positive check (file_size_bytes > 0)
);

create index broadcast_attachments_broadcast_id_idx on public.broadcast_attachments (broadcast_id);

alter table public.broadcast_attachments enable row level security;

-- Same permission gate as broadcasts/broadcast_recipients (000138) - part
-- of the same communication-history surface, not separately gated.
create policy broadcast_attachments_select_permitted
on public.broadcast_attachments for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'email_broadcasting')
  and public.has_tenant_permission(tenant_id, 'broadcast_credits.view')
);
revoke all on public.broadcast_attachments from public, anon, authenticated;
grant select on public.broadcast_attachments to authenticated;

-- ---------------------------------------------------------------------------
-- queue_broadcast: add p_attachments
--
-- queue_broadcast(uuid, text, uuid, text, text, text, jsonb) is already
-- pushed to remote (000138) - create or replace with an added parameter
-- would create a second overload rather than replace it (the exact
-- gotcha this codebase has already been burned by once - see
-- 000055/000138's own comments), so the old signature is dropped first.
-- ---------------------------------------------------------------------------

drop function if exists public.queue_broadcast(uuid, text, uuid, text, text, text, jsonb);

create or replace function public.queue_broadcast(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_idempotency_key uuid,
  p_subject text,
  p_body text,
  p_audience_label text,
  p_recipients jsonb,
  p_attachments jsonb default '[]'::jsonb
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
  v_attachment_prefix text;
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

  -- Attachments are optional (p_attachments defaults to an empty array) -
  -- validated the same "RPC is the real security boundary" way as
  -- recipients below: type/size/mime bounds mirror the storage bucket's
  -- own limits (defense in depth), and the path-prefix check stops a
  -- payload from referencing an object this exact actor did not just
  -- upload for this exact tenant + idempotency-key attempt.
  if jsonb_typeof(p_attachments) is distinct from 'array' then
    raise exception 'BROADCAST_QUEUE_INVALID_ATTACHMENTS';
  end if;

  if jsonb_array_length(p_attachments) > 3 then
    raise exception 'BROADCAST_QUEUE_TOO_MANY_ATTACHMENTS';
  end if;

  v_attachment_prefix := 'tenants/' || p_tenant_id::text || '/broadcasts/' || p_idempotency_key::text || '/';

  create temporary table if not exists tmp_broadcast_attachments (
    storage_path text,
    file_name text,
    content_type text,
    file_size_bytes integer
  );
  truncate tmp_broadcast_attachments;

  insert into tmp_broadcast_attachments (storage_path, file_name, content_type, file_size_bytes)
  select a.storage_path, a.file_name, a.content_type, a.file_size_bytes
  from jsonb_to_recordset(p_attachments) as a(
    storage_path text, file_name text, content_type text, file_size_bytes integer
  );

  if exists (
    select 1 from tmp_broadcast_attachments a
    where a.storage_path is null or length(trim(a.storage_path)) = 0
      or a.file_name is null or length(trim(a.file_name)) = 0
      or a.content_type is null
      or a.content_type not in (
        'application/pdf', 'image/png', 'image/jpeg',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      )
      or a.file_size_bytes is null
      or a.file_size_bytes <= 0
      or a.file_size_bytes > 5242880
      or left(a.storage_path, length(v_attachment_prefix)) is distinct from v_attachment_prefix
  ) then
    raise exception 'BROADCAST_QUEUE_INVALID_ATTACHMENTS';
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
  -- reject a second insert anyway). Attachments are deliberately NOT part
  -- of this comparison, matching the existing precedent that recipients
  -- aren't compared here either - they're write-once-per-broadcast-id,
  -- reconciled via broadcast_attachments' own on-conflict-do-nothing
  -- insert below rather than a strict-match replay check.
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
  -- from a category (see this story's own Context Dev Notes). `if not
  -- exists` + `truncate` rather than a bare `create temporary table ... on
  -- commit drop`: PostgREST gives each RPC call its own transaction in
  -- production, but that assumption doesn't hold for every caller (a
  -- multi-call pgTAP test transaction hit this directly). recipient_id is
  -- nullable here so a malformed payload entry surfaces through this
  -- function's own BROADCAST_QUEUE_INVALID_RECIPIENT check, not a raw
  -- Postgres constraint violation.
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

    insert into public.broadcast_attachments (broadcast_id, tenant_id, storage_path, file_name, content_type, file_size_bytes)
    select v_broadcast_id, p_tenant_id, a.storage_path, a.file_name, a.content_type, a.file_size_bytes
    from tmp_broadcast_attachments a
    on conflict on constraint broadcast_attachments_unique_per_broadcast do nothing;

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

  insert into public.broadcast_attachments (broadcast_id, tenant_id, storage_path, file_name, content_type, file_size_bytes)
  select v_broadcast_id, p_tenant_id, a.storage_path, a.file_name, a.content_type, a.file_size_bytes
  from tmp_broadcast_attachments a
  on conflict on constraint broadcast_attachments_unique_per_broadcast do nothing;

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

revoke execute on function public.queue_broadcast(uuid, text, uuid, text, text, text, jsonb, jsonb) from public;
revoke execute on function public.queue_broadcast(uuid, text, uuid, text, text, text, jsonb, jsonb) from anon;
grant execute on function public.queue_broadcast(uuid, text, uuid, text, text, text, jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- get_broadcast_attachments RPC
-- ---------------------------------------------------------------------------

-- Same service_role-has-no-implicit-table-SELECT gap as
-- get_broadcast_send_payload (000138) - the Inngest job reads a broadcast's
-- attachments through this single call rather than a direct table read. A
-- separate RPC rather than widening get_broadcast_send_payload's own
-- already-pushed return shape: that function returns one row per
-- recipient, so folding attachments in would duplicate every attachment
-- once per recipient for no benefit, and would hit the exact same
-- overload/signature-change risk queue_broadcast just worked around.
create or replace function public.get_broadcast_attachments(
  p_broadcast_id uuid
)
returns table (
  storage_path text,
  file_name text,
  content_type text,
  file_size_bytes integer
)
language sql
security definer
set search_path = public
as $$
  select ba.storage_path, ba.file_name, ba.content_type, ba.file_size_bytes
  from public.broadcast_attachments ba
  where ba.broadcast_id = p_broadcast_id
  order by ba.created_at;
$$;

revoke execute on function public.get_broadcast_attachments(uuid) from public;
revoke execute on function public.get_broadcast_attachments(uuid) from anon;
revoke execute on function public.get_broadcast_attachments(uuid) from authenticated;
grant execute on function public.get_broadcast_attachments(uuid) to service_role;
