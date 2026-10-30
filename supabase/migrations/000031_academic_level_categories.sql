-- S7-support: Level categories (grouping/filtering for academic levels).
--
-- academic_levels.category was a free-text column: no dedup, no way to
-- browse "what categories exist", and nothing to filter/group by. Replaces
-- it with a proper level_categories lookup table (mirrors departments'
-- shape and RLS exactly) plus academic_levels.category_id, so levels can be
-- assigned an existing category from a managed list instead of retyping a
-- string per row.

create table public.level_categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  status text not null default 'active'
    check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint level_categories_tenant_name_key unique (tenant_id, name)
);

create trigger level_categories_set_updated_at
before update on public.level_categories
for each row execute function public.set_updated_at();

alter table public.level_categories enable row level security;

create policy level_categories_select_permitted
on public.level_categories for select
to authenticated
using (public.has_tenant_permission(tenant_id, 'academic_structure.read'));

create policy level_categories_insert_permitted
on public.level_categories for insert
to authenticated
with check (public.has_tenant_permission(tenant_id, 'academic_structure.manage'));

create policy level_categories_update_permitted
on public.level_categories for update
to authenticated
using (public.has_tenant_permission(tenant_id, 'academic_structure.manage'))
with check (public.has_tenant_permission(tenant_id, 'academic_structure.manage'));

-- 000012's `alter default privileges ... revoke insert, update, delete on
-- tables from authenticated` already applies to this new table, so no
-- explicit revoke is needed here (matches the other four academic-structure
-- tables' end state after 000016's cleanup revoke) - the RPCs below are the
-- only write path, same as sessions/terms/levels/departments/subjects.

alter table public.academic_levels
  add column category_id uuid references public.level_categories(id) on delete set null;

create index academic_levels_tenant_category_idx on public.academic_levels (tenant_id, category_id);

-- Backfill: turn each tenant's distinct existing free-text category values
-- into level_categories rows, then point the levels at them.
insert into public.level_categories (tenant_id, name)
select distinct al.tenant_id, al.category
from public.academic_levels al
where al.category is not null and btrim(al.category) <> ''
on conflict (tenant_id, name) do nothing;

update public.academic_levels al
set category_id = lc.id
from public.level_categories lc
where lc.tenant_id = al.tenant_id
  and lc.name = al.category
  and al.category is not null;

alter table public.academic_levels drop column category;

-- ---------------------------------------------------------------------------
-- create_academic_structure_row: add level_category entity + switch
-- academic_level to category_id (validated like subject.department_id).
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
  select * into v_actor
  from public.resolve_academic_structure_actor(p_tenant_id, p_tenant_slug);

  if p_entity_type not in (
    'academic_session', 'academic_term', 'academic_level', 'department', 'subject', 'level_category'
  ) then
    raise exception 'ACADEMIC_STRUCTURE_INVALID_ENTITY';
  end if;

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
    elsif p_entity_type = 'academic_level' then
      if p_payload->>'category_id' is not null then
        perform 1
        from public.level_categories lc
        where lc.id = (p_payload->>'category_id')::uuid
          and lc.tenant_id = p_tenant_id;

        if not found then
          raise exception 'ACADEMIC_STRUCTURE_INVALID_CATEGORY';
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
        insert into public.academic_levels (tenant_id, name, category_id, sequence)
        values (
          p_tenant_id,
          p_payload->>'name',
          (p_payload->>'category_id')::uuid,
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
      when 'level_category' then
        insert into public.level_categories (tenant_id, name)
        values (p_tenant_id, p_payload->>'name')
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
-- update_academic_structure_row: switch academic_level to category_id.
-- level_category is deliberately NOT added to the valid-entity list here -
-- there is no rename feature, only create + archive, so update must keep
-- raising ACADEMIC_STRUCTURE_INVALID_ENTITY for it.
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
    elsif p_entity_type = 'academic_level' then
      if p_payload->>'category_id' is not null then
        perform 1
        from public.level_categories lc
        where lc.id = (p_payload->>'category_id')::uuid
          and lc.tenant_id = p_tenant_id;

        if not found then
          raise exception 'ACADEMIC_STRUCTURE_INVALID_CATEGORY';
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
          'name', name, 'category_id', category_id, 'sequence', sequence
        )
        into v_previous
        from public.academic_levels
        where id = p_id and tenant_id = p_tenant_id;

        if not found then
          raise exception 'ACADEMIC_STRUCTURE_NOT_FOUND';
        end if;

        update public.academic_levels
        set name = p_payload->>'name',
            category_id = (p_payload->>'category_id')::uuid,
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
-- archive_academic_structure_row: add level_category entity.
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
#variable_conflict use_column
declare
  v_actor record;
  v_old_status text;
begin
  select * into v_actor
  from public.resolve_academic_structure_actor(p_tenant_id, p_tenant_slug);

  if p_entity_type not in (
    'academic_session', 'academic_term', 'academic_level', 'department', 'subject', 'level_category'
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
    when 'level_category' then
      select status into v_old_status
      from public.level_categories
      where id = p_id and tenant_id = p_tenant_id;

      if not found then
        raise exception 'ACADEMIC_STRUCTURE_NOT_FOUND';
      end if;
      if v_old_status = 'archived' then
        raise exception 'ACADEMIC_STRUCTURE_ALREADY_ARCHIVED';
      end if;

      update public.level_categories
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
