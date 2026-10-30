-- S6-Support: Migrate academic-structure writes to security definer RPCs.
--
-- 000008 shipped academic-structure (sessions, terms, levels, departments,
-- subjects) with direct RLS-protected writes plus a separate recordAuditEvent()
-- call from the Server Action layer. That violated the Write-Pattern Policy
-- (docs/rendering-and-interaction-patterns.md): audited mutations must run the
-- write and the audit insert in one trusted transaction so a permitted actor
-- cannot mutate the tables via PostgREST without producing an audit row.
--
-- 000012 revoked the direct INSERT/UPDATE grants assuming this RPC already
-- existed; it did not, so the app write path broke and 000015 restored the
-- grants as an emergency fix. This migration delivers the durable end-state:
--   1. Three security definer RPCs (create/update/archive) that validate, write,
--      and audit atomically, re-checking actor/tenant/permission/module inside
--      the function body (RLS does not protect a definer function).
--   2. A final revoke of the emergency direct INSERT/UPDATE grants from 000015,
--      so the RPC is the only authenticated write path (DELETE stayed revoked).
--
-- The table name is derived from a fixed p_entity_type whitelist inside each
-- function; no client-supplied identifier is ever interpolated. Each entity
-- writes a fixed, explicit column set (never reconstructed from arbitrary jsonb
-- keys). The RLS SELECT/INSERT/UPDATE policies from 000008 are left untouched —
-- they still gate rows, and the definer functions execute as owner, bypassing
-- the revoked base grants, which is the point.

-- ---------------------------------------------------------------------------
-- resolve_academic_structure_actor
-- ---------------------------------------------------------------------------
-- Shared actor/tenant/permission/module resolution for the three write RPCs
-- below (factored out to avoid tripling this logic — the same block was
-- getting hand-copied across create/update/archive). Raises the same stable
-- ACADEMIC_STRUCTURE_* codes the RPCs already surface; a raised exception
-- aborts the whole call before any DML/audit runs, exactly like the inline
-- version it replaces. Not an RPC endpoint: no execute grant is given to
-- authenticated/anon/public, so it is only reachable from inside another
-- security definer function executing as the owner (see the grant footer).
create or replace function public.resolve_academic_structure_actor(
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
    raise exception 'ACADEMIC_STRUCTURE_PROFILE_REQUIRED';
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
    raise exception 'ACADEMIC_STRUCTURE_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'ACADEMIC_STRUCTURE_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ACADEMIC_STRUCTURE_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'academic_structure.manage') then
    raise exception 'ACADEMIC_STRUCTURE_FORBIDDEN';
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
  where mo.slug = 'platform'
    and mo.is_active = true;

  if v_module_id is null then
    raise exception 'ACADEMIC_STRUCTURE_AUDIT_MODULE_NOT_FOUND';
  end if;

  return query select v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_module_id;
end;
$$;

-- Internal-only: no grant to public/anon/authenticated. Callers reach it only
-- as the owning role from inside another security definer function's body.
revoke execute on function public.resolve_academic_structure_actor(uuid, text)
from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- create_academic_structure_row
-- ---------------------------------------------------------------------------
create or replace function public.create_academic_structure_row(
  p_entity_type text,
  p_tenant_id uuid,
  p_tenant_slug text,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
-- The RETURNS TABLE column `id` shares a name with the academic-structure table
-- columns; resolve bare `id` references (RETURNING / WHERE) to the table column.
#variable_conflict use_column
declare
  v_actor record;
  v_id uuid;
  v_new jsonb;
  v_session_start date;
  v_session_end date;
  v_term_start date;
  v_term_end date;
begin
  -- Actor, tenant, permission, and audit-module re-checks (definer functions
  -- are not protected by RLS; mirror the Server Action authorization gate).
  select * into v_actor
  from public.resolve_academic_structure_actor(p_tenant_id, p_tenant_slug);

  if p_entity_type not in (
    'academic_session', 'academic_term', 'academic_level', 'department', 'subject'
  ) then
    raise exception 'ACADEMIC_STRUCTURE_INVALID_ENTITY';
  end if;

  -- From here on, p_payload->>'field'::type casts can raise a native Postgres
  -- data_exception (bad uuid/date/number text) if this RPC is ever called
  -- directly, bypassing the Zod layer that normally guarantees well-formed
  -- input. Wrap the business rules and the DML together so any such cast
  -- failure maps to a stable code instead of an opaque raw Postgres error.
  begin
    -- Cross-table business rules (ported from the TypeScript Server Actions).
    if p_entity_type = 'academic_term' then
      select s.start_date, s.end_date
      into v_session_start, v_session_end
      from public.academic_sessions s
      where s.id = (p_payload->>'session_id')::uuid
        and s.tenant_id = p_tenant_id;

      if not found then
        raise exception 'ACADEMIC_STRUCTURE_INVALID_SESSION';
      end if;

      v_term_start := (p_payload->>'start_date')::date;
      v_term_end := (p_payload->>'end_date')::date;

      if (v_term_start is not null and v_session_start is not null and v_term_start < v_session_start)
        or (v_term_start is not null and v_session_end is not null and v_term_start > v_session_end)
        or (v_term_end is not null and v_session_end is not null and v_term_end > v_session_end)
        or (v_term_end is not null and v_session_start is not null and v_term_end < v_session_start)
      then
        raise exception 'ACADEMIC_STRUCTURE_TERM_DATE_RANGE';
      end if;
    elsif p_entity_type = 'subject' then
      if p_payload->>'department_id' is not null then
        perform 1
        from public.departments d
        where d.id = (p_payload->>'department_id')::uuid
          and d.tenant_id = p_tenant_id;

        if not found then
          raise exception 'ACADEMIC_STRUCTURE_INVALID_DEPARTMENT';
        end if;
      end if;
    end if;

    case p_entity_type
      when 'academic_session' then
        insert into public.academic_sessions (tenant_id, name, start_date, end_date)
        values (
          p_tenant_id,
          p_payload->>'name',
          (p_payload->>'start_date')::date,
          (p_payload->>'end_date')::date
        )
        returning id into v_id;
      when 'academic_term' then
        insert into public.academic_terms (tenant_id, session_id, name, sequence, start_date, end_date)
        values (
          p_tenant_id,
          (p_payload->>'session_id')::uuid,
          p_payload->>'name',
          (p_payload->>'sequence')::smallint,
          (p_payload->>'start_date')::date,
          (p_payload->>'end_date')::date
        )
        returning id into v_id;
      when 'academic_level' then
        insert into public.academic_levels (tenant_id, name, category, sequence)
        values (
          p_tenant_id,
          p_payload->>'name',
          p_payload->>'category',
          (p_payload->>'sequence')::integer
        )
        returning id into v_id;
      when 'department' then
        insert into public.departments (tenant_id, name)
        values (p_tenant_id, p_payload->>'name')
        returning id into v_id;
      when 'subject' then
        insert into public.subjects (tenant_id, name, department_id)
        values (
          p_tenant_id,
          p_payload->>'name',
          (p_payload->>'department_id')::uuid
        )
        returning id into v_id;
    end case;
  exception
    when unique_violation then
      if p_entity_type = 'academic_term' then
        raise exception 'ACADEMIC_STRUCTURE_DUPLICATE_SEQUENCE';
      else
        raise exception 'ACADEMIC_STRUCTURE_DUPLICATE_NAME';
      end if;
    when data_exception then
      raise exception 'ACADEMIC_STRUCTURE_INVALID_PAYLOAD';
  end;

  v_new := p_payload;

  insert into public.audit_events (
    tenant_id,
    actor_profile_id,
    actor_auth_user_id,
    membership_id,
    module_id,
    action,
    entity_type,
    entity_id,
    outcome,
    source,
    previous_values,
    new_values,
    data
  )
  values (
    p_tenant_id,
    v_actor.actor_profile_id,
    v_actor.actor_auth_user_id,
    v_actor.membership_id,
    v_actor.module_id,
    'academic_structure.created',
    p_entity_type,
    v_id,
    'success',
    'server_action',
    null,
    v_new,
    jsonb_build_object(
      'description', 'Academic structure record was created through the academic-structure RPC.',
      'auditContract', 'Row insert and audit insert run inside one database function transaction.'
    )
  );

  return query select v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- update_academic_structure_row
-- ---------------------------------------------------------------------------
create or replace function public.update_academic_structure_row(
  p_entity_type text,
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
-- The RETURNS TABLE column `id` shares a name with the academic-structure table
-- columns; resolve bare `id` references (RETURNING / WHERE) to the table column.
#variable_conflict use_column
declare
  v_actor record;
  v_previous jsonb;
  v_new jsonb;
  v_session_start date;
  v_session_end date;
  v_term_start date;
  v_term_end date;
begin
  select * into v_actor
  from public.resolve_academic_structure_actor(p_tenant_id, p_tenant_slug);

  if p_entity_type not in (
    'academic_session', 'academic_term', 'academic_level', 'department', 'subject'
  ) then
    raise exception 'ACADEMIC_STRUCTURE_INVALID_ENTITY';
  end if;

  -- From here on, p_payload->>'field'::type casts can raise a native Postgres
  -- data_exception (bad uuid/date/number text) if this RPC is ever called
  -- directly, bypassing the Zod layer that normally guarantees well-formed
  -- input. Wrap the business rules and the DML together so any such cast
  -- failure maps to a stable code instead of an opaque raw Postgres error.
  begin
    if p_entity_type = 'academic_term' then
      select s.start_date, s.end_date
      into v_session_start, v_session_end
      from public.academic_sessions s
      where s.id = (p_payload->>'session_id')::uuid
        and s.tenant_id = p_tenant_id;

      if not found then
        raise exception 'ACADEMIC_STRUCTURE_INVALID_SESSION';
      end if;

      v_term_start := (p_payload->>'start_date')::date;
      v_term_end := (p_payload->>'end_date')::date;

      if (v_term_start is not null and v_session_start is not null and v_term_start < v_session_start)
        or (v_term_start is not null and v_session_end is not null and v_term_start > v_session_end)
        or (v_term_end is not null and v_session_end is not null and v_term_end > v_session_end)
        or (v_term_end is not null and v_session_start is not null and v_term_end < v_session_start)
      then
        raise exception 'ACADEMIC_STRUCTURE_TERM_DATE_RANGE';
      end if;
    elsif p_entity_type = 'subject' then
      if p_payload->>'department_id' is not null then
        perform 1
        from public.departments d
        where d.id = (p_payload->>'department_id')::uuid
          and d.tenant_id = p_tenant_id;

        if not found then
          raise exception 'ACADEMIC_STRUCTURE_INVALID_DEPARTMENT';
        end if;
      end if;
    end if;

    case p_entity_type
      when 'academic_session' then
        select jsonb_build_object(
          'name', name, 'start_date', start_date, 'end_date', end_date, 'status', status
        )
        into v_previous
        from public.academic_sessions
        where id = p_id and tenant_id = p_tenant_id;

        if not found then
          raise exception 'ACADEMIC_STRUCTURE_NOT_FOUND';
        end if;

        update public.academic_sessions
        set name = p_payload->>'name',
            start_date = (p_payload->>'start_date')::date,
            end_date = (p_payload->>'end_date')::date,
            status = p_payload->>'status'
        where id = p_id and tenant_id = p_tenant_id;
      when 'academic_term' then
        select jsonb_build_object(
          'session_id', session_id, 'name', name, 'sequence', sequence,
          'start_date', start_date, 'end_date', end_date, 'status', status
        )
        into v_previous
        from public.academic_terms
        where id = p_id and tenant_id = p_tenant_id;

        if not found then
          raise exception 'ACADEMIC_STRUCTURE_NOT_FOUND';
        end if;

        update public.academic_terms
        set session_id = (p_payload->>'session_id')::uuid,
            name = p_payload->>'name',
            sequence = (p_payload->>'sequence')::smallint,
            start_date = (p_payload->>'start_date')::date,
            end_date = (p_payload->>'end_date')::date,
            status = p_payload->>'status'
        where id = p_id and tenant_id = p_tenant_id;
      when 'academic_level' then
        select jsonb_build_object(
          'name', name, 'category', category, 'sequence', sequence
        )
        into v_previous
        from public.academic_levels
        where id = p_id and tenant_id = p_tenant_id;

        if not found then
          raise exception 'ACADEMIC_STRUCTURE_NOT_FOUND';
        end if;

        update public.academic_levels
        set name = p_payload->>'name',
            category = p_payload->>'category',
            sequence = (p_payload->>'sequence')::integer
        where id = p_id and tenant_id = p_tenant_id;
      when 'department' then
        select jsonb_build_object('name', name)
        into v_previous
        from public.departments
        where id = p_id and tenant_id = p_tenant_id;

        if not found then
          raise exception 'ACADEMIC_STRUCTURE_NOT_FOUND';
        end if;

        update public.departments
        set name = p_payload->>'name'
        where id = p_id and tenant_id = p_tenant_id;
      when 'subject' then
        select jsonb_build_object('name', name, 'department_id', department_id)
        into v_previous
        from public.subjects
        where id = p_id and tenant_id = p_tenant_id;

        if not found then
          raise exception 'ACADEMIC_STRUCTURE_NOT_FOUND';
        end if;

        update public.subjects
        set name = p_payload->>'name',
            department_id = (p_payload->>'department_id')::uuid
        where id = p_id and tenant_id = p_tenant_id;
    end case;
  exception
    when unique_violation then
      if p_entity_type = 'academic_term' then
        raise exception 'ACADEMIC_STRUCTURE_DUPLICATE_SEQUENCE';
      else
        raise exception 'ACADEMIC_STRUCTURE_DUPLICATE_NAME';
      end if;
    when data_exception then
      raise exception 'ACADEMIC_STRUCTURE_INVALID_PAYLOAD';
  end;

  v_new := p_payload;

  insert into public.audit_events (
    tenant_id,
    actor_profile_id,
    actor_auth_user_id,
    membership_id,
    module_id,
    action,
    entity_type,
    entity_id,
    outcome,
    source,
    previous_values,
    new_values,
    data
  )
  values (
    p_tenant_id,
    v_actor.actor_profile_id,
    v_actor.actor_auth_user_id,
    v_actor.membership_id,
    v_actor.module_id,
    'academic_structure.updated',
    p_entity_type,
    p_id,
    'success',
    'server_action',
    v_previous,
    v_new,
    jsonb_build_object(
      'description', 'Academic structure record was updated through the academic-structure RPC.',
      'auditContract', 'Row update and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- archive_academic_structure_row
-- ---------------------------------------------------------------------------
create or replace function public.archive_academic_structure_row(
  p_entity_type text,
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
-- The RETURNS TABLE column `id` shares a name with the academic-structure table
-- columns; resolve bare `id` references (RETURNING / WHERE) to the table column.
#variable_conflict use_column
declare
  v_actor record;
  v_old_status text;
begin
  select * into v_actor
  from public.resolve_academic_structure_actor(p_tenant_id, p_tenant_slug);

  if p_entity_type not in (
    'academic_session', 'academic_term', 'academic_level', 'department', 'subject'
  ) then
    raise exception 'ACADEMIC_STRUCTURE_INVALID_ENTITY';
  end if;

  case p_entity_type
    when 'academic_session' then
      select status into v_old_status
      from public.academic_sessions
      where id = p_id and tenant_id = p_tenant_id;

      if not found then
        raise exception 'ACADEMIC_STRUCTURE_NOT_FOUND';
      end if;
      if v_old_status = 'archived' then
        raise exception 'ACADEMIC_STRUCTURE_ALREADY_ARCHIVED';
      end if;

      update public.academic_sessions
      set status = 'archived'
      where id = p_id and tenant_id = p_tenant_id;
    when 'academic_term' then
      select status into v_old_status
      from public.academic_terms
      where id = p_id and tenant_id = p_tenant_id;

      if not found then
        raise exception 'ACADEMIC_STRUCTURE_NOT_FOUND';
      end if;
      if v_old_status = 'archived' then
        raise exception 'ACADEMIC_STRUCTURE_ALREADY_ARCHIVED';
      end if;

      update public.academic_terms
      set status = 'archived'
      where id = p_id and tenant_id = p_tenant_id;
    when 'academic_level' then
      select status into v_old_status
      from public.academic_levels
      where id = p_id and tenant_id = p_tenant_id;

      if not found then
        raise exception 'ACADEMIC_STRUCTURE_NOT_FOUND';
      end if;
      if v_old_status = 'archived' then
        raise exception 'ACADEMIC_STRUCTURE_ALREADY_ARCHIVED';
      end if;

      update public.academic_levels
      set status = 'archived'
      where id = p_id and tenant_id = p_tenant_id;
    when 'department' then
      select status into v_old_status
      from public.departments
      where id = p_id and tenant_id = p_tenant_id;

      if not found then
        raise exception 'ACADEMIC_STRUCTURE_NOT_FOUND';
      end if;
      if v_old_status = 'archived' then
        raise exception 'ACADEMIC_STRUCTURE_ALREADY_ARCHIVED';
      end if;

      update public.departments
      set status = 'archived'
      where id = p_id and tenant_id = p_tenant_id;
    when 'subject' then
      select status into v_old_status
      from public.subjects
      where id = p_id and tenant_id = p_tenant_id;

      if not found then
        raise exception 'ACADEMIC_STRUCTURE_NOT_FOUND';
      end if;
      if v_old_status = 'archived' then
        raise exception 'ACADEMIC_STRUCTURE_ALREADY_ARCHIVED';
      end if;

      update public.subjects
      set status = 'archived'
      where id = p_id and tenant_id = p_tenant_id;
  end case;

  insert into public.audit_events (
    tenant_id,
    actor_profile_id,
    actor_auth_user_id,
    membership_id,
    module_id,
    action,
    entity_type,
    entity_id,
    outcome,
    source,
    previous_values,
    new_values,
    data
  )
  values (
    p_tenant_id,
    v_actor.actor_profile_id,
    v_actor.actor_auth_user_id,
    v_actor.membership_id,
    v_actor.module_id,
    'academic_structure.status_changed',
    p_entity_type,
    p_id,
    'success',
    'server_action',
    jsonb_build_object('status', v_old_status),
    jsonb_build_object('status', 'archived'),
    jsonb_build_object(
      'description', 'Academic structure record was archived through the academic-structure RPC.',
      'auditContract', 'Row archive and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

-- Narrow execute grants: authenticated only, never public/anon.
revoke execute on function public.create_academic_structure_row(text, uuid, text, jsonb) from public, anon;
revoke execute on function public.update_academic_structure_row(text, uuid, text, uuid, jsonb) from public, anon;
revoke execute on function public.archive_academic_structure_row(text, uuid, text, uuid) from public, anon;

grant execute on function public.create_academic_structure_row(text, uuid, text, jsonb) to authenticated;
grant execute on function public.update_academic_structure_row(text, uuid, text, uuid, jsonb) to authenticated;
grant execute on function public.archive_academic_structure_row(text, uuid, text, uuid) to authenticated;

-- Reverse the emergency direct-write grants from 000015. The RPCs above are now
-- the only authenticated write path; direct INSERT/UPDATE as `authenticated`
-- must again fail with permission denied (the intent of 000012). DELETE was
-- never re-granted. SELECT grants and the RLS read policies are unchanged.
revoke insert, update on
  public.academic_sessions,
  public.academic_terms,
  public.academic_levels,
  public.departments,
  public.subjects
from authenticated;
