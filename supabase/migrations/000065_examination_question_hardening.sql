-- Examination question-bank hardening: difficulty rating, an options cap,
-- storage paths split by question vs. option, and required per-assessment
-- points.
--
-- 000059/000060 are already pushed to remote, so every RPC touched here is
-- a `create or replace` with its EXACT existing signature - a true
-- replace, never a new overload.
--
-- Points model: questions.points keeps its existing `not null default 1
-- check (points > 0)` column definition unchanged - the client simply
-- stops sending a user-chosen value for it (always defaults to 1
-- internally now). assessment_questions.points_override instead becomes
-- the single required source of truth for what a question is actually
-- worth on a given assessment. The coalesce(aq.points_override, q.points)
-- read pattern used independently in 000060/000062/000063/000064 is left
-- entirely untouched - none of those RPCs are modified here.

alter table public.questions
  add column difficulty text not null default 'medium'
  check (difficulty in ('easy', 'medium', 'hard'));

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
  v_difficulty text := coalesce(nullif(trim(p_payload->>'difficulty'), ''), 'medium');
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
  if v_difficulty not in ('easy', 'medium', 'hard') then
    raise exception 'EXAMINATION_QUESTION_INVALID_DIFFICULTY';
  end if;
  -- media_path must reference an object under this exact tenant/bank's own
  -- storage prefix, specifically the question-stem subfolder - never a
  -- bare public URL, another tenant/bank's object, or an option's own
  -- subfolder.
  if v_media_path is not null
    and v_media_path not like ('tenants/' || p_tenant_id || '/examinations/question-banks/' || v_question_bank_id || '/question/%')
  then
    raise exception 'EXAMINATION_QUESTION_INVALID_MEDIA_PATH';
  end if;

  if v_type = 'multiple_choice' then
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
    -- Each option may optionally carry its own image, under its own
    -- option subfolder - distinct from the question stem's own
    -- media_path prefix above.
    if exists (
      select 1 from jsonb_array_elements(v_options) o
      where nullif(trim(o->>'mediaPath'), '') is not null
        and o->>'mediaPath' not like ('tenants/' || p_tenant_id || '/examinations/question-banks/' || v_question_bank_id || '/option/%')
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

  insert into public.questions (tenant_id, question_bank_id, type, prompt, media_path, options, correct_answer, points, difficulty)
  values (p_tenant_id, v_question_bank_id, v_type, v_prompt, v_media_path, v_options, v_correct_answer, v_points, v_difficulty)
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
      'media_path', v_media_path, 'options', v_options, 'points', v_points, 'difficulty', v_difficulty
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

  if v_type is null or v_type not in ('multiple_choice', 'true_false', 'short_answer') then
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

  if v_type = 'multiple_choice' then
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

-- ---------------------------------------------------------------------------
-- Require an explicit points_override on every assessment_question going
-- forward. The assessment_questions.points_override COLUMN keeps its
-- existing CHECK (points_override is null or points_override > 0) - it
-- intentionally stays nullable at the schema level (a future migration
-- should not "fix" this into `not null`, since older rows written before
-- this hardening pass may still hold a null override). The requirement is
-- enforced here, at the RPC boundary, not the column.
-- ---------------------------------------------------------------------------

create or replace function public.add_assessment_question(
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
  v_assessment public.assessments%rowtype;
  v_bank public.question_banks%rowtype;
  v_assessment_id uuid := (p_payload->>'assessment_id')::uuid;
  v_question_id uuid := (p_payload->>'question_id')::uuid;
  v_sequence integer := (p_payload->>'sequence')::integer;
  v_points_override numeric := nullif(p_payload->>'points_override', '')::numeric;
  v_question public.questions%rowtype;
  v_id uuid;
  v_constraint text;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  select * into v_assessment
  from public.assessments a
  where a.id = v_assessment_id and a.tenant_id = p_tenant_id
  for update;

  if v_assessment.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;
  if v_assessment.status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_EDITABLE';
  end if;

  select * into v_question
  from public.questions q
  where q.id = v_question_id and q.tenant_id = p_tenant_id;

  if v_question.id is null then
    raise exception 'EXAMINATION_QUESTION_NOT_FOUND';
  end if;
  if v_question.status <> 'active' then
    raise exception 'EXAMINATION_QUESTION_NOT_ACTIVE';
  end if;

  select * into v_bank
  from public.question_banks qb
  where qb.id = v_question.question_bank_id and qb.tenant_id = p_tenant_id;

  if v_bank.id is null then
    raise exception 'EXAMINATION_QUESTION_BANK_NOT_FOUND';
  end if;
  if v_bank.status <> 'active' then
    raise exception 'EXAMINATION_QUESTION_BANK_NOT_ACTIVE';
  end if;
  if not public.has_question_bank_scope(p_tenant_id, v_bank.academic_level_id, v_bank.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if v_assessment.academic_level_id is not null
    and v_bank.academic_level_id is not null
    and v_bank.academic_level_id <> v_assessment.academic_level_id
  then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_SCOPE_MISMATCH';
  end if;
  if v_assessment.department_id is not null
    and v_bank.department_id is not null
    and v_bank.department_id <> v_assessment.department_id
  then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_SCOPE_MISMATCH';
  end if;

  if v_sequence is null or v_sequence <= 0 or v_sequence > 1000 then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_SEQUENCE_REQUIRED';
  end if;

  if v_points_override is null then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_POINTS_REQUIRED';
  elsif v_points_override <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_INVALID_POINTS';
  end if;

  insert into public.assessment_questions (tenant_id, assessment_id, question_id, sequence, points_override)
  values (p_tenant_id, v_assessment_id, v_question_id, v_sequence, v_points_override)
  returning assessment_questions.id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment_question.created', 'assessment_question', v_id, 'success', 'server_action',
    jsonb_build_object(
      'assessment_id', v_assessment_id, 'question_id', v_question_id,
      'sequence', v_sequence, 'points_override', v_points_override
    ),
    jsonb_build_object('description', 'Question was attached to an assessment through the examinations RPC.')
  );

  return query select v_id;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'assessment_questions_assessment_sequence_key' then
      raise exception 'EXAMINATION_ASSESSMENT_QUESTION_SEQUENCE_TAKEN';
    end if;
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_DUPLICATE';
end;
$$;

create or replace function public.update_assessment_question(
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
  v_existing public.assessment_questions%rowtype;
  v_assessment public.assessments%rowtype;
  v_sequence integer := (p_payload->>'sequence')::integer;
  v_points_override numeric := nullif(p_payload->>'points_override', '')::numeric;
  v_constraint text;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  select * into v_existing
  from public.assessment_questions aq
  where aq.id = p_id and aq.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_STALE';
  end if;

  select * into v_assessment
  from public.assessments a
  where a.id = v_existing.assessment_id and a.tenant_id = p_tenant_id
  for update;

  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;
  if v_assessment.status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_EDITABLE';
  end if;

  if v_sequence is null or v_sequence <= 0 or v_sequence > 1000 then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_SEQUENCE_REQUIRED';
  end if;

  if v_points_override is null then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_POINTS_REQUIRED';
  elsif v_points_override <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_INVALID_POINTS';
  end if;

  update public.assessment_questions
  set sequence = v_sequence,
      points_override = v_points_override
  where assessment_questions.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment_question.updated', 'assessment_question', p_id, 'success', 'server_action',
    jsonb_build_object('sequence', v_existing.sequence, 'points_override', v_existing.points_override),
    jsonb_build_object('sequence', v_sequence, 'points_override', v_points_override),
    jsonb_build_object('description', 'Assessment question was updated through the examinations RPC.')
  );

  return query select p_id;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'assessment_questions_assessment_sequence_key' then
      raise exception 'EXAMINATION_ASSESSMENT_QUESTION_SEQUENCE_TAKEN';
    end if;
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_DUPLICATE';
end;
$$;
