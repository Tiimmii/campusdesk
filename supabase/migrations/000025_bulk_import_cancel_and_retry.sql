-- Bulk import UX upgrade: cancel a queued/processing job, retry only the
-- rows that failed (merged into the same job row, not a new job entry - an
-- explicit product decision), and mark a job 'processing' once its Inngest
-- worker actually picks it up (previously 'processing' was a defined status
-- value that nothing ever transitioned to, so the UI could not distinguish
-- "queued, not yet started" from "actively running").
--
-- Applies the exact same pattern to both staff_bulk_imports (000023) and
-- student_bulk_imports (000024) - the two domains have never shared RPC
-- code, so this migration adds one independent copy of each new RPC per
-- domain, matching that established precedent.

-- ---------------------------------------------------------------------------
-- Add 'cancelled' to both status check constraints.
-- ---------------------------------------------------------------------------
alter table public.staff_bulk_imports drop constraint staff_bulk_imports_status_check;
alter table public.staff_bulk_imports add constraint staff_bulk_imports_status_check
  check (status in ('queued', 'processing', 'completed', 'failed', 'cancelled'));

alter table public.student_bulk_imports drop constraint student_bulk_imports_status_check;
alter table public.student_bulk_imports add constraint student_bulk_imports_status_check
  check (status in ('queued', 'processing', 'completed', 'failed', 'cancelled'));

-- ---------------------------------------------------------------------------
-- mark_staff_bulk_import_processing / mark_student_bulk_import_processing
-- service_role only. Idempotent no-op if the job is no longer 'queued' (e.g.
-- it was already cancelled) - never overwrites a terminal/cancelled status.
-- Purely operational status, not a business event - no audit write.
-- ---------------------------------------------------------------------------
create or replace function public.mark_staff_bulk_import_processing(
  p_import_id uuid
)
returns void
language sql
security definer
set search_path = public
as $$
  update public.staff_bulk_imports
  set status = 'processing'
  where id = p_import_id
    and status = 'queued';
$$;

create or replace function public.mark_student_bulk_import_processing(
  p_import_id uuid
)
returns void
language sql
security definer
set search_path = public
as $$
  update public.student_bulk_imports
  set status = 'processing'
  where id = p_import_id
    and status = 'queued';
$$;

revoke execute on function public.mark_staff_bulk_import_processing(uuid) from public, anon, authenticated;
grant execute on function public.mark_staff_bulk_import_processing(uuid) to service_role;

revoke execute on function public.mark_student_bulk_import_processing(uuid) from public, anon, authenticated;
grant execute on function public.mark_student_bulk_import_processing(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- cancel_staff_bulk_import_job
-- authenticated, mirrors create_staff_bulk_import_job's authorization shape
-- (membership.manage, platform-tier, no module gate).
-- ---------------------------------------------------------------------------
create or replace function public.cancel_staff_bulk_import_job(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_import_id uuid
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
  v_actor_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_import public.staff_bulk_imports%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STAFF_BULK_IMPORT_PROFILE_REQUIRED';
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
    raise exception 'STAFF_BULK_IMPORT_TENANT_NOT_FOUND';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'membership.manage') then
    raise exception 'STAFF_BULK_IMPORT_FORBIDDEN';
  end if;

  select *
  into v_import
  from public.staff_bulk_imports
  where id = p_import_id
    and tenant_id = p_tenant_id
  for update;

  if v_import.id is null then
    raise exception 'STAFF_BULK_IMPORT_NOT_FOUND';
  end if;

  if v_import.status not in ('queued', 'processing') then
    raise exception 'STAFF_BULK_IMPORT_NOT_CANCELLABLE';
  end if;

  update public.staff_bulk_imports
  set status = 'cancelled',
      completed_at = now()
  where id = p_import_id;

  select m.id
  into v_actor_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_module_id
  from public.modules mo
  where mo.slug = 'platform';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_actor_membership.id, v_module_id,
    'membership.bulk_import.cancelled', 'membership', p_import_id, 'success', 'server_action',
    jsonb_build_object('status', v_import.status),
    jsonb_build_object('status', 'cancelled'),
    jsonb_build_object(
      'description', 'A staff bulk-import job was cancelled before it finished.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.',
      'caveat', 'Rows already created by the worker before cancellation took effect are not undone and are not reflected in this job''s counts.'
    )
  );

  return query select p_import_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- retry_staff_bulk_import_job
-- authenticated. Only eligible once the job has reached a terminal state
-- and has at least one row with outcome='failed' (rows that were skipped as
-- duplicates, or that already created a membership, are not "failed" and are
-- deliberately not retried here - retrying an already-existing membership
-- would just re-produce the same skip). Resets the job to 'queued' so the
-- existing Inngest trigger path picks it up again unchanged; the actual
-- per-row merge happens in complete_staff_bulk_import_job when the retried
-- rows finish.
-- ---------------------------------------------------------------------------
create or replace function public.retry_staff_bulk_import_job(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_import_id uuid
)
returns table (
  id uuid,
  file_path text,
  file_name text,
  retry_row_numbers jsonb
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_actor_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_import public.staff_bulk_imports%rowtype;
  v_retry_row_numbers jsonb;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STAFF_BULK_IMPORT_PROFILE_REQUIRED';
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
    raise exception 'STAFF_BULK_IMPORT_TENANT_NOT_FOUND';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'membership.manage') then
    raise exception 'STAFF_BULK_IMPORT_FORBIDDEN';
  end if;

  select *
  into v_import
  from public.staff_bulk_imports
  where id = p_import_id
    and tenant_id = p_tenant_id
  for update;

  if v_import.id is null then
    raise exception 'STAFF_BULK_IMPORT_NOT_FOUND';
  end if;

  if v_import.status not in ('completed', 'failed') then
    raise exception 'STAFF_BULK_IMPORT_NOT_RETRYABLE';
  end if;

  select coalesce(jsonb_agg((r->>'rowNumber')::int), '[]'::jsonb)
  into v_retry_row_numbers
  from jsonb_array_elements(v_import.row_results) r
  where r->>'outcome' = 'failed';

  if jsonb_array_length(v_retry_row_numbers) = 0 then
    raise exception 'STAFF_BULK_IMPORT_NOTHING_TO_RETRY';
  end if;

  update public.staff_bulk_imports
  set status = 'queued'
  where id = p_import_id;

  select m.id
  into v_actor_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_module_id
  from public.modules mo
  where mo.slug = 'platform';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_actor_membership.id, v_module_id,
    'membership.bulk_import.retried', 'membership', p_import_id, 'pending', 'server_action',
    jsonb_build_object('status', v_import.status),
    jsonb_build_object('status', 'queued', 'retryRowCount', jsonb_array_length(v_retry_row_numbers)),
    jsonb_build_object(
      'description', 'A staff bulk-import job''s previously-failed rows were queued for retry.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query
  select v_import.id, v_import.file_path, v_import.file_name, v_retry_row_numbers;
end;
$$;

comment on function public.cancel_staff_bulk_import_job(uuid, text, uuid)
is 'Cancels a queued or processing staff bulk-import job. Rows the worker already created before cancellation took effect are not undone.';

comment on function public.retry_staff_bulk_import_job(uuid, text, uuid)
is 'Re-queues only the previously-failed rows of a completed/failed staff bulk-import job. The worker merges the retried rows'' new outcomes into the same job on completion rather than creating a new job.';

revoke execute on function public.cancel_staff_bulk_import_job(uuid, text, uuid) from public, anon;
grant execute on function public.cancel_staff_bulk_import_job(uuid, text, uuid) to authenticated;

revoke execute on function public.retry_staff_bulk_import_job(uuid, text, uuid) from public, anon;
grant execute on function public.retry_staff_bulk_import_job(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- complete_staff_bulk_import_job: broaden the idempotency guard to treat
-- 'cancelled' as terminal too (a late-finishing run must not resurrect a
-- cancelled job), and add p_retry to merge retried rows' outcomes into the
-- job's existing row_results instead of replacing it wholesale. p_retry
-- defaults to false, so every pre-existing (non-retry) caller is unaffected.
--
-- A Postgres function's identity includes its argument list, so adding a
-- new trailing parameter via CREATE OR REPLACE FUNCTION does not replace
-- the existing 6-arg function - it creates a second, separate overload,
-- leaving every un-patched 6-arg call (including the idempotency guard's
-- missing 'cancelled' check) silently resolving to the OLD function body.
-- Drop the old signature explicitly first so there is exactly one function
-- again.
-- ---------------------------------------------------------------------------
drop function if exists public.complete_staff_bulk_import_job(uuid, text, integer, integer, integer, jsonb);

create or replace function public.complete_staff_bulk_import_job(
  p_import_id uuid,
  p_status text,
  p_invited_count integer,
  p_skipped_count integer,
  p_failed_count integer,
  p_row_results jsonb,
  p_retry boolean default false
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_import public.staff_bulk_imports%rowtype;
  v_module_id uuid;
  v_final_row_results jsonb;
  v_invited_count integer;
  v_skipped_count integer;
  v_failed_count integer;
begin
  if p_status not in ('completed', 'failed') then
    raise exception 'STAFF_BULK_IMPORT_COMPLETE_INVALID_STATUS';
  end if;

  select *
  into v_import
  from public.staff_bulk_imports
  where id = p_import_id
  for update;

  if v_import.id is null then
    raise exception 'STAFF_BULK_IMPORT_NOT_FOUND';
  end if;

  if v_import.status in ('completed', 'failed', 'cancelled') then
    raise exception 'STAFF_BULK_IMPORT_ALREADY_COMPLETE';
  end if;

  if p_retry then
    -- Keep every existing row not among the ones just retried, then append
    -- the retried rows' fresh outcomes - recomputing aggregate counts from
    -- the merged array, since the passed-in counts only describe the
    -- retried subset, not the whole job.
    select coalesce(jsonb_agg(r), '[]'::jsonb)
    into v_final_row_results
    from jsonb_array_elements(coalesce(v_import.row_results, '[]'::jsonb)) r
    where not exists (
      select 1
      from jsonb_array_elements(coalesce(p_row_results, '[]'::jsonb)) nr
      where (nr->>'rowNumber')::int = (r->>'rowNumber')::int
    );
    v_final_row_results := v_final_row_results || coalesce(p_row_results, '[]'::jsonb);

    select count(*) filter (where r->>'outcome' = 'invited'),
           count(*) filter (where r->>'outcome' in ('skipped_duplicate_in_file', 'skipped_existing_member')),
           count(*) filter (where r->>'outcome' = 'failed')
    into v_invited_count, v_skipped_count, v_failed_count
    from jsonb_array_elements(v_final_row_results) r;
  else
    v_final_row_results := coalesce(p_row_results, '[]'::jsonb);
    v_invited_count := p_invited_count;
    v_skipped_count := p_skipped_count;
    v_failed_count := p_failed_count;
  end if;

  update public.staff_bulk_imports
  set
    status = p_status,
    invited_count = v_invited_count,
    skipped_count = v_skipped_count,
    failed_count = v_failed_count,
    row_results = v_final_row_results,
    completed_at = now()
  where id = p_import_id;

  select mo.id
  into v_module_id
  from public.modules mo
  where mo.slug = 'platform';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    v_import.tenant_id, v_import.initiated_by_profile_id, null, null, v_module_id,
    'membership.bulk_import.completed', 'membership', p_import_id,
    case when p_status = 'completed' then 'success' else 'failure' end,
    'system',
    jsonb_build_object('status', v_import.status),
    jsonb_build_object(
      'status', p_status,
      'invitedCount', v_invited_count,
      'skippedCount', v_skipped_count,
      'failedCount', v_failed_count,
      'retry', p_retry
    ),
    jsonb_build_object(
      'description', 'A staff bulk-import job finished processing.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select p_import_id;
end;
$$;

revoke execute on function public.complete_staff_bulk_import_job(uuid, text, integer, integer, integer, jsonb, boolean)
from public, anon, authenticated;
grant execute on function public.complete_staff_bulk_import_job(uuid, text, integer, integer, integer, jsonb, boolean)
to service_role;

-- ---------------------------------------------------------------------------
-- cancel_student_bulk_import_job
-- authenticated, mirrors create_student_bulk_import_job's authorization
-- shape (records.student.manage, module-gated on 'records').
-- ---------------------------------------------------------------------------
create or replace function public.cancel_student_bulk_import_job(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_import_id uuid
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
  v_actor_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_import public.student_bulk_imports%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STUDENT_BULK_IMPORT_PROFILE_REQUIRED';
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
    raise exception 'STUDENT_BULK_IMPORT_TENANT_NOT_FOUND';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.student.manage') then
    raise exception 'STUDENT_BULK_IMPORT_FORBIDDEN';
  end if;

  select *
  into v_import
  from public.student_bulk_imports
  where id = p_import_id
    and tenant_id = p_tenant_id
  for update;

  if v_import.id is null then
    raise exception 'STUDENT_BULK_IMPORT_NOT_FOUND';
  end if;

  if v_import.status not in ('queued', 'processing') then
    raise exception 'STUDENT_BULK_IMPORT_NOT_CANCELLABLE';
  end if;

  update public.student_bulk_imports
  set status = 'cancelled',
      completed_at = now()
  where id = p_import_id;

  select m.id
  into v_actor_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_module_id
  from public.modules mo
  where mo.slug = 'records';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_actor_membership.id, v_module_id,
    'records.student_bulk_import.cancelled', 'student', p_import_id, 'success', 'server_action',
    jsonb_build_object('status', v_import.status),
    jsonb_build_object('status', 'cancelled'),
    jsonb_build_object(
      'description', 'A student bulk-import job was cancelled before it finished.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.',
      'caveat', 'Rows already created by the worker before cancellation took effect are not undone and are not reflected in this job''s counts.'
    )
  );

  return query select p_import_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- retry_student_bulk_import_job
-- Same shape as retry_staff_bulk_import_job. Only outcome='failed' rows are
-- retried - 'created_account_failed'/'created_account_rejected' rows already
-- created a student record and are deliberately out of scope here (retrying
-- record creation for them would just hit STUDENT_RECORD_DUPLICATE_ADMISSION_NUMBER;
-- retrying only their account delivery is a smaller, separate feature).
-- ---------------------------------------------------------------------------
create or replace function public.retry_student_bulk_import_job(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_import_id uuid
)
returns table (
  id uuid,
  file_path text,
  file_name text,
  retry_row_numbers jsonb
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_actor_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_import public.student_bulk_imports%rowtype;
  v_retry_row_numbers jsonb;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STUDENT_BULK_IMPORT_PROFILE_REQUIRED';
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
    raise exception 'STUDENT_BULK_IMPORT_TENANT_NOT_FOUND';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.student.manage') then
    raise exception 'STUDENT_BULK_IMPORT_FORBIDDEN';
  end if;

  select *
  into v_import
  from public.student_bulk_imports
  where id = p_import_id
    and tenant_id = p_tenant_id
  for update;

  if v_import.id is null then
    raise exception 'STUDENT_BULK_IMPORT_NOT_FOUND';
  end if;

  if v_import.status not in ('completed', 'failed') then
    raise exception 'STUDENT_BULK_IMPORT_NOT_RETRYABLE';
  end if;

  select coalesce(jsonb_agg((r->>'rowNumber')::int), '[]'::jsonb)
  into v_retry_row_numbers
  from jsonb_array_elements(v_import.row_results) r
  where r->>'outcome' = 'failed';

  if jsonb_array_length(v_retry_row_numbers) = 0 then
    raise exception 'STUDENT_BULK_IMPORT_NOTHING_TO_RETRY';
  end if;

  update public.student_bulk_imports
  set status = 'queued'
  where id = p_import_id;

  select m.id
  into v_actor_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_module_id
  from public.modules mo
  where mo.slug = 'records';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_actor_membership.id, v_module_id,
    'records.student_bulk_import.retried', 'student', p_import_id, 'pending', 'server_action',
    jsonb_build_object('status', v_import.status),
    jsonb_build_object('status', 'queued', 'retryRowCount', jsonb_array_length(v_retry_row_numbers)),
    jsonb_build_object(
      'description', 'A student bulk-import job''s previously-failed rows were queued for retry.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query
  select v_import.id, v_import.file_path, v_import.file_name, v_retry_row_numbers;
end;
$$;

comment on function public.cancel_student_bulk_import_job(uuid, text, uuid)
is 'Cancels a queued or processing student bulk-import job. Rows the worker already created before cancellation took effect are not undone.';

comment on function public.retry_student_bulk_import_job(uuid, text, uuid)
is 'Re-queues only the previously-failed rows of a completed/failed student bulk-import job. The worker merges the retried rows'' new outcomes into the same job on completion rather than creating a new job.';

revoke execute on function public.cancel_student_bulk_import_job(uuid, text, uuid) from public, anon;
grant execute on function public.cancel_student_bulk_import_job(uuid, text, uuid) to authenticated;

revoke execute on function public.retry_student_bulk_import_job(uuid, text, uuid) from public, anon;
grant execute on function public.retry_student_bulk_import_job(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- complete_student_bulk_import_job: same idempotency-guard broadening and
-- p_retry merge behavior as the staff version above. Same overload pitfall,
-- same fix - drop the old 8-arg signature before creating the new 9-arg one.
-- ---------------------------------------------------------------------------
drop function if exists public.complete_student_bulk_import_job(uuid, text, integer, integer, integer, integer, integer, jsonb);

create or replace function public.complete_student_bulk_import_job(
  p_import_id uuid,
  p_status text,
  p_total_rows integer,
  p_created_count integer,
  p_accounts_created_count integer,
  p_skipped_count integer,
  p_failed_count integer,
  p_row_results jsonb,
  p_retry boolean default false
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_import public.student_bulk_imports%rowtype;
  v_module_id uuid;
  v_final_row_results jsonb;
  v_created_count integer;
  v_accounts_created_count integer;
  v_skipped_count integer;
  v_failed_count integer;
begin
  if p_status not in ('completed', 'failed') then
    raise exception 'STUDENT_BULK_IMPORT_COMPLETE_INVALID_STATUS';
  end if;

  if p_total_rows < 0 then
    raise exception 'STUDENT_BULK_IMPORT_INVALID_ROW_COUNT';
  end if;

  select *
  into v_import
  from public.student_bulk_imports
  where id = p_import_id
  for update;

  if v_import.id is null then
    raise exception 'STUDENT_BULK_IMPORT_NOT_FOUND';
  end if;

  if v_import.status in ('completed', 'failed', 'cancelled') then
    raise exception 'STUDENT_BULK_IMPORT_ALREADY_COMPLETE';
  end if;

  if p_retry then
    select coalesce(jsonb_agg(r), '[]'::jsonb)
    into v_final_row_results
    from jsonb_array_elements(coalesce(v_import.row_results, '[]'::jsonb)) r
    where not exists (
      select 1
      from jsonb_array_elements(coalesce(p_row_results, '[]'::jsonb)) nr
      where (nr->>'rowNumber')::int = (r->>'rowNumber')::int
    );
    v_final_row_results := v_final_row_results || coalesce(p_row_results, '[]'::jsonb);

    select count(*) filter (where r->>'outcome' like 'created%'),
           count(*) filter (where r->>'outcome' = 'created_with_account'),
           count(*) filter (where r->>'outcome' in ('skipped_duplicate_in_file', 'skipped_existing_admission_number')),
           count(*) filter (where r->>'outcome' = 'failed')
    into v_created_count, v_accounts_created_count, v_skipped_count, v_failed_count
    from jsonb_array_elements(v_final_row_results) r;
  else
    v_final_row_results := coalesce(p_row_results, '[]'::jsonb);
    v_created_count := p_created_count;
    v_accounts_created_count := p_accounts_created_count;
    v_skipped_count := p_skipped_count;
    v_failed_count := p_failed_count;
  end if;

  update public.student_bulk_imports
  set
    status = p_status,
    total_rows = case when p_retry then total_rows else p_total_rows end,
    created_count = v_created_count,
    accounts_created_count = v_accounts_created_count,
    skipped_count = v_skipped_count,
    failed_count = v_failed_count,
    row_results = v_final_row_results,
    completed_at = now()
  where id = p_import_id;

  select mo.id
  into v_module_id
  from public.modules mo
  where mo.slug = 'records';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    v_import.tenant_id, v_import.initiated_by_profile_id, null, null, v_module_id,
    'records.student_bulk_import.completed', 'student', p_import_id,
    case when p_status = 'completed' then 'success' else 'failure' end,
    'system',
    jsonb_build_object('status', v_import.status),
    jsonb_build_object(
      'status', p_status,
      'createdCount', v_created_count,
      'accountsCreatedCount', v_accounts_created_count,
      'skippedCount', v_skipped_count,
      'failedCount', v_failed_count,
      'retry', p_retry
    ),
    jsonb_build_object(
      'description', 'A student bulk-import job finished processing.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select p_import_id;
end;
$$;

revoke execute on function public.complete_student_bulk_import_job(uuid, text, integer, integer, integer, integer, integer, jsonb, boolean)
from public, anon, authenticated;
grant execute on function public.complete_student_bulk_import_job(uuid, text, integer, integer, integer, integer, integer, jsonb, boolean)
to service_role;
