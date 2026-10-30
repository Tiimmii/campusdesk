-- Epic 4, Story 4.7 (s7-2): Bulk import staff records via spreadsheet.
--
-- Orchestration layer over s7-1's claim_staff_invitation_attempt/
-- finalize_staff_invitation_attempt - this migration does NOT introduce a
-- second invitation mechanism. It only adds a batch-lifecycle tracking
-- table and two RPCs around it: one user-facing (creates a queued job,
-- authenticated/auth.uid()-based, matching create_staff_record's
-- convention), one system-facing (records the finished job's per-row
-- summary, service_role-only, called by the Inngest function that does the
-- actual row-by-row deliverStaffInvitation() work in application code).
create table public.staff_bulk_imports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  initiated_by_profile_id uuid not null references public.user_profiles(id) on delete restrict,
  file_path text not null,
  file_name text not null,
  status text not null default 'queued' check (status in ('queued', 'processing', 'completed', 'failed')),
  total_rows integer not null check (total_rows >= 0),
  invited_count integer not null default 0,
  skipped_count integer not null default 0,
  failed_count integer not null default 0,
  row_results jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create trigger staff_bulk_imports_set_updated_at
before update on public.staff_bulk_imports
for each row execute function public.set_updated_at();

alter table public.staff_bulk_imports enable row level security;

-- SELECT: any active membership.manage holder in the tenant can see that
-- tenant's import jobs (platform-tier, not module-gated, matching
-- membership.manage's existing precedent from 000020/000022).
create policy staff_bulk_imports_select_permitted
on public.staff_bulk_imports for select
to authenticated
using (public.has_tenant_permission(tenant_id, 'membership.manage'));

-- No direct INSERT/UPDATE/DELETE grants to authenticated - all writes go
-- through the two security-definer RPCs below.

-- ---------------------------------------------------------------------------
-- create_staff_bulk_import_job - authenticated, runs as the acting user's own
-- session (auth.uid()), mirrors create_staff_record's authorization shape.
-- ---------------------------------------------------------------------------
create or replace function public.create_staff_bulk_import_job(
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

  if v_tenant.status = 'suspended' then
    raise exception 'STAFF_BULK_IMPORT_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STAFF_BULK_IMPORT_TENANT_NOT_ACTIVE';
  end if;

  -- Deliberately NOT module-gated: membership.manage is platform-tier
  -- authorization, matching s7-1's create_staff_invitation_attempt and
  -- 000020's update_membership_assignment.
  if not public.has_tenant_permission(p_tenant_id, 'membership.manage') then
    raise exception 'STAFF_BULK_IMPORT_FORBIDDEN';
  end if;

  if p_total_rows < 0 then
    raise exception 'STAFF_BULK_IMPORT_INVALID_ROW_COUNT';
  end if;

  insert into public.staff_bulk_imports (
    tenant_id,
    initiated_by_profile_id,
    file_path,
    file_name,
    total_rows
  )
  values (
    p_tenant_id,
    v_actor_profile_id,
    p_file_path,
    p_file_name,
    p_total_rows
  )
  returning staff_bulk_imports.id into v_id;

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
  where mo.slug = 'platform';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_actor_membership.id, v_module_id,
    'membership.bulk_import.started', 'membership', v_id, 'pending', 'server_action',
    null,
    jsonb_build_object('status', 'queued', 'totalRows', p_total_rows),
    jsonb_build_object(
      'description', 'A staff bulk-import job was queued.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.',
      'fileName', p_file_name
    )
  );

  return query select v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- complete_staff_bulk_import_job - service_role-only, called by the Inngest
-- function once it has processed every row (or failed outright before
-- processing any).
-- ---------------------------------------------------------------------------
create or replace function public.complete_staff_bulk_import_job(
  p_import_id uuid,
  p_status text,
  p_invited_count integer,
  p_skipped_count integer,
  p_failed_count integer,
  p_row_results jsonb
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

  -- A job already in a terminal state must not be silently re-completed - a
  -- duplicate/retried Inngest completion call (e.g. a race between Inngest's
  -- own retry mechanism and this function's own terminal outcome already
  -- having been recorded) would otherwise overwrite correct results with
  -- stale or re-computed ones and write a second, misleading audit row
  -- implying the job completed twice.
  if v_import.status in ('completed', 'failed') then
    raise exception 'STAFF_BULK_IMPORT_ALREADY_COMPLETE';
  end if;

  update public.staff_bulk_imports
  set
    status = p_status,
    invited_count = p_invited_count,
    skipped_count = p_skipped_count,
    failed_count = p_failed_count,
    row_results = coalesce(p_row_results, '[]'::jsonb),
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
      'invitedCount', p_invited_count,
      'skippedCount', p_skipped_count,
      'failedCount', p_failed_count
    ),
    jsonb_build_object(
      'description', 'A staff bulk-import job finished processing.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select p_import_id;
end;
$$;

comment on function public.create_staff_bulk_import_job(uuid, text, text, text, integer)
is 'Queues a staff bulk-import job after server-side membership.manage authorization. Row processing happens asynchronously via Inngest, not in this RPC.';

comment on function public.complete_staff_bulk_import_job(uuid, text, integer, integer, integer, jsonb)
is 'Records a staff bulk-import job''s final per-row outcome summary. Called by the Inngest function that performed the actual row processing, never by an end-user session.';

revoke execute on function public.create_staff_bulk_import_job(uuid, text, text, text, integer) from public, anon;
grant execute on function public.create_staff_bulk_import_job(uuid, text, text, text, integer) to authenticated;

revoke execute on function public.complete_staff_bulk_import_job(uuid, text, integer, integer, integer, jsonb)
from public;
revoke execute on function public.complete_staff_bulk_import_job(uuid, text, integer, integer, integer, jsonb)
from anon;
revoke execute on function public.complete_staff_bulk_import_job(uuid, text, integer, integer, integer, jsonb)
from authenticated;
grant execute on function public.complete_staff_bulk_import_job(uuid, text, integer, integer, integer, jsonb)
to service_role;

-- Supabase's own baseline grants give service_role DELETE/TRIGGER/REFERENCES/
-- MAINTAIN on every public table but NOT SELECT - RLS bypass (BYPASSRLS) and
-- table-level GRANTs are two separate authorization layers, and every other
-- service-role consumer in this codebase only ever calls RPCs (which run
-- with the RPC-defining role's privileges, not the caller's), never queries
-- a table directly. The Inngest bulk-import function is the first to need a
-- direct table read under service_role (matching a spreadsheet row's free-
-- text role against the assignable role-template catalog) - discovered by
-- running the function for real against the local stack and hitting
-- "permission denied for table role_templates", not by inspection.
-- role_templates is a non-sensitive global catalog already readable by any
-- authenticated user (role_templates_select_authenticated_catalog), so this
-- grant does not expose anything beyond what already required.
grant select on public.role_templates to service_role;

-- ---------------------------------------------------------------------------
-- Storage: staff-imports bucket for uploaded spreadsheets.
-- Path convention: tenants/{tenant_id}/staff-imports/{import_id}.{ext}
-- (mirrors 000011_tenant_branding_configuration.sql's
-- tenants/{tenant_id}/branding/{file_id} convention).
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'staff-imports',
  'staff-imports',
  false,
  5242880,
  '{application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv}'
)
on conflict (id) do nothing;

create policy staff_imports_select_permitted
on storage.objects for select
to authenticated
using (
  bucket_id = 'staff-imports'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'membership.manage'
  )
);

create policy staff_imports_insert_permitted
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'staff-imports'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'membership.manage'
  )
);
