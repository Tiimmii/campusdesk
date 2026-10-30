-- ---------------------------------------------------------------------------
-- User request: mirror the creator-scoped assessment editing pattern
-- (000079) onto Question Banks and Questions. A Teacher can view every
-- question bank/question within their scope (unchanged - visibility stays
-- collaborative/scope-based, examinations.question_bank.read is untouched
-- by this migration), but can only edit/archive/delete the ones they
-- personally created. Explicit override group, confirmed directly with the
-- user: "HODs, ICT guys, and School Admin" - which is exactly the union of
-- examinations.assessment.approve (hod, school_administrator) and
-- examinations.assessment_session.support (ict_administrator,
-- school_administrator). This is a DELIBERATELY WIDER override group than
-- assessments' own creator-scoping (000079 used .approve alone - HOD/
-- School Admin only, no ICT) - assessments are not touched by this
-- migration, since the user scoped this ask to question banks/questions
-- specifically.
--
-- Uses created_by_profile_id (000088) - added one migration ago, so every
-- question_bank/question row that exists as of this migration has a null
-- creator. Same "unclaimed" treatment as 000079: null creator permits any
-- in-scope manager, so nothing existing becomes newly locked - the
-- restriction only takes effect for banks/questions created from now on.
-- ---------------------------------------------------------------------------

create function public.has_question_bank_edit_authority(
  target_tenant_id uuid,
  actor_profile_id uuid,
  target_created_by_profile_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    target_created_by_profile_id is null
    or target_created_by_profile_id = actor_profile_id
    or public.has_tenant_permission(target_tenant_id, 'examinations.assessment.approve')
    or public.has_tenant_permission(target_tenant_id, 'examinations.assessment_session.support');
$$;

comment on function public.has_question_bank_edit_authority(uuid, uuid, uuid)
is 'True if actor_profile_id may edit/archive/delete a question bank or question: they created it (or it predates creator tracking, treated as unclaimed), or they hold examinations.assessment.approve (hod/school_administrator) or examinations.assessment_session.support (ict_administrator/school_administrator) - the union the user confirmed as the override group for this domain, wider than has_assessment_edit_authority''s HOD/School-Admin-only group by design.';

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

  if not public.has_question_bank_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id) then
    raise exception 'EXAMINATION_QUESTION_BANK_NOT_CREATOR';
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
#variable_conflict use_column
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
  if not public.has_question_bank_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id) then
    raise exception 'EXAMINATION_QUESTION_BANK_NOT_CREATOR';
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
#variable_conflict use_column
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
  if not public.has_question_bank_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id) then
    raise exception 'EXAMINATION_QUESTION_BANK_NOT_CREATOR';
  end if;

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
  v_difficulty text := coalesce(nullif(trim(p_payload->>'difficulty'), ''), 'medium');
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
  if not public.has_question_bank_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id) then
    raise exception 'EXAMINATION_QUESTION_NOT_CREATOR';
  end if;

  if v_type is null or v_type not in ('single_choice', 'multiple_choice', 'true_false', 'short_answer') then
    raise exception 'EXAMINATION_QUESTION_INVALID_TYPE';
  end if;
  if v_prompt is null then
    raise exception 'EXAMINATION_QUESTION_PROMPT_REQUIRED';
  end if;
  if v_difficulty not in ('easy', 'medium', 'hard') then
    raise exception 'EXAMINATION_QUESTION_INVALID_DIFFICULTY';
  end if;
  if v_media_path is not null
    and v_media_path not like ('tenants/' || p_tenant_id || '/examinations/question-banks/' || v_existing.question_bank_id || '/question/%')
  then
    raise exception 'EXAMINATION_QUESTION_INVALID_MEDIA_PATH';
  end if;

  if v_type = 'single_choice' or v_type = 'multiple_choice' then
    if v_options is null or jsonb_typeof(v_options) <> 'array' or jsonb_array_length(v_options) < 2 then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTIONS';
    end if;
    if jsonb_array_length(v_options) > 6 then
      raise exception 'EXAMINATION_QUESTION_TOO_MANY_OPTIONS';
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
        and o->>'mediaPath' not like ('tenants/' || p_tenant_id || '/examinations/question-banks/' || v_existing.question_bank_id || '/option/%')
    ) then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTION_MEDIA_PATH';
    end if;

    if v_type = 'single_choice' then
      if v_correct_answer is null or jsonb_typeof(v_correct_answer) <> 'string'
        or not exists (
          select 1 from jsonb_array_elements(v_options) o where o->>'id' = v_correct_answer#>>'{}'
        )
      then
        raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
      end if;
    else
      if v_correct_answer is null or jsonb_typeof(v_correct_answer) <> 'array'
        or jsonb_array_length(v_correct_answer) < 2
      then
        raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
      end if;
      if exists (
        select 1 from jsonb_array_elements_text(v_correct_answer) ca
        where not exists (select 1 from jsonb_array_elements(v_options) o where o->>'id' = ca)
      ) then
        raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
      end if;
      if (select count(distinct value) from jsonb_array_elements_text(v_correct_answer) value)
        <> jsonb_array_length(v_correct_answer)
      then
        raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
      end if;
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
      points = v_points,
      difficulty = v_difficulty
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
      'media_path', v_existing.media_path, 'options', v_existing.options, 'points', v_existing.points,
      'difficulty', v_existing.difficulty
    ),
    jsonb_build_object(
      'type', v_type, 'prompt', v_prompt,
      'media_path', v_media_path, 'options', v_options, 'points', v_points,
      'difficulty', v_difficulty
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
#variable_conflict use_column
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
  if not public.has_question_bank_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id) then
    raise exception 'EXAMINATION_QUESTION_NOT_CREATOR';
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
#variable_conflict use_column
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
  if not public.has_question_bank_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id) then
    raise exception 'EXAMINATION_QUESTION_NOT_CREATOR';
  end if;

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
