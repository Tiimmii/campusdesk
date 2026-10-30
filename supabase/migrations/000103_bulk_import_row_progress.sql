-- User asked for a live-updating toast while a staff/student bulk import
-- runs, instead of a static "Processing..." sentence until the job
-- finishes. Nothing today tracks progress between 'processing' and the
-- terminal write - complete_staff_bulk_import_job/complete_student_bulk_
-- import_job write invited_count/skipped_count/etc. exactly once, at the
-- very end (see 000023/000024). Adds one column plus one idempotent,
-- service_role-only RPC per domain, mirroring mark_staff_bulk_import_
-- processing/mark_student_bulk_import_processing's exact minimal shape
-- (000025) - the Inngest function calls this once per row, right after
-- that row's own outcome is determined, inside the same step.run it
-- already has (no new step, no new Inngest overhead).

alter table public.staff_bulk_imports
  add column rows_processed integer not null default 0;

alter table public.student_bulk_imports
  add column rows_processed integer not null default 0;

-- ---------------------------------------------------------------------------
-- set_staff_bulk_import_progress / set_student_bulk_import_progress
-- service_role only. Writes an ABSOLUTE "processed through row N" value
-- (via greatest()), not an increment - safe if the Inngest step.run body
-- that calls this is ever retried (retries would call this again with the
-- same or an earlier rowIndex, never regressing the stored value). A no-op
-- once the job has already reached a terminal status, matching mark_*_
-- processing's identical guard against writing over a finished job.
-- ---------------------------------------------------------------------------
create or replace function public.set_staff_bulk_import_progress(
  p_import_id uuid,
  p_rows_processed integer
)
returns void
language sql
security definer
set search_path = public
as $$
  update public.staff_bulk_imports
  set rows_processed = greatest(rows_processed, p_rows_processed)
  where id = p_import_id
    and status = 'processing';
$$;

create or replace function public.set_student_bulk_import_progress(
  p_import_id uuid,
  p_rows_processed integer
)
returns void
language sql
security definer
set search_path = public
as $$
  update public.student_bulk_imports
  set rows_processed = greatest(rows_processed, p_rows_processed)
  where id = p_import_id
    and status = 'processing';
$$;

revoke execute on function public.set_staff_bulk_import_progress(uuid, integer)
from public, anon, authenticated;
grant execute on function public.set_staff_bulk_import_progress(uuid, integer)
to service_role;

revoke execute on function public.set_student_bulk_import_progress(uuid, integer)
from public, anon, authenticated;
grant execute on function public.set_student_bulk_import_progress(uuid, integer)
to service_role;

-- ---------------------------------------------------------------------------
-- retry_staff_bulk_import_job / retry_student_bulk_import_job (000025) reset
-- status to 'queued' on retry but never touched rows_processed, which didn't
-- exist yet at the time. Left alone, a retry of e.g. 5 previously-failed
-- rows out of an original 30-row job would keep whatever rows_processed
-- value the FIRST run last wrote (up to 30) - greatest() in
-- set_staff_bulk_import_progress would then never let it drop back down as
-- the retry's own rowIndex counts 0..4, so the progress toast would show a
-- stuck, nonsensical count instead of the retry's real progress. Re-created
-- here with the exact same body as 000025, plus rows_processed = 0 added to
-- the one UPDATE each function already had - no other line changed.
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
  set status = 'queued', rows_processed = 0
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
  set status = 'queued', rows_processed = 0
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
