-- Splits the question type formerly named "multiple_choice" (radio
-- buttons, exactly one correct answer) into two distinct types:
--   - single_choice: identical behavior to the old multiple_choice, renamed
--     for accuracy (it was never actually multi-answer).
--   - multiple_choice: genuinely new - checkboxes, 2+ correct answers,
--     correct_answer/answer become jsonb arrays of option ids instead of a
--     single string. Scored all-or-nothing: full points only if the
--     student's selected set exactly matches the correct set.
--
-- 000059-000065 are already pushed to remote, so every RPC touched here is
-- a `create or replace` with its EXACT existing signature - a true
-- replace, never a new overload. create_question/update_question copy
-- 000065's full bodies forward unchanged except for the type split below.

-- ---------------------------------------------------------------------------
-- Data migration - must run before the constraint swap below, in the same
-- transaction, so no row is ever left violating either the old or new
-- constraint. save_assessment_answer (000061) derives question_type live
-- from questions.type at write time, so no other write path can
-- reintroduce a stale 'multiple_choice' value after this runs.
-- ---------------------------------------------------------------------------

update public.questions
set type = 'single_choice'
where type = 'multiple_choice';

update public.assessment_session_answers
set question_type = 'single_choice'
where question_type = 'multiple_choice';

-- ---------------------------------------------------------------------------
-- Constraint swap. The exact auto-generated name of each inline `check`
-- constraint isn't confirmable without a live DB this session, so it's
-- looked up dynamically via pg_constraint rather than hardcoded - this is
-- correct regardless of what Postgres actually named it.
-- ---------------------------------------------------------------------------

do $$
declare
  v_constraint_name text;
begin
  select con.conname into v_constraint_name
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'questions'
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) like '%multiple_choice%';

  if v_constraint_name is not null then
    execute format('alter table public.questions drop constraint %I', v_constraint_name);
  end if;
end $$;

alter table public.questions
  add constraint questions_type_check
  check (type in ('single_choice', 'multiple_choice', 'true_false', 'short_answer'));

do $$
declare
  v_constraint_name text;
begin
  select con.conname into v_constraint_name
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'assessment_session_answers'
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) like '%multiple_choice%';

  if v_constraint_name is not null then
    execute format('alter table public.assessment_session_answers drop constraint %I', v_constraint_name);
  end if;
end $$;

alter table public.assessment_session_answers
  add constraint assessment_session_answers_question_type_check
  check (question_type in ('single_choice', 'multiple_choice', 'true_false', 'short_answer'));

-- ---------------------------------------------------------------------------
-- Set-equality helper for all-or-nothing multiple_choice scoring. Postgres
-- jsonb array `=` is order-sensitive, so a raw equality comparison between
-- a student's selected-id array and the authored correct-id array would
-- false-negative whenever selection order differs from authoring order.
-- Also dedupes, since save_assessment_answer performs no shape validation
-- on the submitted answer at the DB layer - a malformed/duplicated
-- submission must not be able to inflate a match.
-- ---------------------------------------------------------------------------

create or replace function public.jsonb_text_array_to_sorted_set(p_value jsonb)
returns text[]
language sql
immutable
as $$
  select coalesce(
    array(
      select distinct value
      from jsonb_array_elements_text(coalesce(p_value, '[]'::jsonb)) as value
      order by 1
    ),
    array[]::text[]
  );
$$;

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
    and v_media_path not like ('tenants/' || p_tenant_id || '/examinations/question-banks/' || v_question_bank_id || '/question/%')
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
        and o->>'mediaPath' not like ('tenants/' || p_tenant_id || '/examinations/question-banks/' || v_question_bank_id || '/option/%')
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
      -- multiple_choice: correct_answer is an array of >=2 option ids, each
      -- a real option, with no duplicates.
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

-- ---------------------------------------------------------------------------
-- Auto-grading: single_choice/true_false keep the exact original plain
-- jsonb equality (zero behavior change for the renamed type); multiple_choice
-- uses the set-equality helper above for all-or-nothing scoring.
-- ---------------------------------------------------------------------------

create or replace function public.auto_grade_assessment_session_answers(
  p_tenant_id uuid,
  p_session_id uuid
)
returns table (graded_count integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.assessment_sessions%rowtype;
  v_module_id uuid;
  v_graded_count integer := 0;
  v_answer record;
begin
  select *
  into v_session
  from public.assessment_sessions s
  where s.id = p_session_id and s.tenant_id = p_tenant_id
  for update;

  if v_session.id is null then
    raise exception 'EXAMINATION_SESSION_NOT_FOUND';
  end if;
  if v_session.status <> 'submitted' then
    raise exception 'EXAMINATION_SESSION_NOT_SUBMITTED';
  end if;

  for v_answer in
    select
      sa.id as answer_id,
      sa.question_type,
      sa.answer,
      q.correct_answer,
      coalesce(aq.points_override, q.points) as max_score
    from public.assessment_session_answers sa
    join public.assessment_questions aq on aq.id = sa.assessment_question_id and aq.tenant_id = p_tenant_id
    join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
    where sa.tenant_id = p_tenant_id
      and sa.session_id = p_session_id
      and sa.question_type in ('single_choice', 'true_false', 'multiple_choice')
      and sa.score is null
  loop
    update public.assessment_session_answers
    set score = case
        when v_answer.question_type = 'multiple_choice' then
          case when public.jsonb_text_array_to_sorted_set(v_answer.answer)
                  = public.jsonb_text_array_to_sorted_set(v_answer.correct_answer)
               then v_answer.max_score else 0 end
        else
          case when v_answer.answer = v_answer.correct_answer then v_answer.max_score else 0 end
      end,
      graded_at = now()
    where id = v_answer.answer_id and tenant_id = p_tenant_id;

    v_graded_count := v_graded_count + 1;
  end loop;

  perform public.recompute_assessment_session_grading(p_tenant_id, p_session_id);

  if v_graded_count > 0 then
    select mo.id into v_module_id from public.modules mo where mo.slug = 'examinations';

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, data
    )
    values (
      p_tenant_id, null, null, null, v_module_id,
      'examinations.assessment_session.auto_graded', 'assessment_session', p_session_id, 'success', 'server_action',
      jsonb_build_object('description', 'Objective questions were auto-graded through the examinations RPC.', 'graded_count', v_graded_count)
    );
  end if;

  return query select v_graded_count;
end;
$$;
