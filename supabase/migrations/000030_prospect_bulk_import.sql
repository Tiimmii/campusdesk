-- Prospect bulk import (spreadsheet -> prospects records).
--
-- Simpler than staff/student bulk import: prospects have no login accounts,
-- so there is no invitation/Supabase-Auth-rate-limit subsystem here - just
-- parse, validate, and create_prospect_record_for_import in a loop. Mirrors
-- the staff/student bulk-import job-tracking shape (queued/processing/
-- completed/failed/cancelled, cancel + retry-failed-rows, mark-processing)
-- for a consistent admin experience, even though the per-row work here is
-- fast and would not strictly need a background worker on its own.
--
-- Reuses public.student_payload_date() (000018) for date_of_birth parsing -
-- despite the name, it's a generic jsonb-payload date extractor, not
-- student-specific.

create table public.prospect_bulk_imports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  initiated_by_profile_id uuid not null references public.user_profiles(id) on delete restrict,
  file_path text not null,
  file_name text not null,
  status text not null default 'queued' check (status in ('queued', 'processing', 'completed', 'failed', 'cancelled')),
  total_rows integer not null check (total_rows >= 0),
  created_count integer not null default 0,
  skipped_count integer not null default 0,
  failed_count integer not null default 0,
  row_results jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index idx_prospect_bulk_imports_tenant_id on public.prospect_bulk_imports (tenant_id);

create trigger prospect_bulk_imports_set_updated_at
before update on public.prospect_bulk_imports
for each row execute function public.set_updated_at();

alter table public.prospect_bulk_imports enable row level security;

create policy prospect_bulk_imports_select_permitted
on public.prospect_bulk_imports for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'records')
  and public.has_tenant_permission(tenant_id, 'records.prospect.manage')
);

-- ---------------------------------------------------------------------------
-- create_prospect_record_for_import - service_role-only sibling of
-- create_prospect_record (000021). Repeats the short validation/insert/audit
-- body so the already-shipped authenticated RPC stays untouched.
-- ---------------------------------------------------------------------------
create or replace function public.create_prospect_record_for_import(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_actor_profile_id uuid,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_first_name text;
  v_last_name text;
  v_email text;
  v_phone text;
  v_date_of_birth date;
  v_id uuid;
begin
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

  v_first_name := nullif(trim(p_payload->>'first_name'), '');
  v_last_name := nullif(trim(p_payload->>'last_name'), '');
  v_email := nullif(trim(p_payload->>'email'), '');
  v_phone := nullif(trim(p_payload->>'phone'), '');

  if v_first_name is null or v_last_name is null then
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
    and m.user_profile_id = p_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  if v_membership.id is null then
    raise exception 'PROSPECT_RECORD_FORBIDDEN';
  end if;

  begin
    insert into public.prospects (
      tenant_id, first_name, last_name, email, phone, date_of_birth, status, eligibility_status
    )
    values (
      p_tenant_id, v_first_name, v_last_name, v_email, v_phone, v_date_of_birth, 'inquiry', 'pending'
    )
    returning id into v_id;
  exception
    when data_exception then
      raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, p_actor_profile_id, null, v_membership.id, v_module_id,
    'records.prospect.created', 'prospect', v_id, 'success', 'system',
    null, p_payload,
    jsonb_build_object(
      'description', 'Prospect record was created by the prospect bulk-import RPC.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.',
      'source', 'prospect_bulk_import'
    )
  );

  return query select v_id;
end;
$$;

revoke execute on function public.create_prospect_record_for_import(uuid, text, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_prospect_record_for_import(uuid, text, uuid, jsonb)
  to service_role;

-- ---------------------------------------------------------------------------
-- create_prospect_bulk_import_job
-- ---------------------------------------------------------------------------
create or replace function public.create_prospect_bulk_import_job(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_file_path text,
  p_file_name text,
  p_total_rows integer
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
  v_id uuid;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'PROSPECT_BULK_IMPORT_PROFILE_REQUIRED';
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
    raise exception 'PROSPECT_BULK_IMPORT_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'PROSPECT_BULK_IMPORT_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'PROSPECT_BULK_IMPORT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'records') then
    raise exception 'PROSPECT_BULK_IMPORT_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.prospect.manage') then
    raise exception 'PROSPECT_BULK_IMPORT_FORBIDDEN';
  end if;

  if p_total_rows < 0 then
    raise exception 'PROSPECT_BULK_IMPORT_INVALID_ROW_COUNT';
  end if;

  insert into public.prospect_bulk_imports (
    tenant_id, initiated_by_profile_id, file_path, file_name, total_rows
  )
  values (
    p_tenant_id, v_actor_profile_id, p_file_path, p_file_name, p_total_rows
  )
  returning prospect_bulk_imports.id into v_id;

  select m.id, m.scope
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
    'records.prospect_bulk_import.started', 'prospect', v_id, 'pending', 'server_action',
    null,
    jsonb_build_object('status', 'queued', 'totalRows', p_total_rows),
    jsonb_build_object(
      'description', 'A prospect bulk-import job was queued.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.',
      'fileName', p_file_name
    )
  );

  return query select v_id;
end;
$$;

revoke execute on function public.create_prospect_bulk_import_job(uuid, text, text, text, integer)
  from public, anon;
grant execute on function public.create_prospect_bulk_import_job(uuid, text, text, text, integer)
  to authenticated;

-- ---------------------------------------------------------------------------
-- mark_prospect_bulk_import_processing - service_role only, idempotent
-- no-op if the job is no longer 'queued'. Purely operational, no audit
-- write, mirroring mark_student_bulk_import_processing.
-- ---------------------------------------------------------------------------
create or replace function public.mark_prospect_bulk_import_processing(
  p_import_id uuid
)
returns void
language sql
security definer
set search_path = public
as $$
  update public.prospect_bulk_imports
  set status = 'processing'
  where id = p_import_id
    and status = 'queued';
$$;

revoke execute on function public.mark_prospect_bulk_import_processing(uuid) from public, anon, authenticated;
grant execute on function public.mark_prospect_bulk_import_processing(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- complete_prospect_bulk_import_job - includes p_retry from the start
-- (unlike staff/student, which grew it in a later migration), merging
-- retried rows' new outcomes into the existing row_results rather than
-- creating a new job.
-- ---------------------------------------------------------------------------
create or replace function public.complete_prospect_bulk_import_job(
  p_import_id uuid,
  p_status text,
  p_total_rows integer,
  p_created_count integer,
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
  v_import public.prospect_bulk_imports%rowtype;
  v_module_id uuid;
  v_final_row_results jsonb;
  v_created_count integer;
  v_skipped_count integer;
  v_failed_count integer;
begin
  if p_status not in ('completed', 'failed') then
    raise exception 'PROSPECT_BULK_IMPORT_COMPLETE_INVALID_STATUS';
  end if;

  if p_total_rows < 0 then
    raise exception 'PROSPECT_BULK_IMPORT_INVALID_ROW_COUNT';
  end if;

  select *
  into v_import
  from public.prospect_bulk_imports
  where id = p_import_id
  for update;

  if v_import.id is null then
    raise exception 'PROSPECT_BULK_IMPORT_NOT_FOUND';
  end if;

  if v_import.status in ('completed', 'failed', 'cancelled') then
    raise exception 'PROSPECT_BULK_IMPORT_ALREADY_COMPLETE';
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

    select count(*) filter (where r->>'outcome' = 'created'),
           count(*) filter (where r->>'outcome' = 'skipped_duplicate_in_file'),
           count(*) filter (where r->>'outcome' = 'failed')
    into v_created_count, v_skipped_count, v_failed_count
    from jsonb_array_elements(v_final_row_results) r;
  else
    v_final_row_results := coalesce(p_row_results, '[]'::jsonb);
    v_created_count := p_created_count;
    v_skipped_count := p_skipped_count;
    v_failed_count := p_failed_count;
  end if;

  update public.prospect_bulk_imports
  set
    status = p_status,
    total_rows = case when p_retry then total_rows else p_total_rows end,
    created_count = v_created_count,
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
    'records.prospect_bulk_import.completed', 'prospect', p_import_id,
    case when p_status = 'completed' then 'success' else 'failure' end,
    'system',
    jsonb_build_object('status', v_import.status),
    jsonb_build_object(
      'status', p_status,
      'createdCount', v_created_count,
      'skippedCount', v_skipped_count,
      'failedCount', v_failed_count,
      'retry', p_retry
    ),
    jsonb_build_object(
      'description', 'A prospect bulk-import job finished processing.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select p_import_id;
end;
$$;

revoke execute on function public.complete_prospect_bulk_import_job(uuid, text, integer, integer, integer, integer, jsonb, boolean)
  from public, anon, authenticated;
grant execute on function public.complete_prospect_bulk_import_job(uuid, text, integer, integer, integer, integer, jsonb, boolean)
  to service_role;

-- ---------------------------------------------------------------------------
-- cancel_prospect_bulk_import_job
-- ---------------------------------------------------------------------------
create or replace function public.cancel_prospect_bulk_import_job(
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
  v_import public.prospect_bulk_imports%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'PROSPECT_BULK_IMPORT_PROFILE_REQUIRED';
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
    raise exception 'PROSPECT_BULK_IMPORT_TENANT_NOT_FOUND';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.prospect.manage') then
    raise exception 'PROSPECT_BULK_IMPORT_FORBIDDEN';
  end if;

  select *
  into v_import
  from public.prospect_bulk_imports
  where id = p_import_id
    and tenant_id = p_tenant_id
  for update;

  if v_import.id is null then
    raise exception 'PROSPECT_BULK_IMPORT_NOT_FOUND';
  end if;

  if v_import.status not in ('queued', 'processing') then
    raise exception 'PROSPECT_BULK_IMPORT_NOT_CANCELLABLE';
  end if;

  update public.prospect_bulk_imports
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
    'records.prospect_bulk_import.cancelled', 'prospect', p_import_id, 'success', 'server_action',
    jsonb_build_object('status', v_import.status),
    jsonb_build_object('status', 'cancelled'),
    jsonb_build_object(
      'description', 'A prospect bulk-import job was cancelled before it finished.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.',
      'caveat', 'Rows already created by the worker before cancellation took effect are not undone and are not reflected in this job''s counts.'
    )
  );

  return query select p_import_id;
end;
$$;

revoke execute on function public.cancel_prospect_bulk_import_job(uuid, text, uuid) from public, anon;
grant execute on function public.cancel_prospect_bulk_import_job(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- retry_prospect_bulk_import_job
-- ---------------------------------------------------------------------------
create or replace function public.retry_prospect_bulk_import_job(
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
  v_import public.prospect_bulk_imports%rowtype;
  v_retry_row_numbers jsonb;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'PROSPECT_BULK_IMPORT_PROFILE_REQUIRED';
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
    raise exception 'PROSPECT_BULK_IMPORT_TENANT_NOT_FOUND';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.prospect.manage') then
    raise exception 'PROSPECT_BULK_IMPORT_FORBIDDEN';
  end if;

  select *
  into v_import
  from public.prospect_bulk_imports
  where id = p_import_id
    and tenant_id = p_tenant_id
  for update;

  if v_import.id is null then
    raise exception 'PROSPECT_BULK_IMPORT_NOT_FOUND';
  end if;

  if v_import.status not in ('completed', 'failed') then
    raise exception 'PROSPECT_BULK_IMPORT_NOT_RETRYABLE';
  end if;

  select coalesce(jsonb_agg((r->>'rowNumber')::int), '[]'::jsonb)
  into v_retry_row_numbers
  from jsonb_array_elements(v_import.row_results) r
  where r->>'outcome' = 'failed';

  if jsonb_array_length(v_retry_row_numbers) = 0 then
    raise exception 'PROSPECT_BULK_IMPORT_NOTHING_TO_RETRY';
  end if;

  update public.prospect_bulk_imports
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
    'records.prospect_bulk_import.retried', 'prospect', p_import_id, 'pending', 'server_action',
    jsonb_build_object('status', v_import.status),
    jsonb_build_object('status', 'queued', 'retryRowCount', jsonb_array_length(v_retry_row_numbers)),
    jsonb_build_object(
      'description', 'A prospect bulk-import job''s previously-failed rows were queued for retry.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query
  select v_import.id, v_import.file_path, v_import.file_name, v_retry_row_numbers;
end;
$$;

revoke execute on function public.retry_prospect_bulk_import_job(uuid, text, uuid) from public, anon;
grant execute on function public.retry_prospect_bulk_import_job(uuid, text, uuid) to authenticated;

comment on function public.create_prospect_record_for_import(uuid, text, uuid, jsonb)
is 'Creates a prospect record from the trusted bulk-import worker using an explicit actor profile id, leaving the authenticated create_prospect_record RPC untouched.';

comment on function public.create_prospect_bulk_import_job(uuid, text, text, text, integer)
is 'Queues a prospect bulk-import job after server-side records.prospect.manage authorization.';

comment on function public.complete_prospect_bulk_import_job(uuid, text, integer, integer, integer, integer, jsonb, boolean)
is 'Records a prospect bulk-import job''s final per-row outcome summary. Called by the Inngest function that performed the actual row processing, never by an end-user session.';

comment on function public.cancel_prospect_bulk_import_job(uuid, text, uuid)
is 'Cancels a queued or processing prospect bulk-import job. Rows the worker already created before cancellation took effect are not undone.';

comment on function public.retry_prospect_bulk_import_job(uuid, text, uuid)
is 'Re-queues only the previously-failed rows of a completed/failed prospect bulk-import job.';

-- ---------------------------------------------------------------------------
-- Storage: prospect-imports bucket for uploaded spreadsheets.
-- Path convention: tenants/{tenant_id}/prospect-imports/{import_id}.{ext}
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'prospect-imports',
  'prospect-imports',
  false,
  5242880,
  '{application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv}'
)
on conflict (id) do nothing;

create policy prospect_imports_select_permitted
on storage.objects for select
to authenticated
using (
  bucket_id = 'prospect-imports'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'records.prospect.manage'
  )
);

create policy prospect_imports_insert_permitted
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'prospect-imports'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'records.prospect.manage'
  )
);
