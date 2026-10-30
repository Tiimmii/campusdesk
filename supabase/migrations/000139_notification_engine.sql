-- S14-4 (Epic 10, Story 10.4): Notification Engine core delivery.
--
-- Two explicit scope decisions made with the user before this story was
-- written (see this story's own Context Dev Notes):
-- 1. Only 3 of docs/product-v2.md's 5 notification categories exist in this
--    codebase today (examination, payment, admissions) - this migration
--    wires real, live-firing triggers for those 3 only. 'attendance' and
--    'announcement' are reserved category values, accepted by the schema's
--    own check constraint but never inserted here - a later epic's own
--    migration only needs to call create_notification with one of these
--    values from its own trigger point, not touch this table's shape.
-- 2. This story is scoped to enrolled Staff/Parent/Student recipients only.
--    The admissions-decision trigger's real-world recipient is always a
--    Prospect (there is no enrolled-recipient case for "your application
--    was accepted/rejected") - Story 10.5 ("Wire automatic Prospect-facing
--    email into billing") owns the actual Prospect-facing send. The hook
--    point in update_prospect_record below is deliberately a no-op comment,
--    not a stub call - there is no recipient_profile_id to notify here at
--    all, since a Prospect has no public.user_profiles row.
--
-- Billing/delivery split, mirrors Story 10.3's exact two-domain shape:
-- creating an in-app notification row is fast/atomic and happens inside
-- the SAME transaction as the triggering domain action (publish_assessment_
-- results, record_payment) via the internal create_notification helper
-- below - exactly like those RPCs already write audit_events atomically.
-- Sending the email is slow (external provider) and belongs in an Inngest
-- background job (src/lib/inngest/functions/notification-send.ts) - the
-- calling Server Action looks up the ids that job needs via
-- list_pending_notification_ids_for_entity, scoped to the exact entity id
-- just acted on (deterministic, no time-window fragility), rather than
-- widening any of the 3 existing triggering RPCs' own return shape (Postgres
-- disallows changing an existing function's return-row shape via `create or
-- replace function` at all).
--
-- Every notification this story creates is free, transactional, unmetered
-- delivery - it must never touch broadcast_credit_ledger or queue_broadcast
-- in any way (the inverse of Story 10.3's own "every broadcast recipient is
-- billed, full stop" warning).

-- ---------------------------------------------------------------------------
-- notifications
-- ---------------------------------------------------------------------------

-- One row per resolved recipient per triggering event - user/event-specific
-- delivery records (architecture.md's own distinction from the future,
-- separate Announcements-feed concept). email_status/email_error track the
-- Inngest job's own outcome, mirroring broadcast_recipients' send_status/
-- send_error shape (000138) rather than a second table.
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  recipient_profile_id uuid not null references public.user_profiles(id) on delete cascade,
  category text not null check (category in ('examination', 'payment', 'admissions', 'attendance', 'announcement')),
  title text not null,
  body text not null,
  action_url text,
  related_entity_type text,
  related_entity_id uuid,
  read_at timestamptz,
  -- 'queued' (code review fix): list_pending_notification_ids_for_entity
  -- atomically flips a row from 'pending' to 'queued' as it claims it, so
  -- two overlapping callers (a retry racing a still-in-flight prior job)
  -- can never both grab the same row and double-send its email.
  email_status text not null default 'pending' check (email_status in ('pending', 'queued', 'sent', 'failed')),
  email_error text,
  created_at timestamptz not null default now()
);

create index notifications_recipient_idx on public.notifications (recipient_profile_id, created_at desc);
create index notifications_tenant_category_entity_idx on public.notifications (tenant_id, category, related_entity_id);

alter table public.notifications enable row level security;

-- A recipient reads only their own notifications - no tenant-wide staff
-- visibility over other people's notifications exists or is requested by
-- any AC. No direct authenticated insert/update/delete grant - every write
-- goes through an RPC (create_notification, mark_notification_read,
-- mark_all_notifications_read), matching this codebase's "RPC is the real
-- security boundary" convention.
-- The active/deleted_at filter matches mark_notification_read's/
-- mark_all_notifications_read's own recipient-resolution exactly (code
-- review fix) - without it, a deactivated/soft-deleted profile could read
-- its own historical notifications via RLS while no longer being able to
-- mark any of them read through the RPCs, an inconsistent definition of
-- "a real recipient" between the read and write paths.
create policy notifications_select_own
on public.notifications for select to authenticated
using (
  recipient_profile_id in (
    select up.id from public.user_profiles up
    where up.auth_user_id = auth.uid()
      and up.status = 'active'
      and up.deleted_at is null
  )
);
revoke all on public.notifications from public, anon, authenticated;
grant select on public.notifications to authenticated;

-- ---------------------------------------------------------------------------
-- create_notification - internal helper, not a client-facing RPC.
-- ---------------------------------------------------------------------------

-- Called only via a direct function call from other security definer
-- functions in this schema (publish_assessment_results, record_payment) -
-- never granted to authenticated/anon, and not meant to be. The module gate
-- is derived from p_category itself, not a separately-passed module slug,
-- so a caller can never mismatch a category against the wrong module by
-- mistake. Returns null (not an exception) when the module gate fails or
-- the category has no wired module yet (attendance/announcement - reserved,
-- not wired by this story) - AC3's "prevents it from firing... graceful
-- fallback," matching how every other module-gate check in this codebase
-- degrades, not raises.
create or replace function public.create_notification(
  p_tenant_id uuid,
  p_recipient_profile_id uuid,
  p_category text,
  p_title text,
  p_body text,
  p_action_url text,
  p_related_entity_type text,
  p_related_entity_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_module_slug text;
  v_id uuid;
begin
  v_module_slug := case p_category
    when 'examination' then 'examinations'
    when 'payment' then 'finance'
    when 'admissions' then 'admissions'
    else null
  end;

  if v_module_slug is null or not public.has_active_tenant_module(p_tenant_id, v_module_slug) then
    return null;
  end if;

  insert into public.notifications (
    tenant_id, recipient_profile_id, category, title, body, action_url, related_entity_type, related_entity_id
  )
  values (
    p_tenant_id, p_recipient_profile_id, p_category, p_title, p_body, p_action_url, p_related_entity_type, p_related_entity_id
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.create_notification(uuid, uuid, text, text, text, text, text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- mark_notification_read / mark_all_notifications_read
-- ---------------------------------------------------------------------------

-- Ownership verified server-side via auth.uid() -> user_profiles.id, never
-- trusts a client-supplied recipient id. Idempotent (re-marking an already-
-- read notification is a safe no-op, matches this codebase's general
-- idempotent-write posture).
create or replace function public.mark_notification_read(
  p_notification_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile_id uuid;
begin
  select up.id
  into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = auth.uid()
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'NOTIFICATION_PROFILE_REQUIRED';
  end if;

  update public.notifications
  set read_at = coalesce(read_at, now())
  where id = p_notification_id
    and recipient_profile_id = v_profile_id;

  if not found then
    raise exception 'NOTIFICATION_NOT_FOUND';
  end if;
end;
$$;

revoke all on function public.mark_notification_read(uuid) from public, anon;
grant execute on function public.mark_notification_read(uuid) to authenticated;

create or replace function public.mark_all_notifications_read(
  p_tenant_id uuid
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile_id uuid;
  v_count integer;
begin
  select up.id
  into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = auth.uid()
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'NOTIFICATION_PROFILE_REQUIRED';
  end if;

  update public.notifications
  set read_at = now()
  where tenant_id = p_tenant_id
    and recipient_profile_id = v_profile_id
    and read_at is null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.mark_all_notifications_read(uuid) from public, anon;
grant execute on function public.mark_all_notifications_read(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- list_pending_notification_ids_for_entity
-- ---------------------------------------------------------------------------

-- Called by the same Server Action, right after the triggering RPC
-- (publish_assessment_results/record_payment) succeeds, to find exactly the
-- notification rows that call just created - scoped by category +
-- related_entity_id (the assessment/payment just acted on), not a time
-- window. One generic RPC reused by every trigger, rather than widening
-- each triggering RPC's own return shape (see this migration's header
-- comment for why that path was rejected).
--
-- Two real bugs caught in code review, both fixed here together:
-- 1. This RPC took a client-supplied p_tenant_id with no verification the
--    caller actually belongs to it - any authenticated user of any tenant
--    could call it directly (it's granted to `authenticated`, reachable via
--    PostgREST regardless of which Server Action happens to call it in
--    practice) and enumerate another tenant's pending notification ids.
--    Fixed with the same is_active_member_of_tenant() check every other
--    tenant-scoped authenticated RPC in this codebase already uses.
-- 2. A plain `select ... where email_status = 'pending'` let two
--    overlapping calls (a client double-submit, a retried Server Action, an
--    idempotent RPC replay racing a still-in-flight prior Inngest job) both
--    grab the same pending row and each independently trigger an email -
--    the recipient gets the same notification twice. Fixed by making this
--    an atomic UPDATE ... RETURNING that flips a row from 'pending' to
--    'queued' in the same statement it selects it - only the caller that
--    wins the row's first claim ever gets its id back.
create or replace function public.list_pending_notification_ids_for_entity(
  p_tenant_id uuid,
  p_category text,
  p_related_entity_id uuid
)
returns uuid[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[];
begin
  if not public.is_active_member_of_tenant(p_tenant_id) then
    raise exception 'NOTIFICATION_FORBIDDEN';
  end if;

  -- A writable CTE, not `returning ... into` directly on the UPDATE - the
  -- latter only captures a single row into a scalar target in plpgsql, not
  -- every affected row into an array.
  with updated as (
    update public.notifications n
    set email_status = 'queued'
    where n.tenant_id = p_tenant_id
      and n.category = p_category
      and n.related_entity_id = p_related_entity_id
      and n.email_status = 'pending'
    returning n.id
  )
  select coalesce(array_agg(id), '{}'::uuid[])
  into v_ids
  from updated;

  return v_ids;
end;
$$;

revoke all on function public.list_pending_notification_ids_for_entity(uuid, text, uuid) from public, anon;
grant execute on function public.list_pending_notification_ids_for_entity(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Service-role RPCs for the Inngest background email job.
-- ---------------------------------------------------------------------------

-- Mirrors get_broadcast_send_payload's exact shape (000138) - service_role
-- has no implicit table-read access in this codebase (000023's own
-- documented incident), so the job reads through this RPC, not
-- `.from("notifications").select(...)` directly.
create or replace function public.get_pending_notification_emails(
  p_notification_ids uuid[]
)
returns table (
  notification_id uuid,
  tenant_id uuid,
  recipient_email text,
  title text,
  body text,
  action_url text
)
language sql
security definer
set search_path = public
as $$
  select n.id, n.tenant_id, up.email, n.title, n.body, n.action_url
  from public.notifications n
  join public.user_profiles up on up.id = n.recipient_profile_id
  where n.id = any(p_notification_ids);
$$;

revoke all on function public.get_pending_notification_emails(uuid[]) from public, anon, authenticated;
grant execute on function public.get_pending_notification_emails(uuid[]) to service_role;

-- Mirrors record_broadcast_send_results's exact shape (000138) - bulk
-- per-notification outcome update, one call per job run.
create or replace function public.record_notification_email_results(
  p_results jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.notifications n
  set email_status = r.email_status,
      email_error = r.email_error
  from jsonb_to_recordset(p_results) as r(
    notification_id uuid, email_status text, email_error text
  )
  where n.id = r.notification_id;
end;
$$;

revoke all on function public.record_notification_email_results(jsonb) from public, anon, authenticated;
grant execute on function public.record_notification_email_results(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Wire the examination trigger: publish_assessment_results (000063).
-- ---------------------------------------------------------------------------

-- Corrected during dev-story pgTAP verification: my first draft of this
-- function body was copied from 000063's ORIGINAL definition, not its
-- current one - 000082_ambiguous_column_sweep_fix.sql later added
-- `#variable_conflict use_column` (this function's own `returns table(id,
-- ...)` output name collides with the bare `id` in its own `update ...
-- where id = ...` otherwise - the exact "returns table(...) shadows a real
-- column" bug class already flagged in this story's own Context Dev Notes),
-- and 000085_examination_session_retakes.sql later added `and
-- s.superseded_at is null` to both submitted-count queries (a real
-- behavioral change for the retakes feature). Copying the outdated version
-- would have silently reverted both fixes. Caught by a real
-- EXAMINATION_FORBIDDEN-turned-ambiguous-column pgTAP failure, not by
-- inspection - always grep for every later redefinition of a function
-- before editing it, not just the first one found (mirrors s14-3's own
-- staff_directory lesson).
--
-- Recipients: every assessment_sessions row with status='submitted' for the
-- published assessment, joined to student_accounts (the canonical
-- student-has-an-account bridge, 000024) on student_id - a submitted
-- session with no matching student_accounts row is silently skipped
-- (matches s14-3's own "not every student is reachable" precedent). Fires
-- AFTER the existing audit_events insert, inside the same transaction -
-- signature is unchanged (still `returns table (id, results_published_at,
-- published_count)`), only the function body gains this new step.
create or replace function public.publish_assessment_results(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid
)
returns table (id uuid, results_published_at timestamptz, published_count integer)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_assessment public.assessments%rowtype;
  v_total_submitted integer;
  v_not_graded integer;
  v_module_id uuid;
  v_published_at timestamptz;
  v_recipient record;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.publish');

  select *
  into v_assessment
  from public.assessments a
  where a.id = p_assessment_id and a.tenant_id = p_tenant_id
  for update;

  if v_assessment.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  select count(*)
  into v_total_submitted
  from public.assessment_sessions s
  where s.tenant_id = p_tenant_id and s.assessment_id = p_assessment_id and s.status = 'submitted' and s.superseded_at is null;

  if v_assessment.results_published_at is not null then
    return query select v_assessment.id, v_assessment.results_published_at, v_total_submitted;
    return;
  end if;

  if v_assessment.status <> 'completed' then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_COMPLETED';
  end if;

  if v_total_submitted = 0 then
    raise exception 'EXAMINATION_NO_SUBMISSIONS_TO_PUBLISH';
  end if;

  select count(*)
  into v_not_graded
  from public.assessment_sessions s
  where s.tenant_id = p_tenant_id
    and s.assessment_id = p_assessment_id
    and s.status = 'submitted'
    and s.superseded_at is null
    and s.grading_status <> 'graded';

  if v_not_graded > 0 then
    raise exception 'EXAMINATION_GRADING_INCOMPLETE';
  end if;

  update public.assessments
  set results_published_at = now()
  where id = p_assessment_id and tenant_id = p_tenant_id
  returning assessments.results_published_at into v_published_at;

  select mo.id into v_module_id from public.modules mo where mo.slug = 'examinations';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.results_published', 'assessment', p_assessment_id, 'success', 'server_action',
    jsonb_build_object('description', 'Assessment results were published through the examinations RPC.', 'published_count', v_total_submitted)
  );

  -- S14-4: notify every submitted (non-superseded, matching this
  -- function's own retake-aware counts above) student who has an active
  -- account.
  -- distinct (code review fix): a cheap, zero-risk defensive guard against
  -- ever double-notifying a student, in case more than one non-superseded
  -- submitted session for this assessment/student pair ever exists.
  for v_recipient in
    select distinct sa.user_profile_id
    from public.assessment_sessions s
    join public.student_accounts sa on sa.student_id = s.student_id and sa.tenant_id = p_tenant_id
    where s.tenant_id = p_tenant_id
      and s.assessment_id = p_assessment_id
      and s.status = 'submitted'
      and s.superseded_at is null
  loop
    perform public.create_notification(
      p_tenant_id,
      v_recipient.user_profile_id,
      'examination',
      'Your exam results are available',
      'Results for "' || v_assessment.title || '" have been published.',
      null,
      'assessment',
      p_assessment_id
    );
  end loop;

  return query select p_assessment_id, v_published_at, v_total_submitted;
end;
$$;

revoke all on function public.publish_assessment_results(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.publish_assessment_results(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Wire the payment trigger: record_payment (000056).
-- ---------------------------------------------------------------------------

-- Recipients: every guardian linked to the paid-for student via
-- student_guardians -> guardians, joined to guardian_accounts (mirrors
-- student_accounts exactly, 000121) on guardian_id - a guardian with no
-- guardian_accounts row is silently skipped for the in-app row (same
-- precedent as above); the email side does not need this join at all
-- (guardians.email is a direct column, no account required - resolved at
-- Inngest-job time via get_pending_notification_emails's own join, which
-- only sees rows that WERE created here, i.e. only guardians with an
-- account get any notification row - see this story's own Context note
-- flagging this as an open resolution point for a future story if a
-- no-account guardian's payment email matters more than this story's own
-- Prospect-billing precedent already argued: skip when the join comes up
-- empty, don't invent partial-recipient tracking here). Only fires on a
-- genuinely NEW payment (both early-return replay paths above this point
-- already return before reaching this code, so a retried/idempotent
-- request never double-notifies).
create or replace function public.record_payment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_idempotency_key uuid,
  p_payload jsonb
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
  v_existing_student_id uuid;
  v_existing_payment_category_id uuid;
  v_existing_amount numeric;
  v_existing_payment_date date;
  v_student_id uuid := nullif(p_payload->>'student_id', '')::uuid;
  v_payment_category_id uuid := nullif(p_payload->>'payment_category_id', '')::uuid;
  v_amount numeric := nullif(p_payload->>'amount', '')::numeric;
  v_payment_date date := nullif(p_payload->>'payment_date', '')::date;
  v_reference text := nullif(trim(p_payload->>'reference'), '');
  v_note text := nullif(trim(p_payload->>'note'), '');
  v_receipt_number bigint;
  v_id uuid;
  v_recipient record;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.payments.record');

  select payments.id, payments.student_id, payments.payment_category_id, payments.amount, payments.payment_date
    into v_existing_id, v_existing_student_id, v_existing_payment_category_id, v_existing_amount, v_existing_payment_date
  from public.payments
  where payments.tenant_id = p_tenant_id and payments.idempotency_key = p_idempotency_key;

  if v_existing_id is not null then
    if v_existing_student_id is distinct from v_student_id
      or v_existing_payment_category_id is distinct from v_payment_category_id
      or v_existing_amount is distinct from v_amount
      or v_existing_payment_date is distinct from v_payment_date
    then
      raise exception 'FINANCE_PAYMENT_IDEMPOTENCY_KEY_REUSED';
    end if;
    return query select v_existing_id;
    return;
  end if;

  if v_amount is null or v_amount <= 0 then
    raise exception 'FINANCE_PAYMENT_INVALID_AMOUNT';
  end if;
  if v_student_id is null or not exists (
    select 1 from public.students s
    where s.id = v_student_id and s.tenant_id = p_tenant_id and s.deleted_at is null
  ) then
    raise exception 'FINANCE_PAYMENT_INVALID_STUDENT';
  end if;
  if v_payment_category_id is null or not exists (
    select 1 from public.payment_categories pc
    where pc.id = v_payment_category_id and pc.tenant_id = p_tenant_id and pc.status = 'active'
  ) then
    raise exception 'FINANCE_PAYMENT_INVALID_CATEGORY';
  end if;
  if v_payment_date is null or v_payment_date > current_date then
    raise exception 'FINANCE_PAYMENT_INVALID_DATE';
  end if;

  v_receipt_number := coalesce((select max(p.receipt_number) from public.payments p where p.tenant_id = p_tenant_id), 0) + 1;

  begin
    insert into public.payments (
      tenant_id, student_id, payment_category_id, amount, payment_date, reference, note, idempotency_key, receipt_number
    ) values (
      p_tenant_id, v_student_id, v_payment_category_id, v_amount, v_payment_date, v_reference, v_note, p_idempotency_key, v_receipt_number
    ) returning payments.id into v_id;
  exception
    when unique_violation then
      -- Almost certainly the tenant_id+idempotency_key constraint (a
      -- genuine concurrent double-submit) - the tenant-row lock already
      -- held via resolve_finance_actor makes a receipt_number collision
      -- practically unreachable, but re-check rather than assume: if no
      -- row with this idempotency key exists, something else caused the
      -- violation and the original error should propagate, not a
      -- silently-null id.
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
    'finance.payment.recorded', 'payment', v_id, 'success', 'server_action',
    jsonb_build_object(
      'student_id', v_student_id,
      'payment_category_id', v_payment_category_id,
      'amount', v_amount,
      'payment_date', v_payment_date,
      'reference', v_reference,
      'note', v_note,
      'receipt_number', v_receipt_number
    ),
    jsonb_build_object('description', 'Payment was recorded through the finance RPC.')
  );

  -- S14-4: notify every guardian linked to this student who has an active
  -- account.
  for v_recipient in
    select ga.user_profile_id
    from public.student_guardians sg
    join public.guardian_accounts ga on ga.guardian_id = sg.guardian_id and ga.tenant_id = p_tenant_id
    where sg.tenant_id = p_tenant_id
      and sg.student_id = v_student_id
  loop
    perform public.create_notification(
      p_tenant_id,
      v_recipient.user_profile_id,
      'payment',
      'Payment received',
      -- Currency-formatted (code review fix) to match this app's own
      -- formatAmount() (src/features/finance/format-amount.ts) NGN,
      -- narrow-symbol convention, rather than a bare unformatted number.
      'A payment of ₦' || to_char(v_amount, 'FM999,999,999.00') || ' was recorded (receipt #' || v_receipt_number || ').',
      null,
      'payment',
      v_id
    );
  end loop;

  return query select v_id;
end;
$$;

revoke all on function public.record_payment(uuid, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_payment(uuid, text, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Wire (no-op) the admissions-decision hook: update_prospect_record (000032).
-- ---------------------------------------------------------------------------

-- S14-4 hook point, deliberately a no-op in this story's own scope (see
-- this migration's header comment, decision 2): a Prospect has no
-- public.user_profiles row at all, so there is no recipient_profile_id to
-- call create_notification with here. This function's own module gate
-- stays 'records' (pre-existing, unrelated to this story) - Story 10.5,
-- when it wires the real Prospect-facing billed send, should re-derive the
-- correct gate for that send independently rather than assume this one
-- applies. v_existing.status (before) vs v_status (after, already resolved
-- above) is the detection point for "a decision was actually made" -
-- v_existing.status is distinct from v_status and v_status in ('accepted',
-- 'waitlisted', 'rejected').
create or replace function public.update_prospect_record(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_existing public.prospects%rowtype;
  v_previous jsonb;
  v_first_name text;
  v_last_name text;
  v_email text;
  v_phone text;
  v_date_of_birth date;
  v_status text;
  v_eligibility_status text;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'PROSPECT_RECORD_PROFILE_REQUIRED';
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
    raise exception 'PROSPECT_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'PROSPECT_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'PROSPECT_RECORD_TENANT_NOT_ACTIVE';
  end if;

  select mo.id
  into v_module_id
  from public.tenant_modules tm
  join public.modules mo on mo.id = tm.module_id
  where tm.tenant_id = p_tenant_id
    and mo.slug = 'records'
    and mo.is_active = true
    and tm.status in ('active', 'trial');

  if v_module_id is null then
    raise exception 'PROSPECT_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.prospect.manage') then
    raise exception 'PROSPECT_RECORD_FORBIDDEN';
  end if;

  select *
  into v_existing
  from public.prospects
  where id = p_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if v_existing.id is null then
    raise exception 'PROSPECT_RECORD_NOT_FOUND';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'PROSPECT_RECORD_ALREADY_ARCHIVED';
  end if;

  v_first_name := nullif(trim(p_payload->>'first_name'), '');
  v_last_name := nullif(trim(p_payload->>'last_name'), '');
  v_email := nullif(trim(p_payload->>'email'), '');
  v_phone := nullif(trim(p_payload->>'phone'), '');
  v_status := coalesce(nullif(trim(p_payload->>'status'), ''), v_existing.status);
  v_eligibility_status := coalesce(nullif(trim(p_payload->>'eligibility_status'), ''), v_existing.eligibility_status);

  if v_first_name is null or v_last_name is null then
    raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end if;

  if v_status not in ('inquiry', 'applied', 'under_review', 'accepted', 'waitlisted', 'rejected') then
    raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end if;

  if v_eligibility_status not in ('pending', 'eligible', 'ineligible') then
    raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end if;

  begin
    v_date_of_birth := public.student_payload_date(p_payload, 'date_of_birth');
  exception
    when others then
      raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end;

  select m.id, m.scope
  into v_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  v_previous := jsonb_build_object(
    'first_name', v_existing.first_name,
    'last_name', v_existing.last_name,
    'email', v_existing.email,
    'phone', v_existing.phone,
    'date_of_birth', v_existing.date_of_birth,
    'status', v_existing.status,
    'eligibility_status', v_existing.eligibility_status
  );

  begin
    update public.prospects
    set first_name = v_first_name,
        last_name = v_last_name,
        email = v_email,
        phone = v_phone,
        date_of_birth = v_date_of_birth,
        status = v_status,
        eligibility_status = v_eligibility_status
    where id = p_id
      and tenant_id = p_tenant_id;
  exception
    when unique_violation then
      raise exception 'PROSPECT_RECORD_DUPLICATE_EMAIL';
    when data_exception then
      raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end;

  -- S14-4: admissions-decision hook - see this migration's own header
  -- comment for why this is a deliberate no-op (Story 10.5's scope), not a
  -- missing implementation. Left as a comment, not a call, since there is
  -- no recipient_profile_id to notify.
  -- if v_existing.status is distinct from v_status and v_status in ('accepted', 'waitlisted', 'rejected') then
  --   -- Story 10.5: resolve the Prospect's own billed notification/email
  --   -- send here, gated on broadcast credits, not create_notification
  --   -- (which requires an enrolled user_profiles recipient).
  -- end if;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership.id, v_module_id,
    'records.prospect.updated', 'prospect', p_id, 'success', 'server_action',
    v_previous, p_payload,
    jsonb_build_object(
      'description', 'Prospect record was updated through the prospect-records RPC.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

revoke all on function public.update_prospect_record(uuid, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.update_prospect_record(uuid, text, uuid, jsonb) to authenticated;
