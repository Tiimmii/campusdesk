-- S9-2 (Epic 5, Story 5.1 corrective): Scope admissions requirements to
-- Admission Periods.
--
-- Sprint 8 created tenant-global admissions requirements. Story 9.1 added
-- first-class admission periods plus a backfilled "Current Admissions" bridge.
-- This migration attaches requirements to periods while preserving a legacy
-- compatibility wrapper for older local tests/flows that still call the
-- tenant-global RPC signatures during the staged Sprint 9 refactor.

-- ---------------------------------------------------------------------------
-- Period lineage column and tenant/period guard
-- ---------------------------------------------------------------------------

alter table public.admissions_requirements
  add column if not exists admission_period_id uuid references public.admission_periods(id) on delete cascade;

create index if not exists idx_admissions_requirements_period_status
  on public.admissions_requirements (admission_period_id, status, sequence);

drop index if exists public.uidx_admissions_requirements_tenant_field_key;

create unique index if not exists uidx_admissions_requirements_tenant_period_field_key
  on public.admissions_requirements (tenant_id, admission_period_id, field_key)
  where kind = 'field' and status = 'active';

create or replace function public.validate_admissions_requirement_period_tenant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period_tenant_id uuid;
begin
  if new.admission_period_id is null then
    return new;
  end if;

  select ap.tenant_id
  into v_period_tenant_id
  from public.admission_periods ap
  where ap.id = new.admission_period_id;

  if v_period_tenant_id is null then
    raise exception 'ADMISSIONS_REQUIREMENTS_PERIOD_NOT_FOUND';
  end if;

  if v_period_tenant_id <> new.tenant_id then
    raise exception 'ADMISSIONS_REQUIREMENTS_PERIOD_TENANT_MISMATCH';
  end if;

  return new;
end;
$$;

drop trigger if exists admissions_requirements_period_tenant_guard on public.admissions_requirements;
create trigger admissions_requirements_period_tenant_guard
before insert or update of tenant_id, admission_period_id on public.admissions_requirements
for each row execute function public.validate_admissions_requirement_period_tenant();

revoke execute on function public.validate_admissions_requirement_period_tenant()
from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Backfill existing tenant-global requirements into each tenant's current
-- admission period. This is intentionally conservative: rows receive lineage,
-- but existing Sprint 8 screens remain readable while the app layer switches
-- to explicit period selection.
-- ---------------------------------------------------------------------------

insert into public.admission_periods (tenant_id, title, slug, status, configuration)
select distinct ar.tenant_id, 'Current Admissions', 'current-admissions', 'open',
  jsonb_build_object(
    'backfill', true,
    'source', 'sprint-9-period-requirements-bridge',
    'notes', 'Created so existing tenant-global admissions requirements can be scoped to an Admission Period.'
  )
from public.admissions_requirements ar
where ar.admission_period_id is null
on conflict (tenant_id, slug) do nothing;

with default_periods as (
  select distinct on (ap.tenant_id) ap.tenant_id, ap.id
  from public.admission_periods ap
  where ap.slug = 'current-admissions'
  order by ap.tenant_id, ap.created_at
)
update public.admissions_requirements ar
set admission_period_id = dp.id
from default_periods dp
where ar.tenant_id = dp.tenant_id
  and ar.admission_period_id is null;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.ensure_admissions_requirements_default_period(
  p_tenant_id uuid,
  p_actor_profile_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period_id uuid;
begin
  select ap.id
  into v_period_id
  from public.admission_periods ap
  where ap.tenant_id = p_tenant_id
    and ap.slug = 'current-admissions'
  order by ap.created_at
  limit 1;

  if v_period_id is not null then
    return v_period_id;
  end if;

  insert into public.admission_periods (
    tenant_id, title, slug, status, configuration, created_by, updated_by
  )
  values (
    p_tenant_id,
    'Current Admissions',
    'current-admissions',
    'open',
    jsonb_build_object(
      'backfill', true,
      'source', 'legacy-admissions-requirements-rpc',
      'notes', 'Created by the legacy admissions requirements compatibility wrapper.'
    ),
    p_actor_profile_id,
    p_actor_profile_id
  )
  on conflict (tenant_id, slug) do update
  set updated_at = public.admission_periods.updated_at
  returning id into v_period_id;

  return v_period_id;
end;
$$;

create or replace function public.require_valid_admissions_requirement_period(
  p_tenant_id uuid,
  p_admission_period_id uuid,
  p_allow_archived boolean default false
)
returns public.admission_periods
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period public.admission_periods%rowtype;
begin
  if p_admission_period_id is null then
    raise exception 'ADMISSIONS_REQUIREMENTS_PERIOD_REQUIRED';
  end if;

  select *
  into v_period
  from public.admission_periods ap
  where ap.id = p_admission_period_id
    and ap.tenant_id = p_tenant_id
  for update;

  if v_period.id is null then
    raise exception 'ADMISSIONS_REQUIREMENTS_PERIOD_NOT_FOUND';
  end if;

  if v_period.status = 'archived' and not p_allow_archived then
    raise exception 'ADMISSIONS_REQUIREMENTS_PERIOD_ARCHIVED';
  end if;

  return v_period;
end;
$$;

revoke execute on function public.ensure_admissions_requirements_default_period(uuid, uuid)
from public, anon, authenticated;
revoke execute on function public.require_valid_admissions_requirement_period(uuid, uuid, boolean)
from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Period-aware create RPC
-- ---------------------------------------------------------------------------

create or replace function public.create_admissions_requirement_row(
  p_kind text,
  p_tenant_id uuid,
  p_tenant_slug text,
  p_admission_period_id uuid,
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
  v_period public.admission_periods%rowtype;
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

  select * into v_period
  from public.require_valid_admissions_requirement_period(p_tenant_id, p_admission_period_id, false);

  if p_kind not in ('field', 'document', 'question') then
    raise exception 'ADMISSIONS_REQUIREMENTS_INVALID_KIND';
  end if;

  begin
    v_is_required := coalesce((p_payload->>'is_required')::boolean, true);

    if p_kind = 'field' then
      v_field_key := p_payload->>'field_key';
      if v_field_key is null or v_field_key not in ('email', 'phone', 'date_of_birth') then
        raise exception 'ADMISSIONS_REQUIREMENTS_INVALID_FIELD_KEY';
      end if;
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
    where tenant_id = p_tenant_id
      and admission_period_id = p_admission_period_id;

    insert into public.admissions_requirements (
      tenant_id, admission_period_id, kind, field_key, label, helper_text, is_required, sequence
    )
    values (
      p_tenant_id, p_admission_period_id, p_kind, v_field_key, v_label, v_helper_text, v_is_required, v_next_sequence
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
      'admissionPeriodId', p_admission_period_id,
      'admission_period_id', p_admission_period_id,
      'kind', p_kind, 'fieldKey', v_field_key, 'label', v_label,
      'helperText', v_helper_text, 'isRequired', v_is_required
    ),
    jsonb_build_object(
      'admissionPeriodId', p_admission_period_id,
      'periodTitle', v_period.title,
      'description', 'Admissions application requirement was created for a selected admission period.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.'
    )
  );

  return query select v_id;
end;
$$;

-- Legacy wrapper retained for staged Sprint 9 compatibility.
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
declare
  v_actor record;
  v_period_id uuid;
begin
  select * into v_actor
  from public.resolve_admissions_requirement_actor(p_tenant_id, p_tenant_slug);

  v_period_id := public.ensure_admissions_requirements_default_period(
    p_tenant_id,
    v_actor.actor_profile_id
  );

  return query
  select created.id
  from public.create_admissions_requirement_row(
    p_kind,
    p_tenant_id,
    p_tenant_slug,
    v_period_id,
    p_payload
  ) as created;
end;
$$;

-- ---------------------------------------------------------------------------
-- Period-aware update RPC
-- ---------------------------------------------------------------------------

create or replace function public.update_admissions_requirement_row(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_admission_period_id uuid,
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
  v_period public.admission_periods%rowtype;
  v_existing public.admissions_requirements%rowtype;
  v_label text;
  v_helper_text text;
  v_is_required boolean;
  v_changed boolean;
begin
  select * into v_actor
  from public.resolve_admissions_requirement_actor(p_tenant_id, p_tenant_slug);

  select * into v_period
  from public.require_valid_admissions_requirement_period(p_tenant_id, p_admission_period_id, false);

  select * into v_existing
  from public.admissions_requirements
  where id = p_id
    and tenant_id = p_tenant_id
    and admission_period_id = p_admission_period_id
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
  where id = p_id
    and tenant_id = p_tenant_id
    and admission_period_id = p_admission_period_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions_requirements.updated', 'admissions_requirement', p_id, 'success', 'server_action',
    jsonb_build_object(
      'admissionPeriodId', p_admission_period_id,
      'admission_period_id', p_admission_period_id,
      'label', v_existing.label, 'helperText', v_existing.helper_text, 'isRequired', v_existing.is_required
    ),
    jsonb_build_object(
      'admissionPeriodId', p_admission_period_id,
      'admission_period_id', p_admission_period_id,
      'label', v_label, 'helperText', v_helper_text, 'isRequired', v_is_required
    ),
    jsonb_build_object(
      'admissionPeriodId', p_admission_period_id,
      'periodTitle', v_period.title,
      'description', 'Admissions application requirement was updated for a selected admission period.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select v_existing.id;
end;
$$;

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
declare
  v_actor record;
  v_period_id uuid;
begin
  select * into v_actor
  from public.resolve_admissions_requirement_actor(p_tenant_id, p_tenant_slug);

  select ar.admission_period_id
  into v_period_id
  from public.admissions_requirements ar
  where ar.id = p_id
    and ar.tenant_id = p_tenant_id;

  if v_period_id is null then
    v_period_id := public.ensure_admissions_requirements_default_period(
      p_tenant_id,
      v_actor.actor_profile_id
    );

    update public.admissions_requirements
    set admission_period_id = v_period_id
    where id = p_id
      and tenant_id = p_tenant_id
      and admission_period_id is null;
  end if;

  return query
  select updated.id
  from public.update_admissions_requirement_row(
    p_tenant_id,
    p_tenant_slug,
    v_period_id,
    p_id,
    p_payload
  ) as updated;
end;
$$;

-- ---------------------------------------------------------------------------
-- Period-aware archive RPC
-- ---------------------------------------------------------------------------

create or replace function public.archive_admissions_requirement_row(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_admission_period_id uuid,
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
  v_period public.admission_periods%rowtype;
  v_existing public.admissions_requirements%rowtype;
begin
  select * into v_actor
  from public.resolve_admissions_requirement_actor(p_tenant_id, p_tenant_slug);

  select * into v_period
  from public.require_valid_admissions_requirement_period(p_tenant_id, p_admission_period_id, false);

  select * into v_existing
  from public.admissions_requirements
  where id = p_id
    and tenant_id = p_tenant_id
    and admission_period_id = p_admission_period_id
  for update;

  if v_existing.id is null then
    raise exception 'ADMISSIONS_REQUIREMENTS_NOT_FOUND';
  end if;

  if v_existing.status = 'archived' then
    raise exception 'ADMISSIONS_REQUIREMENTS_ALREADY_ARCHIVED';
  end if;

  update public.admissions_requirements
  set status = 'archived'
  where id = p_id
    and tenant_id = p_tenant_id
    and admission_period_id = p_admission_period_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions_requirements.status_changed', 'admissions_requirement', p_id, 'success', 'server_action',
    jsonb_build_object(
      'admissionPeriodId', p_admission_period_id,
      'admission_period_id', p_admission_period_id,
      'status', v_existing.status
    ),
    jsonb_build_object(
      'admissionPeriodId', p_admission_period_id,
      'admission_period_id', p_admission_period_id,
      'status', 'archived'
    ),
    jsonb_build_object(
      'admissionPeriodId', p_admission_period_id,
      'periodTitle', v_period.title,
      'description', 'Admissions application requirement was archived for a selected admission period.',
      'auditContract', 'Row archive and audit insert run inside one database function transaction.'
    )
  );

  return query select v_existing.id;
end;
$$;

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
declare
  v_actor record;
  v_period_id uuid;
begin
  select * into v_actor
  from public.resolve_admissions_requirement_actor(p_tenant_id, p_tenant_slug);

  select ar.admission_period_id
  into v_period_id
  from public.admissions_requirements ar
  where ar.id = p_id
    and ar.tenant_id = p_tenant_id;

  if v_period_id is null then
    v_period_id := public.ensure_admissions_requirements_default_period(
      p_tenant_id,
      v_actor.actor_profile_id
    );

    update public.admissions_requirements
    set admission_period_id = v_period_id
    where id = p_id
      and tenant_id = p_tenant_id
      and admission_period_id is null;
  end if;

  return query
  select archived.id
  from public.archive_admissions_requirement_row(
    p_tenant_id,
    p_tenant_slug,
    v_period_id,
    p_id
  ) as archived;
end;
$$;

-- ---------------------------------------------------------------------------
-- Copy/initialize RPCs
-- ---------------------------------------------------------------------------

create or replace function public.copy_admissions_requirements_to_period(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_source_admission_period_id uuid,
  p_target_admission_period_id uuid
)
returns table (copied_count integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_source public.admission_periods%rowtype;
  v_target public.admission_periods%rowtype;
  v_count integer := 0;
begin
  select * into v_actor
  from public.resolve_admissions_requirement_actor(p_tenant_id, p_tenant_slug);

  select * into v_source
  from public.require_valid_admissions_requirement_period(p_tenant_id, p_source_admission_period_id, true);

  if v_source.id is null then
    raise exception 'ADMISSIONS_REQUIREMENTS_COPY_SOURCE_NOT_FOUND';
  end if;

  select * into v_target
  from public.require_valid_admissions_requirement_period(p_tenant_id, p_target_admission_period_id, false);

  if exists (
    select 1
    from public.admissions_requirements ar
    where ar.tenant_id = p_tenant_id
      and ar.admission_period_id = p_target_admission_period_id
      and ar.status = 'active'
  )
  or (v_target.configuration ? 'requirementsInitializedAt') then
    raise exception 'ADMISSIONS_REQUIREMENTS_ALREADY_INITIALIZED';
  end if;

  insert into public.admissions_requirements (
    tenant_id, admission_period_id, kind, field_key, label, helper_text, is_required, sequence, status
  )
  select
    p_tenant_id,
    p_target_admission_period_id,
    ar.kind,
    ar.field_key,
    ar.label,
    ar.helper_text,
    ar.is_required,
    ar.sequence,
    ar.status
  from public.admissions_requirements ar
  where ar.tenant_id = p_tenant_id
    and ar.admission_period_id = p_source_admission_period_id
    and ar.status = 'active';

  get diagnostics v_count = row_count;

  if v_count = 0 then
    raise exception 'ADMISSIONS_REQUIREMENTS_COPY_SOURCE_NOT_FOUND';
  end if;

  update public.admission_periods
  set
    configuration = coalesce(configuration, '{}'::jsonb) || jsonb_build_object(
      'requirementsInitializedAt', now(),
      'requirementsInitializationMode', 'copy',
      'requirementsSourceAdmissionPeriodId', p_source_admission_period_id,
      'requirementsCopiedCount', v_count
    ),
    updated_by = v_actor.actor_profile_id
  where id = p_target_admission_period_id
    and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions_requirements.copied', 'admission_period', p_target_admission_period_id, 'success', 'server_action',
    jsonb_build_object(
      'sourceAdmissionPeriodId', p_source_admission_period_id,
      'sourceTitle', v_source.title
    ),
    jsonb_build_object(
      'admissionPeriodId', p_target_admission_period_id,
      'admission_period_id', p_target_admission_period_id,
      'targetTitle', v_target.title,
      'copiedCount', v_count
    ),
    jsonb_build_object(
      'admissionPeriodId', p_target_admission_period_id,
      'sourceAdmissionPeriodId', p_source_admission_period_id,
      'description', 'Admissions requirements were copied into a period as independent snapshot rows.'
    )
  );

  return query select v_count;
end;
$$;

create or replace function public.initialize_admissions_period_requirements(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_target_admission_period_id uuid,
  p_source_admission_period_id uuid default null,
  p_mode text default 'blank'
)
returns table (copied_count integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_target public.admission_periods%rowtype;
  v_source_id uuid;
begin
  select * into v_actor
  from public.resolve_admissions_requirement_actor(p_tenant_id, p_tenant_slug);

  select * into v_target
  from public.require_valid_admissions_requirement_period(p_tenant_id, p_target_admission_period_id, false);

  if exists (
    select 1
    from public.admissions_requirements ar
    where ar.tenant_id = p_tenant_id
      and ar.admission_period_id = p_target_admission_period_id
      and ar.status = 'active'
  )
  or (v_target.configuration ? 'requirementsInitializedAt') then
    raise exception 'ADMISSIONS_REQUIREMENTS_ALREADY_INITIALIZED';
  end if;

  if p_mode = 'blank' then
    update public.admission_periods
    set
      configuration = coalesce(configuration, '{}'::jsonb) || jsonb_build_object(
        'requirementsInitializedAt', now(),
        'requirementsInitializationMode', 'blank',
        'requirementsCopiedCount', 0
      ),
      updated_by = v_actor.actor_profile_id
    where id = p_target_admission_period_id
      and tenant_id = p_tenant_id;

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, previous_values, new_values, data
    )
    values (
      p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
      'admissions_requirements.initialized', 'admission_period', p_target_admission_period_id, 'success', 'server_action',
      null,
      jsonb_build_object(
        'admissionPeriodId', p_target_admission_period_id,
        'admission_period_id', p_target_admission_period_id,
        'mode', 'blank',
        'copiedCount', 0
      ),
      jsonb_build_object(
        'admissionPeriodId', p_target_admission_period_id,
        'periodTitle', v_target.title,
        'description', 'Admissions requirements were initialized as blank for a selected admission period.'
      )
    );

    return query select 0;
    return;
  end if;

  if p_mode not in ('copy', 'previous', 'tenant_default') then
    raise exception 'ADMISSIONS_REQUIREMENTS_INVALID_PAYLOAD';
  end if;

  v_source_id := p_source_admission_period_id;

  if v_source_id is null and p_mode = 'tenant_default' then
    select ap.id
    into v_source_id
    from public.admission_periods ap
    where ap.tenant_id = p_tenant_id
      and ap.slug = 'current-admissions'
      and ap.id <> p_target_admission_period_id
    order by ap.created_at
    limit 1;
  end if;

  if v_source_id is null and p_mode = 'previous' then
    select ap.id
    into v_source_id
    from public.admission_periods ap
    where ap.tenant_id = p_tenant_id
      and ap.id <> p_target_admission_period_id
      and ap.status <> 'archived'
    order by ap.opens_at desc nulls last, ap.created_at desc
    limit 1;
  end if;

  if v_source_id is null then
    raise exception 'ADMISSIONS_REQUIREMENTS_COPY_SOURCE_NOT_FOUND';
  end if;

  return query
  select copied.copied_count
  from public.copy_admissions_requirements_to_period(
    p_tenant_id,
    p_tenant_slug,
    v_source_id,
    p_target_admission_period_id
  ) as copied;
end;
$$;

-- Narrow execute grants: authenticated only, never public/anon.
revoke execute on function public.create_admissions_requirement_row(text, uuid, text, uuid, jsonb) from public, anon;
revoke execute on function public.update_admissions_requirement_row(uuid, text, uuid, uuid, jsonb) from public, anon;
revoke execute on function public.archive_admissions_requirement_row(uuid, text, uuid, uuid) from public, anon;
revoke execute on function public.copy_admissions_requirements_to_period(uuid, text, uuid, uuid) from public, anon;
revoke execute on function public.initialize_admissions_period_requirements(uuid, text, uuid, uuid, text) from public, anon;

grant execute on function public.create_admissions_requirement_row(text, uuid, text, uuid, jsonb) to authenticated;
grant execute on function public.update_admissions_requirement_row(uuid, text, uuid, uuid, jsonb) to authenticated;
grant execute on function public.archive_admissions_requirement_row(uuid, text, uuid, uuid) to authenticated;
grant execute on function public.copy_admissions_requirements_to_period(uuid, text, uuid, uuid) to authenticated;
grant execute on function public.initialize_admissions_period_requirements(uuid, text, uuid, uuid, text) to authenticated;
