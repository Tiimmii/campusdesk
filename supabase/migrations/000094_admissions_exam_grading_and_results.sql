-- ---------------------------------------------------------------------------
-- Admissions <-> Examinations integration, Phase 3 (of 4): grading, the
-- per-package results grid, and the eligibility bulk-action. Mirrors the
-- Examinations grading trio (grade_assessment_session_answer,
-- list_assessment_submissions_for_grading, get_assessment_session_for_
-- grading) almost line for line, pointed at the admissions_exam_* tables
-- from 000092/000093.
--
-- Confirmed design (this is a matrix, not a single aggregate score): the
-- results grid returns one row per (prospect, exam-in-package) pair - no
-- summed/averaged "package score" was asked for or is computed here. Each
-- exam is judged against its OWN passing_score independently.
--
-- "Seamless status change" (the user's own words - easy, not automatic):
-- bulk_set_prospect_eligibility is a plain bulk action the officer clicks
-- from the results grid after looking at the numbers - nothing here
-- updates eligibility_status on its own.
--
-- The sync into admissions_assessments (source='examinations') happens
-- inside recompute_admissions_exam_session_grading itself, the instant a
-- session becomes fully graded - not before (no "scheduled" placeholder
-- while an attempt is still in progress; the ask was performance
-- visibility once graded, not mid-attempt progress tracking). Idempotent
-- via a new source_session_id column + partial unique index, so a re-grade
-- updates the same row rather than accumulating duplicates.
-- ---------------------------------------------------------------------------

alter table public.admissions_assessments drop constraint admissions_assessments_source_check;
alter table public.admissions_assessments add constraint admissions_assessments_source_check
  check (source in ('manual', 'examinations'));

alter table public.admissions_assessments
  add column source_session_id uuid references public.admissions_exam_sessions(id) on delete set null;

create unique index admissions_assessments_source_session_key
  on public.admissions_assessments (source_session_id)
  where source_session_id is not null;

-- ---------------------------------------------------------------------------
-- Grading queue + per-submission detail - mirrors list_assessment_
-- submissions_for_grading / get_assessment_session_for_grading exactly,
-- minus academic_level/department columns (prospects have none).
-- ---------------------------------------------------------------------------

create function public.list_admissions_exam_submissions_for_grading(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_admissions_exam_id uuid
)
returns table (
  session_id uuid,
  prospect_id uuid,
  prospect_name text,
  submitted_at timestamptz,
  grading_status text,
  total_score numeric,
  max_possible_score numeric,
  answered_count integer,
  total_questions integer
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_exam public.admissions_exams%rowtype;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  select *
  into v_exam
  from public.admissions_exams e
  where e.id = p_admissions_exam_id and e.tenant_id = p_tenant_id;

  if v_exam.id is null then
    raise exception 'ADMISSIONS_EXAM_NOT_FOUND';
  end if;

  return query
  select
    s.id,
    s.prospect_id,
    trim(concat_ws(' ', pr.first_name, pr.last_name)),
    s.submitted_at,
    s.grading_status,
    s.total_score,
    (
      select coalesce(sum(coalesce(aq.points_override, q.points)), 0)
      from public.admissions_exam_session_questions ssq
      join public.admissions_exam_questions aq on aq.id = ssq.admissions_exam_question_id and aq.tenant_id = p_tenant_id
      join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
      where ssq.tenant_id = p_tenant_id and ssq.session_id = s.id
    ),
    (
      select count(*)::integer
      from public.admissions_exam_session_answers sa
      where sa.tenant_id = p_tenant_id and sa.session_id = s.id
    ),
    (
      select count(*)::integer
      from public.admissions_exam_session_questions ssq
      where ssq.tenant_id = p_tenant_id and ssq.session_id = s.id
    )
  from public.admissions_exam_sessions s
  join public.prospects pr on pr.id = s.prospect_id and pr.tenant_id = p_tenant_id
  where s.tenant_id = p_tenant_id
    and s.admissions_exam_id = p_admissions_exam_id
    and s.status = 'submitted'
    and s.superseded_at is null
  order by s.submitted_at asc nulls last;
end;
$$;

revoke all on function public.list_admissions_exam_submissions_for_grading(uuid, text, uuid) from public, anon;
grant execute on function public.list_admissions_exam_submissions_for_grading(uuid, text, uuid) to authenticated;

create function public.get_admissions_exam_session_for_grading(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_session_id uuid
)
returns table (
  session_id uuid,
  prospect_id uuid,
  prospect_name text,
  status text,
  grading_status text,
  total_score numeric,
  submitted_at timestamptz,
  exam_title text,
  questions jsonb
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_session public.admissions_exam_sessions%rowtype;
  v_exam public.admissions_exams%rowtype;
  v_prospect public.prospects%rowtype;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  select *
  into v_session
  from public.admissions_exam_sessions s
  where s.id = p_session_id and s.tenant_id = p_tenant_id;

  if v_session.id is null then
    raise exception 'ADMISSIONS_EXAM_SESSION_NOT_FOUND';
  end if;
  if v_session.status <> 'submitted' then
    raise exception 'ADMISSIONS_EXAM_SESSION_NOT_SUBMITTED';
  end if;

  select *
  into v_exam
  from public.admissions_exams e
  where e.id = v_session.admissions_exam_id and e.tenant_id = p_tenant_id;

  select * into v_prospect from public.prospects pr where pr.id = v_session.prospect_id and pr.tenant_id = p_tenant_id;

  return query
  select
    v_session.id,
    v_session.prospect_id,
    trim(concat_ws(' ', v_prospect.first_name, v_prospect.last_name)),
    v_session.status,
    v_session.grading_status,
    v_session.total_score,
    v_session.submitted_at,
    v_exam.title,
    coalesce(qs.questions, '[]'::jsonb)
  from (
    select
      jsonb_agg(
        jsonb_build_object(
          'answerId', sa.id,
          'assessmentQuestionId', aq.id,
          'sequence', ssq.sequence,
          'type', q.type,
          'prompt', coalesce(sa.question_prompt, q.prompt),
          'mediaPath', q.media_path,
          'options', coalesce(sa.question_options, q.options),
          'correctAnswer', q.correct_answer,
          'answer', sa.answer,
          'maxScore', coalesce(aq.points_override, q.points),
          'score', sa.score,
          'feedback', sa.feedback
        )
        order by ssq.sequence
      ) as questions
    from public.admissions_exam_session_questions ssq
    join public.admissions_exam_questions aq on aq.id = ssq.admissions_exam_question_id and aq.tenant_id = p_tenant_id
    join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
    left join public.admissions_exam_session_answers sa
      on sa.session_id = v_session.id and sa.admissions_exam_question_id = aq.id and sa.tenant_id = p_tenant_id
    where ssq.tenant_id = p_tenant_id and ssq.session_id = v_session.id
  ) qs;
end;
$$;

revoke all on function public.get_admissions_exam_session_for_grading(uuid, text, uuid) from public, anon;
grant execute on function public.get_admissions_exam_session_for_grading(uuid, text, uuid) to authenticated;

create function public.grade_admissions_exam_session_answer(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_answer_id uuid,
  p_score numeric,
  p_feedback text
)
returns table (id uuid, score numeric)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_answer public.admissions_exam_session_answers%rowtype;
  v_session public.admissions_exam_sessions%rowtype;
  v_max_score numeric;
  v_previous_score numeric;
  v_previous_feedback text;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  select *
  into v_answer
  from public.admissions_exam_session_answers a
  where a.id = p_answer_id and a.tenant_id = p_tenant_id
  for update;

  if v_answer.id is null then
    raise exception 'ADMISSIONS_EXAM_ANSWER_NOT_FOUND';
  end if;

  select *
  into v_session
  from public.admissions_exam_sessions s
  where s.id = v_answer.session_id and s.tenant_id = p_tenant_id
  for update;

  if v_session.id is null then
    raise exception 'ADMISSIONS_EXAM_SESSION_NOT_FOUND';
  end if;
  if v_session.status <> 'submitted' then
    raise exception 'ADMISSIONS_EXAM_SESSION_NOT_SUBMITTED';
  end if;

  select coalesce(aq.points_override, q.points)
  into v_max_score
  from public.admissions_exam_questions aq
  join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
  where aq.id = v_answer.admissions_exam_question_id and aq.tenant_id = p_tenant_id;

  if v_max_score is null then
    raise exception 'ADMISSIONS_EXAM_QUESTION_NOT_FOUND';
  end if;
  if p_score is null or p_score < 0 or p_score > v_max_score then
    raise exception 'ADMISSIONS_EXAM_SCORE_OUT_OF_RANGE';
  end if;

  v_previous_score := v_answer.score;
  v_previous_feedback := v_answer.feedback;

  update public.admissions_exam_session_answers
  set score = p_score, feedback = p_feedback, graded_at = now()
  where id = p_answer_id and tenant_id = p_tenant_id;

  perform public.recompute_admissions_exam_session_grading(p_tenant_id, v_session.id);

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions.exam_session_answer.graded', 'admissions_exam_session_answer', p_answer_id, 'success', 'server_action',
    jsonb_build_object('score', v_previous_score, 'feedback', v_previous_feedback),
    jsonb_build_object('score', p_score, 'feedback', p_feedback),
    jsonb_build_object('description', 'An admissions exam answer was graded through the admissions RPC.', 'session_id', v_session.id)
  );

  return query select p_answer_id, p_score;
end;
$$;

revoke all on function public.grade_admissions_exam_session_answer(uuid, text, uuid, numeric, text) from public, anon;
grant execute on function public.grade_admissions_exam_session_answer(uuid, text, uuid, numeric, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Forward-fix: recompute_admissions_exam_session_grading (000092) gains the
-- admissions_assessments sync described in this migration's own header.
-- RETURNS void, signature unchanged, so create or replace is safe.
-- ---------------------------------------------------------------------------

create or replace function public.recompute_admissions_exam_session_grading(
  p_tenant_id uuid,
  p_session_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_session public.admissions_exam_sessions%rowtype;
  v_exam public.admissions_exams%rowtype;
  v_prospect public.prospects%rowtype;
  v_total_questions integer;
  v_scored_answers integer;
  v_ungraded_answers integer;
  v_total_score numeric;
  v_grading_status text;
  v_max_score numeric;
begin
  select *
  into v_session
  from public.admissions_exam_sessions s
  where s.id = p_session_id and s.tenant_id = p_tenant_id
  for update;

  if v_session.id is null then
    return;
  end if;

  select count(*)
  into v_total_questions
  from public.admissions_exam_session_questions ssq
  where ssq.tenant_id = p_tenant_id and ssq.session_id = p_session_id;

  select
    count(*) filter (where score is not null),
    count(*) filter (where score is null),
    sum(score)
  into v_scored_answers, v_ungraded_answers, v_total_score
  from public.admissions_exam_session_answers
  where tenant_id = p_tenant_id and session_id = p_session_id;

  if v_total_questions = 0 then
    v_grading_status := 'not_graded';
    v_total_score := null;
  elsif v_ungraded_answers = 0 then
    v_grading_status := 'graded';
    v_total_score := coalesce(v_total_score, 0);
  elsif v_scored_answers > 0 then
    v_grading_status := 'partially_graded';
    v_total_score := null;
  else
    v_grading_status := 'not_graded';
    v_total_score := null;
  end if;

  update public.admissions_exam_sessions
  set grading_status = v_grading_status, total_score = v_total_score
  where id = p_session_id and tenant_id = p_tenant_id;

  if v_grading_status = 'graded' then
    select * into v_exam from public.admissions_exams e where e.id = v_session.admissions_exam_id and e.tenant_id = p_tenant_id;
    select * into v_prospect from public.prospects pr where pr.id = v_session.prospect_id and pr.tenant_id = p_tenant_id;

    select coalesce(sum(coalesce(aq.points_override, q.points)), 0)
    into v_max_score
    from public.admissions_exam_session_questions ssq
    join public.admissions_exam_questions aq on aq.id = ssq.admissions_exam_question_id and aq.tenant_id = p_tenant_id
    join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
    where ssq.tenant_id = p_tenant_id and ssq.session_id = p_session_id;

    if v_prospect.id is not null then
      insert into public.admissions_assessments (
        tenant_id, prospect_id, title, status, score, maximum_score, source, source_session_id
      )
      values (
        p_tenant_id, v_session.prospect_id, coalesce(v_exam.title, 'Admissions exam'), 'completed',
        v_total_score, nullif(v_max_score, 0), 'examinations', p_session_id
      )
      on conflict (source_session_id) where source_session_id is not null
      do update set score = excluded.score, maximum_score = excluded.maximum_score, updated_at = now();
    end if;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Package results grid - one row per (prospect, exam-in-package). No
-- aggregate/combined score is computed - each exam is judged against its
-- own passing_score independently, confirmed design. Includes prospects
-- who haven't started their session yet (max_score falls back to the
-- exam's full question pool in that case, since there's no session
-- snapshot yet to sum instead).
-- ---------------------------------------------------------------------------

create function public.get_admissions_exam_package_results(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_package_id uuid
)
returns table (
  prospect_id uuid,
  prospect_name text,
  admissions_exam_id uuid,
  exam_title text,
  passing_score numeric,
  session_id uuid,
  session_status text,
  grading_status text,
  score numeric,
  max_score numeric,
  passed boolean
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_package public.admissions_exam_packages%rowtype;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  select *
  into v_package
  from public.admissions_exam_packages p
  where p.id = p_package_id and p.tenant_id = p_tenant_id;

  if v_package.id is null then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_NOT_FOUND';
  end if;

  return query
  select
    pr.id,
    trim(concat_ws(' ', pr.first_name, pr.last_name)),
    e.id,
    e.title,
    e.passing_score,
    s.id,
    s.status,
    s.grading_status,
    s.total_score,
    coalesce(
      (
        select sum(coalesce(aq.points_override, q.points))
        from public.admissions_exam_session_questions ssq
        join public.admissions_exam_questions aq on aq.id = ssq.admissions_exam_question_id and aq.tenant_id = p_tenant_id
        join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
        where ssq.tenant_id = p_tenant_id and ssq.session_id = s.id
      ),
      (
        select sum(coalesce(aq2.points_override, q2.points))
        from public.admissions_exam_questions aq2
        join public.questions q2 on q2.id = aq2.question_id and q2.tenant_id = p_tenant_id
        where aq2.tenant_id = p_tenant_id and aq2.admissions_exam_id = e.id
      ),
      0
    ),
    case
      when s.total_score is not null and e.passing_score is not null then s.total_score >= e.passing_score
      else null
    end
  from public.admissions_exam_package_items i
  join public.admissions_exams e on e.id = i.admissions_exam_id and e.tenant_id = p_tenant_id
  join public.admissions_exam_access_codes ac on ac.admissions_exam_id = e.id and ac.tenant_id = p_tenant_id
  join public.prospects pr on pr.id = ac.prospect_id and pr.tenant_id = p_tenant_id
  left join public.admissions_exam_sessions s
    on s.admissions_exam_id = e.id and s.prospect_id = pr.id and s.tenant_id = p_tenant_id and s.superseded_at is null
  where i.tenant_id = p_tenant_id and i.package_id = p_package_id
  order by pr.last_name, pr.first_name, i.sequence;
end;
$$;

revoke all on function public.get_admissions_exam_package_results(uuid, text, uuid) from public, anon;
grant execute on function public.get_admissions_exam_package_results(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Eligibility bulk-action - "seamless" means easy, not automatic (the
-- user's own words). Nothing calls this except a direct officer click from
-- the results grid after looking at the numbers.
-- ---------------------------------------------------------------------------

create function public.bulk_set_prospect_eligibility(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_prospect_ids uuid[],
  p_eligibility_status text
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_prospect record;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  if p_eligibility_status not in ('pending', 'eligible', 'ineligible') then
    raise exception 'ADMISSIONS_PROSPECT_INVALID_ELIGIBILITY_STATUS';
  end if;

  if p_prospect_ids is null or array_length(p_prospect_ids, 1) is null then
    raise exception 'ADMISSIONS_PROSPECT_IDS_REQUIRED';
  end if;

  for v_prospect in
    update public.prospects
    set eligibility_status = p_eligibility_status
    where tenant_id = p_tenant_id and id = any (p_prospect_ids) and deleted_at is null
    returning id, eligibility_status
  loop
    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, new_values, data
    )
    values (
      p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
      'admissions.prospect.eligibility_updated', 'prospect', v_prospect.id, 'success', 'server_action',
      jsonb_build_object('eligibility_status', v_prospect.eligibility_status),
      jsonb_build_object('description', 'Prospect eligibility status was bulk-updated through the admissions RPC.')
    );

    id := v_prospect.id;
    return next;
  end loop;
end;
$$;

revoke all on function public.bulk_set_prospect_eligibility(uuid, text, uuid[], text) from public, anon;
grant execute on function public.bulk_set_prospect_eligibility(uuid, text, uuid[], text) to authenticated;
