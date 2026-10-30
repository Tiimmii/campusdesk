-- S16-1 (Epic 12, Story 12.1): Create a custom role (from scratch or clone).
--
-- This story proposes; it never materializes. `approval_requests` is a
-- generic dual-sign-off waiting room (architecture.md SS5.2) - this migration
-- only ever inserts 'pending' rows here. Approving/rejecting and writing the
-- real `role_templates` row is Story 12.2's job.
--
-- New module (`custom_role_templates`) self-sufficiently inserted here, not
-- just added to the local-only seed catalog - mirrors 000137's own
-- established fix for the "migrations run before the seed file on a fresh
-- reset" ordering gap (see that migration's header comment for the full
-- rationale). The seed file (supabase/seeds/001_platform_catalog.sql) keeps
-- its own canonical copy so the two stay order-independent.

-- ---------------------------------------------------------------------------
-- Module + permission
-- ---------------------------------------------------------------------------

with module_rows(slug, display_name, description, category, is_future_domain) as (
  values
    ('custom_role_templates', 'Custom Role Templates', 'School-defined role templates proposed and approved via dual School Administrator sign-off.', 'domain', false)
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

-- FR-47/FR-48: School Administrator only, never ict_administrator or any
-- other admin-adjacent role - one .manage permission covers the whole
-- propose/approve/reject lifecycle this and the next three stories build.
with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('custom_role.manage', 'custom_role_templates', 'custom_role', 'manage', 'Propose, approve, reject, and withdraw custom role template changes.', 'critical')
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

-- Role template this migration's own mapping depends on (see 000137's
-- header comment for why this self-sufficient copy is needed on a fresh
-- reset, where migrations run before 001_platform_catalog.sql).
with role_rows(slug, display_name, description, template_scope, display_order) as (
  values
    ('school_administrator', 'School Administrator', 'Primary school administrator for tenant setup and operations.', 'tenant', 20)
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

with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'custom_role.manage', true)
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
-- role_templates.tenant_id
--
-- Null = system/platform-shared (existing behavior, untouched).
-- Set = tenant-owned custom role. `is_system_template` (already exists,
-- currently always true) is the flag Story 12.2 flips to false when it
-- materializes an approved proposal into a real row here. This story never
-- inserts a row with tenant_id set (see header comment) - it only adds the
-- column and closes the RLS gap it would otherwise open.
-- ---------------------------------------------------------------------------

alter table public.role_templates
  add column tenant_id uuid references public.tenants(id) on delete cascade;

create index idx_role_templates_tenant_id on public.role_templates (tenant_id) where tenant_id is not null;

-- Tightened: previously `using (is_system_template = true)`, which read as
-- "readable by anyone" for every row that exists today (all system-shared).
-- Once a tenant-owned custom row can exist, that same clause would leak one
-- school's custom role names/existence to every other tenant. Closed in this
-- same migration that adds the column, per this story's own Scope Decision
-- #4 - the column must never ship open even for one story.
drop policy role_templates_select_authenticated_catalog on public.role_templates;

create policy role_templates_select_authenticated_catalog
on public.role_templates for select
to authenticated
using (
  tenant_id is null
  or public.is_active_member_of_tenant(tenant_id)
);

-- ---------------------------------------------------------------------------
-- approval_requests
--
-- Generic dual-sign-off waiting room per architecture.md SS5.2 - entity_type/
-- entity_id/action are deliberately generic (not role-specific) so another
-- capability can reuse this exact table later. idempotency_key is not part
-- of the architecture doc's literal column list, but Subtask 3.1 requires
-- exact-key-replay detection identical to every other mutating RPC in this
-- codebase (initiate_online_payment, initiate_payment_subaccount, etc.) -
-- added here to make that possible, same shape as those tables.
-- ---------------------------------------------------------------------------

create table public.approval_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  entity_type text not null,
  entity_id uuid,
  action text not null check (action in ('create', 'edit', 'delete')),
  proposed_state jsonb not null,
  proposed_by uuid not null references public.user_profiles(id),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  resolved_by uuid references public.user_profiles(id),
  resolved_at timestamptz,
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index uidx_approval_requests_tenant_idempotency on public.approval_requests (tenant_id, idempotency_key);
create index idx_approval_requests_tenant_id on public.approval_requests (tenant_id);
create index idx_approval_requests_entity on public.approval_requests (entity_type, entity_id);

create trigger approval_requests_set_updated_at
before update on public.approval_requests
for each row execute function public.set_updated_at();

alter table public.approval_requests enable row level security;

-- RPC-only writes (universal convention in this codebase) - select is the
-- only direct grant, gated on module-active + custom_role.manage, same shape
-- as payment_subaccounts_select_staff (000144).
create policy approval_requests_select_staff
on public.approval_requests for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'custom_role_templates')
  and public.has_tenant_permission(tenant_id, 'custom_role.manage')
);

revoke all on public.approval_requests from public, anon, authenticated;
grant select on public.approval_requests to authenticated;

comment on table public.approval_requests is 'Generic dual-sign-off waiting room (architecture.md SS5.2). This story only ever writes status = pending rows for entity_type = role_template; approving/rejecting is Story 12.2.';

-- ---------------------------------------------------------------------------
-- resolve_custom_role_actor
--
-- Shared actor-resolution helper for this domain's RPCs, mirroring
-- resolve_finance_actor's exact shape (000051/000053) - a real authenticated
-- actor with an active membership, the module active, and the permission
-- granted, or a specific CUSTOM_ROLE_* exception.
-- ---------------------------------------------------------------------------

create or replace function public.resolve_custom_role_actor(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  actor_profile_id uuid,
  actor_auth_user_id uuid,
  membership_id uuid,
  module_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_membership_id uuid;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'CUSTOM_ROLE_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'CUSTOM_ROLE_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'CUSTOM_ROLE_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'custom_role_templates') then
    raise exception 'CUSTOM_ROLE_MODULE_DISABLED';
  end if;

  select m.id
  into v_membership_id
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  if v_membership_id is null then
    raise exception 'CUSTOM_ROLE_FORBIDDEN';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'custom_role.manage') then
    raise exception 'CUSTOM_ROLE_FORBIDDEN';
  end if;

  select mo.id into v_module_id from public.modules mo where mo.slug = 'custom_role_templates';

  return query select v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_module_id;
end;
$$;

revoke all on function public.resolve_custom_role_actor(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- propose_role_template_change
--
-- One generic RPC for the whole propose lifecycle (create/edit/delete) per
-- Scope Decision #7 - this story's own UI only ever drives p_action =
-- 'create', but Stories 12.3/12.4 reuse this exact function for edit/delete
-- rather than getting their own.
--
-- AC2's "2+ School Administrators" is enforced here, server-side, as the
-- real non-bypassable boundary - counts only active school_administrator
-- memberships for the target tenant.
-- ---------------------------------------------------------------------------

create or replace function public.propose_role_template_change(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_action text,
  p_entity_id uuid,
  p_proposed_state jsonb,
  p_idempotency_key uuid
)
returns table (approval_request_id uuid, status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.approval_requests%rowtype;
  v_admin_count integer;
  v_id uuid;
  v_status text;
  v_recipient record;
begin
  if p_action not in ('create', 'edit', 'delete') then
    raise exception 'CUSTOM_ROLE_INVALID_ACTION';
  end if;

  if p_action = 'create' and p_entity_id is not null then
    raise exception 'CUSTOM_ROLE_INVALID_ACTION';
  end if;

  if p_action in ('edit', 'delete') and p_entity_id is null then
    raise exception 'CUSTOM_ROLE_INVALID_ACTION';
  end if;

  select * into v_actor from public.resolve_custom_role_actor(p_tenant_id, p_tenant_slug);

  -- Code review fix: proposed_state was previously stored as fully opaque
  -- jsonb with zero validation - a fabricated or garbage payload would sail
  -- through to a live pending row two admins could sign off on. Validates
  -- adaptively (only the keys actually present), so future actions with a
  -- different proposed_state shape (Stories 12.3/12.4) aren't forced into
  -- this story's own 'create' shape.
  if p_proposed_state ? 'name' then
    if coalesce(nullif(trim(p_proposed_state->>'name'), ''), '') = '' then
      raise exception 'CUSTOM_ROLE_INVALID_NAME';
    end if;
  end if;

  if p_proposed_state ? 'permissionCodes' then
    if exists (
      select 1
      from jsonb_array_elements_text(p_proposed_state->'permissionCodes') as elems(code)
      where not exists (select 1 from public.permissions p where p.code = elems.code)
    ) then
      raise exception 'CUSTOM_ROLE_UNKNOWN_PERMISSION_CODE';
    end if;
  end if;

  select * into v_existing
  from public.approval_requests ar
  where ar.tenant_id = p_tenant_id and ar.idempotency_key = p_idempotency_key
  for update;

  if v_existing.id is not null then
    if v_existing.action is distinct from p_action
      or v_existing.entity_id is distinct from p_entity_id
      or v_existing.proposed_state is distinct from p_proposed_state then
      raise exception 'CUSTOM_ROLE_IDEMPOTENCY_KEY_REUSED';
    end if;

    return query select v_existing.id, v_existing.status;
    return;
  end if;

  -- Code review fix: previously counted memberships only, without joining
  -- user_profiles - a suspended/deleted profile whose membership row still
  -- shows status = 'active' would count toward "2+ admins" while unable to
  -- actually be notified or sign in to co-sign. Matches the notification
  -- loop's own join shape a few lines below.
  select count(*) into v_admin_count
  from public.memberships m
  join public.role_templates rt on rt.id = m.role_template_id
  join public.user_profiles up on up.id = m.user_profile_id
  where m.tenant_id = p_tenant_id
    and m.status = 'active'
    and m.deleted_at is null
    and rt.slug = 'school_administrator'
    and up.status = 'active'
    and up.deleted_at is null;

  if v_admin_count < 2 then
    raise exception 'CUSTOM_ROLE_INSUFFICIENT_ADMINS';
  end if;

  insert into public.approval_requests (
    tenant_id, entity_type, entity_id, action, proposed_state, proposed_by, idempotency_key
  ) values (
    p_tenant_id, 'role_template', p_entity_id, p_action, p_proposed_state, v_actor.actor_profile_id, p_idempotency_key
  )
  returning approval_requests.id, approval_requests.status into v_id, v_status;

  -- AC4: every OTHER active School Administrator on the tenant is notified,
  -- never the proposer themselves, via the already-shipped Notification
  -- Engine (000139) - not a second delivery mechanism.
  for v_recipient in
    select up.id as profile_id
    from public.memberships m
    join public.role_templates rt on rt.id = m.role_template_id
    join public.user_profiles up on up.id = m.user_profile_id
    where m.tenant_id = p_tenant_id
      and m.status = 'active'
      and m.deleted_at is null
      and rt.slug = 'school_administrator'
      and up.id is distinct from v_actor.actor_profile_id
      and up.status = 'active'
      and up.deleted_at is null
  loop
    perform public.create_notification(
      p_tenant_id,
      v_recipient.profile_id,
      'role_approval',
      'A custom role proposal needs your review',
      'A School Administrator proposed a role template change that requires your sign-off before it can go live.',
      '/' || p_tenant_slug || '/permissions',
      'approval_request',
      v_id
    );
  end loop;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'role_template.change_proposed', 'approval_request', v_id, 'success', 'server_action',
    jsonb_build_object('action', p_action, 'entity_id', p_entity_id, 'proposed_state', p_proposed_state),
    jsonb_build_object('description', 'A role template change was proposed and is pending a second School Administrator''s approval.')
  );

  return query select v_id, v_status;
exception
  when unique_violation then
    -- Genuine concurrent double-submit racing on the table's own
    -- unique(tenant_id, idempotency_key) constraint - mirrors
    -- initiate_payment_subaccount's/record_payment's own unique_violation
    -- handler: return the winning row rather than raising.
    select ar.id, ar.status into v_id, v_status
    from public.approval_requests ar
    where ar.tenant_id = p_tenant_id and ar.idempotency_key = p_idempotency_key;
    return query select v_id, v_status;
end;
$$;

revoke all on function public.propose_role_template_change(uuid, text, text, uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.propose_role_template_change(uuid, text, text, uuid, jsonb, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- list_pending_role_approval_requests
--
-- AC3's "clearly shown as pending" needs a real list to render - self-service
-- read of the tenant's own pending role_template proposals, scoped to the
-- caller's own tenant via resolve_custom_role_actor.
-- ---------------------------------------------------------------------------

create or replace function public.list_pending_role_approval_requests(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  id uuid,
  action text,
  proposed_state jsonb,
  proposed_by_name text,
  status text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
begin
  select * into v_actor from public.resolve_custom_role_actor(p_tenant_id, p_tenant_slug);

  return query
  select ar.id, ar.action, ar.proposed_state, up.display_name, ar.status, ar.created_at
  from public.approval_requests ar
  join public.user_profiles up on up.id = ar.proposed_by
  where ar.tenant_id = p_tenant_id
    and ar.entity_type = 'role_template'
    and ar.status = 'pending'
  order by ar.created_at desc;
end;
$$;

revoke all on function public.list_pending_role_approval_requests(uuid, text) from public, anon, authenticated;
grant execute on function public.list_pending_role_approval_requests(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- count_active_school_administrators
--
-- AC2's UI-side companion read: memberships_select_self_or_platform (000001)
-- only lets a caller see their OWN membership row, so a plain authenticated-
-- client count would silently undercount every other admin - this RPC (same
-- resolve_custom_role_actor gate) is the only way the UI can proactively
-- disable/explain the entry point (Subtask 4.3) before the RPC's own
-- CUSTOM_ROLE_INSUFFICIENT_ADMINS becomes the real, non-bypassable boundary.
-- ---------------------------------------------------------------------------

create or replace function public.count_active_school_administrators(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_count integer;
begin
  select * into v_actor from public.resolve_custom_role_actor(p_tenant_id, p_tenant_slug);

  -- Code review fix: see the identical fix in propose_role_template_change's
  -- own v_admin_count query - a suspended/deleted profile's still-active
  -- membership must not count.
  select count(*) into v_count
  from public.memberships m
  join public.role_templates rt on rt.id = m.role_template_id
  join public.user_profiles up on up.id = m.user_profile_id
  where m.tenant_id = p_tenant_id
    and m.status = 'active'
    and m.deleted_at is null
    and rt.slug = 'school_administrator'
    and up.status = 'active'
    and up.deleted_at is null;

  return v_count;
end;
$$;

revoke all on function public.count_active_school_administrators(uuid, text) from public, anon, authenticated;
grant execute on function public.count_active_school_administrators(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Notification Engine reuse (Scope Decision #9)
--
-- Extends the already-shipped 000139 category set and module-slug mapping
-- rather than building a second delivery mechanism. Same function signature,
-- plain create or replace (no new/changed arguments - see this project's own
-- "postgres function-overload gotcha" convention for why that distinction
-- matters).
-- ---------------------------------------------------------------------------

alter table public.notifications
  drop constraint notifications_category_check,
  add constraint notifications_category_check
    check (category in ('examination', 'payment', 'admissions', 'attendance', 'announcement', 'role_approval'));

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
    when 'role_approval' then 'custom_role_templates'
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
