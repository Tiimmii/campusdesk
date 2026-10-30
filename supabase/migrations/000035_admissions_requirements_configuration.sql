-- S8-1 (Epic 5, Story 5.1): Configure admissions application requirements.
--
-- First real story against the `admissions` domain module - it exists today
-- only as a placeholder (`is_future_domain = true`, see 001_platform_catalog.sql).
-- This migration makes it real, mirroring 000018_student_records_foundation.sql's
-- exact precedent for flipping `records` from placeholder to real.
--
-- `admissions_requirements` is a list table, not a single settings row: an
-- admin defines any number of requirements, each one of three kinds -
--   'field'    - toggles one of the three optional Prospect intake fields
--                (email, phone, date_of_birth) to required. first_name/
--                last_name stay always-required (mirrors prospects' own
--                not-null columns) and are never represented as rows here.
--   'document' - a named document-upload requirement (e.g. "O'Level
--                results"). This migration only defines the requirement;
--                collecting/storing the uploaded file is a later story's job
--                (storage path convention already exists per architecture.md:
--                tenants/{tenant_id}/admissions/{prospect_id}/documents/{file_id}).
--   'question' - a free-text prompt requirement. Collecting the answer is
--                also a later story's job.
--
-- Write pattern: per docs/rendering-and-interaction-patterns.md's
-- Write-Pattern Policy, every write here produces an audit row, so every
-- write is RPC-mediated (security definer, audit insert in the same
-- transaction). Modeled directly on 000016_academic_structure_write_rpc.sql's
-- generic p_entity_type-dispatch RPC family (create/update/archive), with
-- p_kind standing in for p_entity_type, and one addition that migration's
-- helper doesn't need: this table is module-gated, academic_structure isn't,
-- so resolve_admissions_requirement_actor also checks
-- has_active_tenant_module(tenant_id, 'admissions').

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

create table public.admissions_requirements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  kind text not null check (kind in ('field', 'document', 'question')),
  field_key text check (field_key in ('email', 'phone', 'date_of_birth')),
  label text not null,
  helper_text text,
  is_required boolean not null default true,
  sequence integer not null default 0,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admissions_requirements_field_key_matches_kind check (
    (kind = 'field' and field_key is not null)
    or (kind <> 'field' and field_key is null)
  )
);

-- One "require email"/"require phone"/"require date of birth" row per tenant
-- at most - a partial index (not a plain unique(tenant_id, field_key)) since
-- field_key is null for document/question rows and should not constrain them.
create unique index uidx_admissions_requirements_tenant_field_key
  on public.admissions_requirements (tenant_id, field_key)
  where kind = 'field';

create index idx_admissions_requirements_tenant_status
  on public.admissions_requirements (tenant_id, status);

create trigger admissions_requirements_set_updated_at
before update on public.admissions_requirements
for each row execute function public.set_updated_at();

alter table public.admissions_requirements enable row level security;

create policy admissions_requirements_select_permitted
on public.admissions_requirements for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'admissions')
  and public.has_tenant_permission(tenant_id, 'admissions.requirements.read')
);

-- No insert/update/delete policies - every write is RPC-mediated below, per
-- the Write-Pattern Policy (this table's writes all produce audit rows).

-- ---------------------------------------------------------------------------
-- Flip the admissions module from placeholder to real
-- ---------------------------------------------------------------------------

update public.modules
set is_future_domain = false,
    updated_at = now()
where slug = 'admissions';

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('admissions.requirements.read', 'admissions', 'requirements', 'read', 'Read tenant admissions application requirements.', 'standard'),
    ('admissions.requirements.manage', 'admissions', 'requirements', 'manage', 'Create, update, and archive tenant admissions application requirements.', 'sensitive')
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

-- Granted to both school_administrator and admissions_officer - resolved
-- directly with the user during this story: admissions requirements
-- configuration is an operational admissions-team responsibility, not
-- locked to School Administrator the way institution-identity config is.
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'admissions.requirements.read', true),
    ('school_administrator', 'admissions.requirements.manage', true),
    ('admissions_officer', 'admissions.requirements.read', true),
    ('admissions_officer', 'admissions.requirements.manage', true)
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
-- resolve_admissions_requirement_actor
-- ---------------------------------------------------------------------------
-- Shared actor/tenant/permission/module resolution for the three write RPCs
-- below, mirroring resolve_academic_structure_actor (000016) exactly, plus
-- the module-enabled check that helper doesn't need. Internal-only: no
-- execute grant, only reachable from inside another security definer
-- function's body.
create or replace function public.resolve_admissions_requirement_actor(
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
    raise exception 'ADMISSIONS_REQUIREMENTS_PROFILE_REQUIRED';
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
    raise exception 'ADMISSIONS_REQUIREMENTS_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'ADMISSIONS_REQUIREMENTS_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ADMISSIONS_REQUIREMENTS_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'admissions') then
    raise exception 'ADMISSIONS_REQUIREMENTS_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'admissions.requirements.manage') then
    raise exception 'ADMISSIONS_REQUIREMENTS_FORBIDDEN';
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
  into v_module_id
  from public.modules mo
  where mo.slug = 'admissions'
    and mo.is_active = true;

  if v_module_id is null then
    raise exception 'ADMISSIONS_REQUIREMENTS_AUDIT_MODULE_NOT_FOUND';
  end if;

  return query select v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_module_id;
end;
$$;

revoke execute on function public.resolve_admissions_requirement_actor(uuid, text)
from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- create_admissions_requirement_row
-- ---------------------------------------------------------------------------
create or replace function public.create_admissions_requirement_row(
  p_kind text,
  p_tenant_id uuid,
  p_tenant_slug text,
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
  v_id uuid;
  v_field_key text;
  v_label text;
  v_helper_text text;
  v_is_required boolean;
  v_next_sequence integer;
  v_field_labels jsonb := jsonb_build_object(
    'email', 'Email address',
    'phone', 'Phone number',
    'date_of_birth', 'Date of birth'
  );
begin
  select * into v_actor
  from public.resolve_admissions_requirement_actor(p_tenant_id, p_tenant_slug);

  if p_kind not in ('field', 'document', 'question') then
    raise exception 'ADMISSIONS_REQUIREMENTS_INVALID_KIND';
  end if;

  begin
    -- Cast inside the guarded block: a malformed is_required value must map
    -- to ADMISSIONS_REQUIREMENTS_INVALID_PAYLOAD, not an opaque raw
    -- Postgres data_exception.
    v_is_required := coalesce((p_payload->>'is_required')::boolean, true);

    if p_kind = 'field' then
      v_field_key := p_payload->>'field_key';
      if v_field_key is null or v_field_key not in ('email', 'phone', 'date_of_birth') then
        raise exception 'ADMISSIONS_REQUIREMENTS_INVALID_FIELD_KEY';
      end if;
      -- label/helper_text are server-derived for field kind, never trusted
      -- from the client - document/question kind take label/helper_text
      -- from the payload since they're admin-authored content.
      v_label := v_field_labels->>v_field_key;
      v_helper_text := null;
    else
      v_field_key := null;
      v_label := nullif(trim(p_payload->>'label'), '');
      v_helper_text := nullif(trim(p_payload->>'helper_text'), '');
      if v_label is null then
        raise exception 'ADMISSIONS_REQUIREMENTS_LABEL_REQUIRED';
      end if;
    end if;

    select coalesce(max(sequence) + 1, 0)
    into v_next_sequence
    from public.admissions_requirements
    where tenant_id = p_tenant_id;

    insert into public.admissions_requirements (
      tenant_id, kind, field_key, label, helper_text, is_required, sequence
    )
    values (
      p_tenant_id, p_kind, v_field_key, v_label, v_helper_text, v_is_required, v_next_sequence
    )
    returning id into v_id;
  exception
    when unique_violation then
      raise exception 'ADMISSIONS_REQUIREMENTS_DUPLICATE_FIELD_REQUIREMENT';
    when data_exception then
      raise exception 'ADMISSIONS_REQUIREMENTS_INVALID_PAYLOAD';
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions_requirements.created', 'admissions_requirement', v_id, 'success', 'server_action', null,
    jsonb_build_object(
      'kind', p_kind, 'fieldKey', v_field_key, 'label', v_label,
      'helperText', v_helper_text, 'isRequired', v_is_required
    ),
    jsonb_build_object(
      'description', 'Admissions application requirement was created through the admissions-requirements RPC.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.'
    )
  );

  return query select v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- update_admissions_requirement_row
-- ---------------------------------------------------------------------------
-- kind/field_key are immutable after creation (delete+recreate to change
-- which field/kind a requirement targets) - only label/helper_text/
-- is_required are editable. For kind='field' rows, label stays server-
-- derived (not accepted from p_payload) so a client can never rename what a
-- field-toggle row displays as.
create or replace function public.update_admissions_requirement_row(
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
  v_actor record;
  v_existing public.admissions_requirements%rowtype;
  v_label text;
  v_helper_text text;
  v_is_required boolean;
  v_changed boolean;
begin
  select * into v_actor
  from public.resolve_admissions_requirement_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.admissions_requirements
  where id = p_id and tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'ADMISSIONS_REQUIREMENTS_NOT_FOUND';
  end if;

  begin
    v_is_required := coalesce((p_payload->>'is_required')::boolean, v_existing.is_required);
    if v_existing.kind = 'field' then
      v_label := v_existing.label;
      v_helper_text := v_existing.helper_text;
    else
      v_label := coalesce(nullif(trim(p_payload->>'label'), ''), v_existing.label);
      v_helper_text := nullif(trim(coalesce(p_payload->>'helper_text', v_existing.helper_text)), '');
    end if;
  exception
    when data_exception then
      raise exception 'ADMISSIONS_REQUIREMENTS_INVALID_PAYLOAD';
  end;

  v_changed :=
    v_label is distinct from v_existing.label
    or v_helper_text is distinct from v_existing.helper_text
    or v_is_required is distinct from v_existing.is_required;

  if not v_changed then
    return query select v_existing.id;
    return;
  end if;

  update public.admissions_requirements
  set label = v_label,
      helper_text = v_helper_text,
      is_required = v_is_required
  where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions_requirements.updated', 'admissions_requirement', p_id, 'success', 'server_action',
    jsonb_build_object(
      'label', v_existing.label, 'helperText', v_existing.helper_text, 'isRequired', v_existing.is_required
    ),
    jsonb_build_object(
      'label', v_label, 'helperText', v_helper_text, 'isRequired', v_is_required
    ),
    jsonb_build_object(
      'description', 'Admissions application requirement was updated through the admissions-requirements RPC.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select v_existing.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- archive_admissions_requirement_row
-- ---------------------------------------------------------------------------
create or replace function public.archive_admissions_requirement_row(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_existing public.admissions_requirements%rowtype;
begin
  select * into v_actor
  from public.resolve_admissions_requirement_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.admissions_requirements
  where id = p_id and tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'ADMISSIONS_REQUIREMENTS_NOT_FOUND';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'ADMISSIONS_REQUIREMENTS_ALREADY_ARCHIVED';
  end if;

  update public.admissions_requirements
  set status = 'archived'
  where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions_requirements.status_changed', 'admissions_requirement', p_id, 'success', 'server_action',
    jsonb_build_object('status', v_existing.status),
    jsonb_build_object('status', 'archived'),
    jsonb_build_object(
      'description', 'Admissions application requirement was archived through the admissions-requirements RPC.',
      'auditContract', 'Row archive and audit insert run inside one database function transaction.'
    )
  );

  return query select v_existing.id;
end;
$$;

-- Narrow execute grants: authenticated only, never public/anon.
revoke execute on function public.create_admissions_requirement_row(text, uuid, text, jsonb) from public, anon;
revoke execute on function public.update_admissions_requirement_row(uuid, text, uuid, jsonb) from public, anon;
revoke execute on function public.archive_admissions_requirement_row(uuid, text, uuid) from public, anon;

grant execute on function public.create_admissions_requirement_row(text, uuid, text, jsonb) to authenticated;
grant execute on function public.update_admissions_requirement_row(uuid, text, uuid, jsonb) to authenticated;
grant execute on function public.archive_admissions_requirement_row(uuid, text, uuid) to authenticated;
