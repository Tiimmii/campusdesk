-- S11-4 (Epic 7, Story 7.4): Grade assessment submissions.
--
-- 000061 is pushed to remote (confirmed via `npx supabase migration list`
-- before writing any SQL here) - every change to assessment_sessions/
-- assessment_session_answers is an `alter table`/`create or replace
-- function` forward-fix in this new migration, never an edit to 000061 in
-- place.
--
-- Grading was deliberately left out of 000061: submit_assessment_session
-- finalizes and locks a session's answers but never computes a score
-- (000061's own Resolved Decision 14). Auto-grading here is a SEPARATE
-- RPC (auto_grade_assessment_session_answers), chained from the Server
-- Action right after submit_assessment_session/force_submit_assessment_
-- session succeed - this does not reopen that decision, it fulfills the
-- follow-up 000061's own comments already anticipated ("grading (7.4)
-- reads [correct_answer] from assessment_questions -> questions at
-- grading time, which by then is safe because a submitted session's
-- answers are immutable").
--
-- New permission examinations.assessment.grade is deliberately SEPARATE
-- from examinations.assessment.manage (mirrors Finance's per-action
-- permission split - finance.payments.record/.correct/.read are all
-- distinct) even though it is granted to the exact same three role
-- templates today - this sets up Story 7.5's future .publish permission
-- to slot in the same way without retrofitting the split later.

-- ---------------------------------------------------------------------------
-- Permission
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('examinations.assessment.grade', 'examinations', 'assessment', 'grade', 'Grade assessment submissions - automatic scoring of objective questions and manual scoring/feedback for subjective ones - within assigned scope.', 'sensitive')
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

-- Same three role templates already holding examinations.assessment.manage/
-- .read (000060) - deliberately excludes ict_administrator, matching this
-- domain's established reasoning (no legitimate ICT-support use case for
-- assessment content or scores).
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'examinations.assessment.grade', true),
    ('hod', 'examinations.assessment.grade', true),
    ('teacher', 'examinations.assessment.grade', true)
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
-- Grading columns - forward-fix onto 000061's already-pushed tables.
--
-- score/feedback/graded_at are all nullable: score is null IS the
-- "not yet graded" state, not a sentinel value. No "which actor scored
-- this" column on either table - matches Finance's established
-- minimalism (correct_payment doesn't store a corrected-by column on
-- payments either); that fact is recoverable from audit_events alone,
-- which every grading mutation below writes to.
-- ---------------------------------------------------------------------------

alter table public.assessment_session_answers
  add column score numeric check (score is null or score >= 0),
  add column feedback text,
  add column graded_at timestamptz;

alter table public.assessment_sessions
  add column grading_status text not null default 'not_graded' check (grading_status in ('not_graded', 'partially_graded', 'graded')),
  add column total_score numeric;

-- ---------------------------------------------------------------------------
-- recompute_assessment_session_grading - private helper, not exposed to
-- any client role (mirrors resolve_examination_actor's own "revoked from
-- public/anon/authenticated, no explicit grant to anyone" shape - callable
-- internally by other security definer functions this migration owns,
-- never directly). Shared by both grading RPCs below so the
-- graded/partially_graded/not_graded + total_score logic exists in
-- exactly one place.
--
-- Code review fixes: (1) locks the session row first (`for update`) so
-- concurrent grading calls on the same session serialize here instead of
-- racing a stale aggregate read into a lost update. (2) Completeness is
-- computed against the assessment's full assessment_questions set, not
-- just existing assessment_session_answers rows - a skipped question (no
-- answer row at all) previously vanished from both the numerator and the
-- "is this fully graded" check entirely, letting a submission with an
-- unanswered question flip to 'graded' with a silently understated
-- total_score. A skipped question now implicitly contributes 0 once every
-- question that WAS answered has a score - no placeholder row is
-- inserted for it, sum(score) over existing rows is already correct.
-- ---------------------------------------------------------------------------

create or replace function public.recompute_assessment_session_grading(
  p_tenant_id uuid,
  p_session_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.assessment_sessions%rowtype;
  v_total_questions integer;
  v_scored_answers integer;
  v_ungraded_answers integer;
  v_total_score numeric;
  v_grading_status text;
begin
  select *
  into v_session
  from public.assessment_sessions s
  where s.id = p_session_id and s.tenant_id = p_tenant_id
  for update;

  if v_session.id is null then
    return;
  end if;

  select count(*)
  into v_total_questions
  from public.assessment_questions aq
  where aq.tenant_id = p_tenant_id and aq.assessment_id = v_session.assessment_id;

  select
    count(*) filter (where score is not null),
    count(*) filter (where score is null),
    sum(score)
  into v_scored_answers, v_ungraded_answers, v_total_score
  from public.assessment_session_answers
  where tenant_id = p_tenant_id and session_id = p_session_id;

  if v_total_questions = 0 then
    v_grading_status := 'not_graded';
    v_total_score := null;
  elsif v_ungraded_answers = 0 then
    v_grading_status := 'graded';
    -- A submitted session with zero assessment_session_answers rows (every
    -- question skipped) reaches this branch with v_total_score = null from
    -- sum(score) over zero rows, even though "graded" genuinely means
    -- "nothing left to score" here. Coalescing to 0 keeps the invariant
    -- "grading_status = 'graded' implies total_score is not null" true for
    -- every downstream reader (Story 7.5's published-result RPCs, Story
    -- 7.6's performance overview) instead of letting a real zero silently
    -- vanish from averages via NULL-skipping aggregates.
    v_total_score := coalesce(v_total_score, 0);
  elsif v_scored_answers > 0 then
    v_grading_status := 'partially_graded';
    v_total_score := null;
  else
    v_grading_status := 'not_graded';
    v_total_score := null;
  end if;

  update public.assessment_sessions
  set grading_status = v_grading_status, total_score = v_total_score
  where id = p_session_id and tenant_id = p_tenant_id;
end;
$$;

revoke all on function public.recompute_assessment_session_grading(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- auto_grade_assessment_session_answers - service_role-only, no actor
-- resolution - system-triggered exactly like 000061's
-- expire_stale_assessment_sessions ("there is no human actor to
-- resolve"). Called by the Server Action immediately after
-- submit_assessment_session/force_submit_assessment_session succeed.
-- Scores multiple_choice/true_false answers by exact match against the
-- LIVE questions.correct_answer (never snapshotted - 000061's own
-- Resolved Decision 4 explicitly deferred this lookup to grading time).
-- short_answer answers are left score = null (always manually graded -
-- 000059's create_question/update_question never allow a correct_answer
-- on a short_answer question). Audited ONCE per session, not per answer -
-- matches 000061's Resolved Decision 10 reasoning for per-answer
-- autosave ("would flood audit_events with no real value").
--
-- Code review fixes: only scores a session in status = 'submitted' (was
-- previously the one RPC in this feature with no status guard at all,
-- unlike its sibling grade_assessment_session_answer). Only touches an
-- answer whose score is still null (`and sa.score is null` below) - this
-- makes the whole RPC idempotent and safe to ever re-invoke: an
-- already-scored answer, whether scored by a prior auto-grade run or by
-- a teacher's manual correction, is left untouched instead of being
-- silently clobbered back to the auto-computed value.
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
      sa.answer,
      q.correct_answer,
      coalesce(aq.points_override, q.points) as max_score
    from public.assessment_session_answers sa
    join public.assessment_questions aq on aq.id = sa.assessment_question_id and aq.tenant_id = p_tenant_id
    join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
    where sa.tenant_id = p_tenant_id
      and sa.session_id = p_session_id
      and sa.question_type in ('multiple_choice', 'true_false')
      and sa.score is null
  loop
    update public.assessment_session_answers
    set score = case when v_answer.answer = v_answer.correct_answer then v_answer.max_score else 0 end,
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

revoke all on function public.auto_grade_assessment_session_answers(uuid, uuid) from public, anon, authenticated;
grant execute on function public.auto_grade_assessment_session_answers(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- grade_assessment_session_answer - staff-facing manual grading, gated by
-- examinations.assessment.grade + has_assessment_scope. Works for ANY
-- question type (not just short_answer) - this is also the fallback path
-- if the automatic post-submit auto-grade call ever fails, deliberately
-- instead of building a separate retry mechanism. Rejects grading a
-- session that isn't submitted yet, and rejects an out-of-range score
-- server-side (AC2). Re-grading an already-scored answer is allowed and
-- audited every time (including re-grades) with previous/new score+
-- feedback - a deliberate contrast with auto-grading's once-per-session
-- audit and 000061's never-audited per-answer autosave: a discretionary
-- teacher judgment call on a mark is exactly what this codebase's audit
-- conventions exist to capture.
-- ---------------------------------------------------------------------------

create or replace function public.grade_assessment_session_answer(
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
declare
  v_actor record;
  v_answer public.assessment_session_answers%rowtype;
  v_session public.assessment_sessions%rowtype;
  v_assessment public.assessments%rowtype;
  v_max_score numeric;
  v_module_id uuid;
  v_previous_score numeric;
  v_previous_feedback text;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.grade');

  select *
  into v_answer
  from public.assessment_session_answers a
  where a.id = p_answer_id and a.tenant_id = p_tenant_id
  for update;

  if v_answer.id is null then
    raise exception 'EXAMINATION_ANSWER_NOT_FOUND';
  end if;

  select *
  into v_session
  from public.assessment_sessions s
  where s.id = v_answer.session_id and s.tenant_id = p_tenant_id
  for update;

  if v_session.id is null then
    raise exception 'EXAMINATION_SESSION_NOT_FOUND';
  end if;
  if v_session.status <> 'submitted' then
    raise exception 'EXAMINATION_SESSION_NOT_SUBMITTED';
  end if;

  select *
  into v_assessment
  from public.assessments a
  where a.id = v_session.assessment_id and a.tenant_id = p_tenant_id;

  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  select coalesce(aq.points_override, q.points)
  into v_max_score
  from public.assessment_questions aq
  join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
  where aq.id = v_answer.assessment_question_id and aq.tenant_id = p_tenant_id;

  if v_max_score is null then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_NOT_FOUND';
  end if;
  if p_score is null or p_score < 0 or p_score > v_max_score then
    raise exception 'EXAMINATION_SCORE_OUT_OF_RANGE';
  end if;

  v_previous_score := v_answer.score;
  v_previous_feedback := v_answer.feedback;

  update public.assessment_session_answers
  set score = p_score, feedback = p_feedback, graded_at = now()
  where id = p_answer_id and tenant_id = p_tenant_id;

  perform public.recompute_assessment_session_grading(p_tenant_id, v_session.id);

  select mo.id into v_module_id from public.modules mo where mo.slug = 'examinations';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment_session_answer.graded', 'assessment_session_answer', p_answer_id, 'success', 'server_action',
    jsonb_build_object('score', v_previous_score, 'feedback', v_previous_feedback),
    jsonb_build_object('score', p_score, 'feedback', p_feedback),
    jsonb_build_object('description', 'An assessment answer was graded through the examinations RPC.', 'session_id', v_session.id)
  );

  return query select p_answer_id, p_score;
end;
$$;

revoke all on function public.grade_assessment_session_answer(uuid, text, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.grade_assessment_session_answer(uuid, text, uuid, numeric, text) to authenticated;

-- ---------------------------------------------------------------------------
-- list_assessment_submissions_for_grading - the grading queue. Only
-- status = 'submitted' sessions (nothing to grade otherwise). Reuses
-- get_assessment_total_points (000060) for the "out of N" denominator
-- rather than duplicating its join. answered_count/total_questions (code
-- review addition) let the queue show explicit completeness (e.g. "4 of
-- 5 answered") independent of the score itself - a skipped question is
-- invisible to total_score by design (it implicitly contributes 0, see
-- recompute_assessment_session_grading), so this is the only signal a
-- teacher has that something was left blank.
-- ---------------------------------------------------------------------------

create or replace function public.list_assessment_submissions_for_grading(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid
)
returns table (
  session_id uuid,
  student_id uuid,
  student_name text,
  entry_method text,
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
declare
  v_actor record;
  v_assessment public.assessments%rowtype;
  v_total_points numeric;
  v_total_questions integer;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.grade');

  select *
  into v_assessment
  from public.assessments a
  where a.id = p_assessment_id and a.tenant_id = p_tenant_id;

  if v_assessment.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  select gtp.total_points
  into v_total_points
  from public.get_assessment_total_points(p_tenant_id, p_tenant_slug, p_assessment_id) gtp;

  select count(*)
  into v_total_questions
  from public.assessment_questions aq
  where aq.tenant_id = p_tenant_id and aq.assessment_id = p_assessment_id;

  return query
  select
    s.id,
    s.student_id,
    trim(concat_ws(' ', st.first_name, st.last_name)),
    s.entry_method,
    s.submitted_at,
    s.grading_status,
    s.total_score,
    v_total_points,
    (
      select count(*)::integer
      from public.assessment_session_answers sa
      where sa.tenant_id = p_tenant_id and sa.session_id = s.id
    ),
    v_total_questions
  from public.assessment_sessions s
  join public.students st on st.id = s.student_id and st.tenant_id = p_tenant_id
  where s.tenant_id = p_tenant_id
    and s.assessment_id = p_assessment_id
    and s.status = 'submitted'
  order by s.submitted_at asc nulls last;
end;
$$;

revoke all on function public.list_assessment_submissions_for_grading(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.list_assessment_submissions_for_grading(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- get_assessment_session_for_grading - full per-question detail for one
-- submission, INCLUDING correct_answer - a deliberate, correct departure
-- from 000061's get_assessment_session_state, which strips it for the
-- participant. A teacher grading a submission needs to see the answer
-- key. Gated by .grade, never exposed through any participant-facing
-- path. Single-row-safe (LEFT JOIN from a subquery, not an INNER JOIN
-- driving the outer SELECT) - the exact shape 000061's own code review
-- fixed get_assessment_session_state into, applied here from the start.
--
-- Code review fixes: only reachable for status = 'submitted' (was
-- previously viewable for an in_progress session, letting a teacher see
-- live, still-being-answered content mid-exam). prompt/options are read
-- from the answer's own snapshot (question_prompt/question_options,
-- captured at answer-save time per 000061's Resolved Decision 4) when an
-- answer exists, falling back to the live question only for a genuinely
-- unanswered question - a question-bank edit made after submission must
-- not change what a teacher sees the student having answered.
-- correct_answer/max_score stay live per this migration's own Resolved
-- Decision 3 (a points_override or answer-key correction should apply
-- retroactively at grading time) - that reasoning is unaffected.
-- ---------------------------------------------------------------------------

create or replace function public.get_assessment_session_for_grading(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_session_id uuid
)
returns table (
  session_id uuid,
  student_id uuid,
  student_name text,
  status text,
  grading_status text,
  total_score numeric,
  submitted_at timestamptz,
  assessment_title text,
  questions jsonb
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_session public.assessment_sessions%rowtype;
  v_assessment public.assessments%rowtype;
  v_student public.students%rowtype;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.grade');

  select *
  into v_session
  from public.assessment_sessions s
  where s.id = p_session_id and s.tenant_id = p_tenant_id;

  if v_session.id is null then
    raise exception 'EXAMINATION_SESSION_NOT_FOUND';
  end if;
  if v_session.status <> 'submitted' then
    raise exception 'EXAMINATION_SESSION_NOT_SUBMITTED';
  end if;

  select *
  into v_assessment
  from public.assessments a
  where a.id = v_session.assessment_id and a.tenant_id = p_tenant_id;

  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  select * into v_student from public.students st where st.id = v_session.student_id and st.tenant_id = p_tenant_id;

  return query
  select
    v_session.id,
    v_session.student_id,
    trim(concat_ws(' ', v_student.first_name, v_student.last_name)),
    v_session.status,
    v_session.grading_status,
    v_session.total_score,
    v_session.submitted_at,
    v_assessment.title,
    coalesce(qs.questions, '[]'::jsonb)
  from (
    select
      jsonb_agg(
        jsonb_build_object(
          'answerId', sa.id,
          'assessmentQuestionId', aq.id,
          'sequence', aq.sequence,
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
        order by aq.sequence
      ) as questions
    from public.assessment_questions aq
    join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
    left join public.assessment_session_answers sa
      on sa.session_id = v_session.id and sa.assessment_question_id = aq.id and sa.tenant_id = p_tenant_id
    where aq.tenant_id = p_tenant_id and aq.assessment_id = v_session.assessment_id
  ) qs;
end;
$$;

revoke all on function public.get_assessment_session_for_grading(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.get_assessment_session_for_grading(uuid, text, uuid) to authenticated;
