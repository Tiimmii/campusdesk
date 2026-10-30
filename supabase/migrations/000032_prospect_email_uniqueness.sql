-- S7-support: Prospect bulk import had no protection against duplicates
-- already in the prospects table (unlike Staff's "already a member" check
-- and Student's admission-number uniqueness) - re-uploading the same file,
-- or any spreadsheet overlapping with existing prospects, silently created
-- exact duplicate rows every time. Adds the same kind of guard Student
-- already has: an optional-but-unique identifier (email here, admission
-- number there), enforced at the DB level and mapped to a graceful
-- "skipped, already exists" outcome instead of a hard failure.

-- Partial + case-insensitive: mirrors admission_number's "unique only when
-- present" semantics (many prospects have no email at all) - a plain table
-- UNIQUE constraint can't express the WHERE clause, hence an index.
create unique index prospects_tenant_email_key
on public.prospects (tenant_id, lower(email))
where email is not null;

-- ---------------------------------------------------------------------------
-- create_prospect_record: map the new unique_violation to a stable code.
-- ---------------------------------------------------------------------------
create or replace function public.create_prospect_record(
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
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_first_name text;
  v_last_name text;
  v_email text;
  v_phone text;
  v_date_of_birth date;
  v_status text;
  v_eligibility_status text;
  v_id uuid;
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

  v_first_name := nullif(trim(p_payload->>'first_name'), '');
  v_last_name := nullif(trim(p_payload->>'last_name'), '');
  v_email := nullif(trim(p_payload->>'email'), '');
  v_phone := nullif(trim(p_payload->>'phone'), '');
  v_status := coalesce(nullif(trim(p_payload->>'status'), ''), 'inquiry');
  v_eligibility_status := coalesce(nullif(trim(p_payload->>'eligibility_status'), ''), 'pending');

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

  begin
    insert into public.prospects (
      tenant_id,
      first_name,
      last_name,
      email,
      phone,
      date_of_birth,
      status,
      eligibility_status
    )
    values (
      p_tenant_id,
      v_first_name,
      v_last_name,
      v_email,
      v_phone,
      v_date_of_birth,
      v_status,
      v_eligibility_status
    )
    returning id into v_id;
  exception
    when unique_violation then
      raise exception 'PROSPECT_RECORD_DUPLICATE_EMAIL';
    when data_exception then
      raise exception 'PROSPECT_RECORD_INVALID_PAYLOAD';
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership.id, v_module_id,
    'records.prospect.created', 'prospect', v_id, 'success', 'server_action',
    null, p_payload,
    jsonb_build_object(
      'description', 'Prospect record was created through the prospect-records RPC.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.'
    )
  );

  return query select v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- update_prospect_record: same unique_violation mapping.
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- create_prospect_record_for_import: same unique_violation mapping.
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
    when unique_violation then
      raise exception 'PROSPECT_RECORD_DUPLICATE_EMAIL';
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
