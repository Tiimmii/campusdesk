-- S11-1 (Epic 7, Story 7.1): Manage question banks.
--
-- First real story against the `examinations` domain module - it exists
-- today only as a placeholder (`is_future_domain = true`, see
-- supabase/seeds/001_platform_catalog.sql). This migration makes it real,
-- mirroring 000051_finance_fee_configuration.sql's exact precedent for
-- flipping a module from placeholder to real.
--
-- resolve_examination_actor takes its permission code as a MANDATORY third
-- parameter with no default, from this first migration onward. This is a
-- direct, deliberate response to last sprint's resolve_finance_actor
-- incident (000052 added a defaulted 3rd parameter via `create or replace`,
-- which created a second Postgres function overload instead of replacing
-- the original, silently breaking all 13 existing 2-arg call sites in
-- production - see 000055_finance_resolve_actor_overload_fix.sql). Every
-- call site in this migration passes all three arguments explicitly; there
-- is no 2-arg overload to ever collide with.
--
-- has_question_bank_scope reuses the exact existing memberships.scope jsonb
-- shape ({"academicLevelIds": [...], "departmentIds": [...]}) that
-- has_student_scope (000018_student_records_foundation.sql) already
-- established, rather than inventing a new scope dimension.

-- ---------------------------------------------------------------------------
-- Flip the examinations module from placeholder to real
-- ---------------------------------------------------------------------------

update public.modules
set is_future_domain = false,
    updated_at = now()
where slug = 'examinations';

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('examinations.question_bank.read', 'examinations', 'question_bank', 'read', 'Read tenant question banks and questions within assigned scope.', 'sensitive'),
    ('examinations.question_bank.manage', 'examinations', 'question_bank', 'manage', 'Create, update, archive, and delete tenant question banks and questions within assigned scope.', 'sensitive')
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

-- Deliberately excludes ict_administrator - question bank content (including
-- answer keys) has no legitimate ICT-support use case, unlike student
-- records. Add it later only if a real support scenario emerges.
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'examinations.question_bank.read', true),
    ('school_administrator', 'examinations.question_bank.manage', true),
    ('hod', 'examinations.question_bank.read', true),
    ('hod', 'examinations.question_bank.manage', true),
    ('teacher', 'examinations.question_bank.read', true),
    ('teacher', 'examinations.question_bank.manage', true)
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
-- Authorization helper (mirrors resolve_finance_actor / resolve_admission_period_actor)
-- ---------------------------------------------------------------------------

create or replace function public.resolve_examination_actor(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_permission_code text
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
    raise exception 'EXAMINATION_PROFILE_REQUIRED';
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
    raise exception 'EXAMINATION_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'EXAMINATION_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'EXAMINATION_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'examinations') then
    raise exception 'EXAMINATION_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, p_permission_code) then
    raise exception 'EXAMINATION_FORBIDDEN';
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
  where mo.slug = 'examinations'
    and mo.is_active = true;

  if v_module_id is null then
    raise exception 'EXAMINATION_AUDIT_MODULE_NOT_FOUND';
  end if;

  return query select v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_module_id;
end;
$$;

revoke all on function public.resolve_examination_actor(uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Scope helper (mirrors has_student_scope exactly, substituting the
-- unrestricted-check permission to examinations.question_bank.manage)
-- ---------------------------------------------------------------------------

create or replace function public.has_question_bank_scope(
  target_tenant_id uuid,
  target_academic_level_id uuid,
  target_department_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.memberships m
    join public.user_profiles up on up.id = m.user_profile_id
    join public.role_templates rt on rt.id = m.role_template_id
    where m.tenant_id = target_tenant_id
      and up.auth_user_id = auth.uid()
      and up.status = 'active'
      and up.deleted_at is null
      and m.status = 'active'
      and m.deleted_at is null
      and (
        m.scope = '"*"'::jsonb
        or m.scope -> 'academicLevelIds' = 'true'::jsonb
        or m.scope -> 'departmentIds' = 'true'::jsonb
        or m.scope ->> 'academicLevelIds' = '*'
        or m.scope ->> 'departmentIds' = '*'
        or (
          m.scope -> 'academicLevelIds' is null
          and m.scope -> 'departmentIds' is null
          and exists (
            select 1
            from public.role_template_permissions rtp
            join public.permissions p on p.id = rtp.permission_id
            where rtp.role_template_id = rt.id
              and p.code = 'examinations.question_bank.manage'
              and rtp.granted = true
          )
        )
        or (
          target_academic_level_id is not null
          and m.scope -> 'academicLevelIds' ? target_academic_level_id::text
        )
        or (
          target_department_id is not null
          and m.scope -> 'departmentIds' ? target_department_id::text
        )
        or (
          target_academic_level_id is null
          and target_department_id is null
          and exists (
            select 1
            from public.role_template_permissions rtp
            join public.permissions p on p.id = rtp.permission_id
            where rtp.role_template_id = rt.id
              and p.code = 'examinations.question_bank.manage'
              and rtp.granted = true
          )
        )
      )
  )
$$;

comment on function public.has_question_bank_scope(uuid, uuid, uuid)
is 'Stable RLS helper: true if the authenticated actor''s membership scope for target_tenant_id is unrestricted (no academicLevelIds/departmentIds populated, requires examinations.question_bank.manage) or explicitly includes the target question bank''s academic_level_id or department_id. A bank with no academic placement (both target ids null) is visible/manageable to any actor holding examinations.question_bank.manage regardless of scope restriction. Mirrors has_student_scope exactly.';

-- ---------------------------------------------------------------------------
-- question_banks
--
-- subject_id is required (a bank must belong to exactly one subject);
-- academic_level_id/department_id are optional scope-restriction dimensions,
-- reusing the exact same memberships.scope shape has_student_scope already
-- established - not a new subjectIds scope dimension.
-- ---------------------------------------------------------------------------

create table public.question_banks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  description text check (description is null or char_length(description) <= 2000),
  subject_id uuid not null references public.subjects(id) on delete restrict,
  academic_level_id uuid references public.academic_levels(id) on delete set null,
  department_id uuid references public.departments(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint question_banks_tenant_name_key unique (tenant_id, name)
);

create index idx_question_banks_tenant_status on public.question_banks (tenant_id, status);
create index idx_question_banks_tenant_subject on public.question_banks (tenant_id, subject_id);

create trigger question_banks_set_updated_at
before update on public.question_banks
for each row execute function public.set_updated_at();

alter table public.question_banks enable row level security;
create policy question_banks_select_permitted
on public.question_banks for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'examinations')
  and public.has_tenant_permission(tenant_id, 'examinations.question_bank.read')
  and public.has_question_bank_scope(tenant_id, academic_level_id, department_id)
);
revoke all on public.question_banks from public, anon, authenticated;
grant select on public.question_banks to authenticated;

-- ---------------------------------------------------------------------------
-- questions
--
-- Wholly owned by their question bank (on delete cascade) - a different
-- ownership direction than question_banks' own on delete restrict toward
-- subjects. Answer keys (correct_answer) live in this same row, gated by
-- the same examinations.question_bank.read/.manage permissions as
-- everything else - there is no student-facing read path for this table.
-- ---------------------------------------------------------------------------

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  question_bank_id uuid not null references public.question_banks(id) on delete cascade,
  type text not null check (type in ('multiple_choice', 'true_false', 'short_answer')),
  prompt text not null check (char_length(trim(prompt)) between 1 and 4000),
  media_path text,
  options jsonb,
  correct_answer jsonb,
  points numeric not null default 1 check (points > 0),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_questions_tenant_bank on public.questions (tenant_id, question_bank_id);
create index idx_questions_tenant_status on public.questions (tenant_id, status);

create trigger questions_set_updated_at
before update on public.questions
for each row execute function public.set_updated_at();

alter table public.questions enable row level security;
create policy questions_select_permitted
on public.questions for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'examinations')
  and public.has_tenant_permission(tenant_id, 'examinations.question_bank.read')
  and exists (
    select 1
    from public.question_banks qb
    where qb.id = questions.question_bank_id
      and qb.tenant_id = questions.tenant_id
      and public.has_question_bank_scope(qb.tenant_id, qb.academic_level_id, qb.department_id)
  )
);
revoke all on public.questions from public, anon, authenticated;
grant select on public.questions to authenticated;

-- ---------------------------------------------------------------------------
-- question_banks RPCs
-- ---------------------------------------------------------------------------

create or replace function public.create_question_bank(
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
  v_name text := nullif(trim(p_payload->>'name'), '');
  v_description text := nullif(trim(p_payload->>'description'), '');
  v_subject_id uuid := (p_payload->>'subject_id')::uuid;
  v_academic_level_id uuid := nullif(p_payload->>'academic_level_id', '')::uuid;
  v_department_id uuid := nullif(p_payload->>'department_id', '')::uuid;
  v_id uuid;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.question_bank.manage');

  if v_name is null then
    raise exception 'EXAMINATION_QUESTION_BANK_NAME_REQUIRED';
  end if;

  if v_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = v_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_QUESTION_BANK_INVALID_SUBJECT';
  end if;

  if v_academic_level_id is not null and not exists (
    select 1 from public.academic_levels al where al.id = v_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_QUESTION_BANK_INVALID_ACADEMIC_LEVEL';
  end if;

  if v_department_id is not null and not exists (
    select 1 from public.departments d where d.id = v_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_QUESTION_BANK_INVALID_DEPARTMENT';
  end if;

  if not public.has_question_bank_scope(p_tenant_id, v_academic_level_id, v_department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  insert into public.question_banks (tenant_id, name, description, subject_id, academic_level_id, department_id)
  values (p_tenant_id, v_name, v_description, v_subject_id, v_academic_level_id, v_department_id)
  returning question_banks.id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.question_bank.created', 'question_bank', v_id, 'success', 'server_action',
    jsonb_build_object('name', v_name, 'description', v_description, 'subject_id', v_subject_id, 'academic_level_id', v_academic_level_id, 'department_id', v_department_id),
    jsonb_build_object('description', 'Question bank was created through the examinations RPC.')
  );

  return query select v_id;
exception
  when unique_violation then
    raise exception 'EXAMINATION_QUESTION_BANK_DUPLICATE_NAME';
end;
$$;

create or replace function public.update_question_bank(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz,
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
  v_existing public.question_banks%rowtype;
  v_name text := nullif(trim(p_payload->>'name'), '');
  v_description text := nullif(trim(p_payload->>'description'), '');
  v_subject_id uuid := (p_payload->>'subject_id')::uuid;
  v_academic_level_id uuid := nullif(p_payload->>'academic_level_id', '')::uuid;
  v_department_id uuid := nullif(p_payload->>'department_id', '')::uuid;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.question_bank.manage');

  select * into v_existing
  from public.question_banks qb
  where qb.id = p_id and qb.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_QUESTION_BANK_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_QUESTION_BANK_STALE';
  end if;

  -- A teacher must not be able to move a bank into or out of scope they
  -- don't hold - check both the existing row's scope and the target scope.
  if not public.has_question_bank_scope(p_tenant_id, v_existing.academic_level_id, v_existing.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if v_name is null then
    raise exception 'EXAMINATION_QUESTION_BANK_NAME_REQUIRED';
  end if;

  if v_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = v_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_QUESTION_BANK_INVALID_SUBJECT';
  end if;

  if v_academic_level_id is not null and not exists (
    select 1 from public.academic_levels al where al.id = v_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_QUESTION_BANK_INVALID_ACADEMIC_LEVEL';
  end if;

  if v_department_id is not null and not exists (
    select 1 from public.departments d where d.id = v_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_QUESTION_BANK_INVALID_DEPARTMENT';
  end if;

  if not public.has_question_bank_scope(p_tenant_id, v_academic_level_id, v_department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  update public.question_banks
  set name = v_name,
      description = v_description,
      subject_id = v_subject_id,
      academic_level_id = v_academic_level_id,
      department_id = v_department_id
  where question_banks.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.question_bank.updated', 'question_bank', p_id, 'success', 'server_action',
    jsonb_build_object('name', v_existing.name, 'description', v_existing.description, 'subject_id', v_existing.subject_id, 'academic_level_id', v_existing.academic_level_id, 'department_id', v_existing.department_id),
    jsonb_build_object('name', v_name, 'description', v_description, 'subject_id', v_subject_id, 'academic_level_id', v_academic_level_id, 'department_id', v_department_id),
    jsonb_build_object('description', 'Question bank was updated through the examinations RPC.')
  );

  return query select p_id;
exception
  when unique_violation then
    raise exception 'EXAMINATION_QUESTION_BANK_DUPLICATE_NAME';
end;
$$;

create or replace function public.archive_question_bank(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.question_banks%rowtype;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.question_bank.manage');

  select * into v_existing
  from public.question_banks qb
  where qb.id = p_id and qb.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_QUESTION_BANK_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_QUESTION_BANK_STALE';
  end if;
  if v_existing.status = 'archived' then
    raise exception 'EXAMINATION_QUESTION_BANK_ALREADY_ARCHIVED';
  end if;
  if not public.has_question_bank_scope(p_tenant_id, v_existing.academic_level_id, v_existing.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  update public.question_banks
  set status = 'archived'
  where question_banks.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.question_bank.archived', 'question_bank', p_id, 'success', 'server_action',
    jsonb_build_object('status', v_existing.status),
    jsonb_build_object('status', 'archived'),
    jsonb_build_object('description', 'Question bank was archived through the examinations RPC.')
  );

  return query select p_id;
end;
$$;

create or replace function public.delete_question_bank(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.question_banks%rowtype;
  v_assessment_question_count integer;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.question_bank.manage');

  select * into v_existing
  from public.question_banks qb
  where qb.id = p_id and qb.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_QUESTION_BANK_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_QUESTION_BANK_STALE';
  end if;
  if not public.has_question_bank_scope(p_tenant_id, v_existing.academic_level_id, v_existing.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  -- S11-2 (Story 7.2) follow-up: question_banks -> questions is on delete
  -- cascade, so deleting a bank whose questions are still referenced by an
  -- assessment_questions row (on delete restrict toward questions) would
  -- otherwise fail deep inside the cascade with a raw, unmapped
  -- foreign_key_violation. Pre-check and raise a clean error instead,
  -- mirroring delete_fee_category's fee_structure_count guard.
  select count(*) into v_assessment_question_count
  from public.assessment_questions aq
  join public.questions q on q.id = aq.question_id
  where aq.tenant_id = p_tenant_id and q.question_bank_id = p_id;

  if v_assessment_question_count > 0 then
    raise exception 'EXAMINATION_QUESTION_BANK_HAS_ASSESSMENTS';
  end if;

  delete from public.question_banks where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.question_bank.deleted', 'question_bank', p_id, 'success', 'server_action',
    to_jsonb(v_existing),
    jsonb_build_object('description', 'Question bank was deleted through the examinations RPC.')
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- questions RPCs
--
-- options/correct_answer shape is validated conditionally on type here in
-- plpgsql rather than as a DB check constraint - cross-column conditional
-- validation reads clearer procedurally than a jsonb-shape check
-- constraint would.
-- ---------------------------------------------------------------------------

create or replace function public.create_question(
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
  v_bank public.question_banks%rowtype;
  v_question_bank_id uuid := (p_payload->>'question_bank_id')::uuid;
  v_type text := p_payload->>'type';
  v_prompt text := nullif(trim(p_payload->>'prompt'), '');
  v_media_path text := nullif(trim(p_payload->>'media_path'), '');
  v_options jsonb := p_payload->'options';
  v_correct_answer jsonb := p_payload->'correct_answer';
  v_points numeric := coalesce((p_payload->>'points')::numeric, 1);
  v_id uuid;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.question_bank.manage');

  select * into v_bank
  from public.question_banks qb
  where qb.id = v_question_bank_id and qb.tenant_id = p_tenant_id
  for update;

  if v_bank.id is null then
    raise exception 'EXAMINATION_QUESTION_BANK_NOT_FOUND';
  end if;
  if not public.has_question_bank_scope(p_tenant_id, v_bank.academic_level_id, v_bank.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if v_type is null or v_type not in ('multiple_choice', 'true_false', 'short_answer') then
    raise exception 'EXAMINATION_QUESTION_INVALID_TYPE';
  end if;
  if v_prompt is null then
    raise exception 'EXAMINATION_QUESTION_PROMPT_REQUIRED';
  end if;
  -- media_path must reference an object under this exact tenant/bank's own
  -- storage prefix - never a bare public URL or another tenant/bank's
  -- object (Resolved Decision 9).
  if v_media_path is not null
    and v_media_path not like ('tenants/' || p_tenant_id || '/examinations/question-banks/' || v_question_bank_id || '/%')
  then
    raise exception 'EXAMINATION_QUESTION_INVALID_MEDIA_PATH';
  end if;

  if v_type = 'multiple_choice' then
    if v_options is null or jsonb_typeof(v_options) <> 'array' or jsonb_array_length(v_options) < 2 then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTIONS';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_options) o
      where nullif(trim(o->>'text'), '') is null
    ) then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTIONS';
    end if;
    if (select count(distinct o->>'id') from jsonb_array_elements(v_options) o)
      <> jsonb_array_length(v_options)
    then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTIONS';
    end if;
    -- Each option may optionally carry its own image (Story 7.1 code-review
    -- follow-up), reusing the exact same tenant/bank storage-prefix guard as
    -- the question stem's own media_path (Resolved Decision 9) - an option
    -- image must live under this question's own bank, never a bare URL or
    -- another tenant/bank's object.
    if exists (
      select 1 from jsonb_array_elements(v_options) o
      where nullif(trim(o->>'mediaPath'), '') is not null
        and o->>'mediaPath' not like ('tenants/' || p_tenant_id || '/examinations/question-banks/' || v_question_bank_id || '/%')
    ) then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTION_MEDIA_PATH';
    end if;
    if v_correct_answer is null or jsonb_typeof(v_correct_answer) <> 'string'
      or not exists (
        select 1 from jsonb_array_elements(v_options) o where o->>'id' = v_correct_answer#>>'{}'
      )
    then
      raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
    end if;
  elsif v_type = 'true_false' then
    if v_options is not null then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTIONS';
    end if;
    if v_correct_answer is null or jsonb_typeof(v_correct_answer) <> 'boolean' then
      raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
    end if;
  else
    -- short_answer: always manually graded, no options/correct_answer.
    if v_options is not null or v_correct_answer is not null then
      raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
    end if;
  end if;

  insert into public.questions (tenant_id, question_bank_id, type, prompt, media_path, options, correct_answer, points)
  values (p_tenant_id, v_question_bank_id, v_type, v_prompt, v_media_path, v_options, v_correct_answer, v_points)
  returning questions.id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.question.created', 'question', v_id, 'success', 'server_action',
    jsonb_build_object(
      'question_bank_id', v_question_bank_id, 'type', v_type, 'prompt', v_prompt,
      'media_path', v_media_path, 'options', v_options, 'points', v_points
    ),
    jsonb_build_object('description', 'Question was created through the examinations RPC. Answer key omitted from audit payload.')
  );

  return query select v_id;
end;
$$;

create or replace function public.update_question(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz,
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
  v_existing public.questions%rowtype;
  v_bank public.question_banks%rowtype;
  v_type text := p_payload->>'type';
  v_prompt text := nullif(trim(p_payload->>'prompt'), '');
  v_media_path text := nullif(trim(p_payload->>'media_path'), '');
  v_options jsonb := p_payload->'options';
  v_correct_answer jsonb := p_payload->'correct_answer';
  v_points numeric := coalesce((p_payload->>'points')::numeric, 1);
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.question_bank.manage');

  select * into v_existing
  from public.questions q
  where q.id = p_id and q.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_QUESTION_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_QUESTION_STALE';
  end if;

  select * into v_bank
  from public.question_banks qb
  where qb.id = v_existing.question_bank_id and qb.tenant_id = p_tenant_id;

  if not public.has_question_bank_scope(p_tenant_id, v_bank.academic_level_id, v_bank.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if v_type is null or v_type not in ('multiple_choice', 'true_false', 'short_answer') then
    raise exception 'EXAMINATION_QUESTION_INVALID_TYPE';
  end if;
  if v_prompt is null then
    raise exception 'EXAMINATION_QUESTION_PROMPT_REQUIRED';
  end if;
  if v_media_path is not null
    and v_media_path not like ('tenants/' || p_tenant_id || '/examinations/question-banks/' || v_existing.question_bank_id || '/%')
  then
    raise exception 'EXAMINATION_QUESTION_INVALID_MEDIA_PATH';
  end if;

  if v_type = 'multiple_choice' then
    if v_options is null or jsonb_typeof(v_options) <> 'array' or jsonb_array_length(v_options) < 2 then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTIONS';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_options) o
      where nullif(trim(o->>'text'), '') is null
    ) then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTIONS';
    end if;
    if (select count(distinct o->>'id') from jsonb_array_elements(v_options) o)
      <> jsonb_array_length(v_options)
    then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTIONS';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_options) o
      where nullif(trim(o->>'mediaPath'), '') is not null
        and o->>'mediaPath' not like ('tenants/' || p_tenant_id || '/examinations/question-banks/' || v_existing.question_bank_id || '/%')
    ) then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTION_MEDIA_PATH';
    end if;
    if v_correct_answer is null or jsonb_typeof(v_correct_answer) <> 'string'
      or not exists (
        select 1 from jsonb_array_elements(v_options) o where o->>'id' = v_correct_answer#>>'{}'
      )
    then
      raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
    end if;
  elsif v_type = 'true_false' then
    if v_options is not null then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTIONS';
    end if;
    if v_correct_answer is null or jsonb_typeof(v_correct_answer) <> 'boolean' then
      raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
    end if;
  else
    if v_options is not null or v_correct_answer is not null then
      raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
    end if;
  end if;

  update public.questions
  set type = v_type,
      prompt = v_prompt,
      media_path = v_media_path,
      options = v_options,
      correct_answer = v_correct_answer,
      points = v_points
  where questions.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.question.updated', 'question', p_id, 'success', 'server_action',
    jsonb_build_object(
      'type', v_existing.type, 'prompt', v_existing.prompt,
      'media_path', v_existing.media_path, 'options', v_existing.options, 'points', v_existing.points
    ),
    jsonb_build_object(
      'type', v_type, 'prompt', v_prompt,
      'media_path', v_media_path, 'options', v_options, 'points', v_points
    ),
    jsonb_build_object('description', 'Question was updated through the examinations RPC. Answer key omitted from audit payload.')
  );

  return query select p_id;
end;
$$;

create or replace function public.archive_question(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.questions%rowtype;
  v_bank public.question_banks%rowtype;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.question_bank.manage');

  select * into v_existing
  from public.questions q
  where q.id = p_id and q.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_QUESTION_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_QUESTION_STALE';
  end if;
  if v_existing.status = 'archived' then
    raise exception 'EXAMINATION_QUESTION_ALREADY_ARCHIVED';
  end if;

  select * into v_bank
  from public.question_banks qb
  where qb.id = v_existing.question_bank_id and qb.tenant_id = p_tenant_id;

  if not public.has_question_bank_scope(p_tenant_id, v_bank.academic_level_id, v_bank.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  update public.questions
  set status = 'archived'
  where questions.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.question.archived', 'question', p_id, 'success', 'server_action',
    jsonb_build_object('status', v_existing.status),
    jsonb_build_object('status', 'archived'),
    jsonb_build_object('description', 'Question was archived through the examinations RPC.')
  );

  return query select p_id;
end;
$$;

create or replace function public.delete_question(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.questions%rowtype;
  v_bank public.question_banks%rowtype;
  v_assessment_question_count integer;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.question_bank.manage');

  select * into v_existing
  from public.questions q
  where q.id = p_id and q.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_QUESTION_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_QUESTION_STALE';
  end if;

  select * into v_bank
  from public.question_banks qb
  where qb.id = v_existing.question_bank_id and qb.tenant_id = p_tenant_id;

  if not public.has_question_bank_scope(p_tenant_id, v_bank.academic_level_id, v_bank.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  -- S11-2 (Story 7.2) follow-up: a question referenced by any
  -- assessment_questions row must not be hard-deletable out from under an
  -- assessment - raise a clean error instead of letting the
  -- assessment_questions.question_id on delete restrict FK surface a raw
  -- foreign_key_violation.
  select count(*) into v_assessment_question_count
  from public.assessment_questions aq
  where aq.tenant_id = p_tenant_id and aq.question_id = p_id;

  if v_assessment_question_count > 0 then
    raise exception 'EXAMINATION_QUESTION_HAS_ASSESSMENTS';
  end if;

  delete from public.questions where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.question.deleted', 'question', p_id, 'success', 'server_action',
    jsonb_build_object('type', v_existing.type),
    jsonb_build_object('description', 'Question was deleted through the examinations RPC. Answer key omitted from audit payload.')
  );

  return query select p_id;
end;
$$;

revoke all on function public.create_question_bank(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.create_question_bank(uuid, text, jsonb) to authenticated;
revoke all on function public.update_question_bank(uuid, text, uuid, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.update_question_bank(uuid, text, uuid, timestamptz, jsonb) to authenticated;
revoke all on function public.archive_question_bank(uuid, text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.archive_question_bank(uuid, text, uuid, timestamptz) to authenticated;
revoke all on function public.delete_question_bank(uuid, text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.delete_question_bank(uuid, text, uuid, timestamptz) to authenticated;

revoke all on function public.create_question(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.create_question(uuid, text, jsonb) to authenticated;
revoke all on function public.update_question(uuid, text, uuid, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.update_question(uuid, text, uuid, timestamptz, jsonb) to authenticated;
revoke all on function public.archive_question(uuid, text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.archive_question(uuid, text, uuid, timestamptz) to authenticated;
revoke all on function public.delete_question(uuid, text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.delete_question(uuid, text, uuid, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- Storage bucket for question/option media
--
-- Mirrors school-branding's bucket-plus-RLS-policy pattern exactly. Path:
-- tenants/{tenant_id}/examinations/question-banks/{question_bank_id}/{file_id}.{ext}
-- storage.foldername(name) strips only the filename, leaving 5 segments
-- for this path: [1]=tenants, [2]=tenant_id, [3]=examinations,
-- [4]=question-banks (literal), [5]=question_bank_id. Miscounted as [4] in
-- an earlier draft of this migration - verified against school-branding's
-- shallower path (000011_tenant_branding_configuration.sql), which
-- correctly uses [2] for its own tenant_id at one segment shallower.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'examination-media',
  'examination-media',
  false,
  5242880,
  '{image/png,image/jpeg}'
)
on conflict (id) do nothing;

-- Storage RLS: SELECT - any active tenant member reads their own tenant's
-- objects (matches school-branding's broad-read precedent).
create policy examination_media_select_tenant_member
on storage.objects for select
to authenticated
using (
  bucket_id = 'examination-media'
  and auth.uid() is not null
  and exists (
    select 1
    from public.memberships m
    join public.user_profiles up on up.id = m.user_profile_id
    where m.tenant_id = (storage.foldername(name))[2]::uuid
      and up.auth_user_id = auth.uid()
      and up.status = 'active'
      and up.deleted_at is null
      and m.status = 'active'
      and m.deleted_at is null
  )
);

-- Storage RLS: INSERT - actor must hold examinations.question_bank.manage
-- AND have scope over the target question bank (path segment [5]) - a flat
-- permission check alone would let a Teacher upload into a colleague's
-- out-of-scope bank.
create policy examination_media_insert_permitted
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'examination-media'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'examinations.question_bank.manage'
  )
  and exists (
    select 1
    from public.question_banks qb
    where qb.id = (storage.foldername(name))[5]::uuid
      and qb.tenant_id = (storage.foldername(name))[2]::uuid
      and public.has_question_bank_scope(qb.tenant_id, qb.academic_level_id, qb.department_id)
  )
);

-- Storage RLS: UPDATE - same guard as INSERT.
create policy examination_media_update_permitted
on storage.objects for update
to authenticated
using (
  bucket_id = 'examination-media'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'examinations.question_bank.manage'
  )
  and exists (
    select 1
    from public.question_banks qb
    where qb.id = (storage.foldername(name))[5]::uuid
      and qb.tenant_id = (storage.foldername(name))[2]::uuid
      and public.has_question_bank_scope(qb.tenant_id, qb.academic_level_id, qb.department_id)
  )
)
with check (
  bucket_id = 'examination-media'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'examinations.question_bank.manage'
  )
  and exists (
    select 1
    from public.question_banks qb
    where qb.id = (storage.foldername(name))[5]::uuid
      and qb.tenant_id = (storage.foldername(name))[2]::uuid
      and public.has_question_bank_scope(qb.tenant_id, qb.academic_level_id, qb.department_id)
  )
);

-- Storage RLS: DELETE - same guard as INSERT/UPDATE.
create policy examination_media_delete_permitted
on storage.objects for delete
to authenticated
using (
  bucket_id = 'examination-media'
  and public.has_tenant_permission(
    (storage.foldername(name))[2]::uuid,
    'examinations.question_bank.manage'
  )
  and exists (
    select 1
    from public.question_banks qb
    where qb.id = (storage.foldername(name))[5]::uuid
      and qb.tenant_id = (storage.foldername(name))[2]::uuid
      and public.has_question_bank_scope(qb.tenant_id, qb.academic_level_id, qb.department_id)
  )
);
