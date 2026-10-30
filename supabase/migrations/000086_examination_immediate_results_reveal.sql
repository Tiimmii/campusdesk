-- ---------------------------------------------------------------------------
-- User request: let a student see their result immediately after
-- submitting, instead of only after staff explicitly publish. Confirmed
-- design: (1) per-assessment opt-in flag (teachers/HODs decide this per
-- assessment, mirrors enable_proctoring's exact precedent), (2) when on,
-- show whatever auto-graded score exists right away, with a clear "still
-- pending" signal for any short-answer questions a human hasn't graded yet
-- - never a fake "final" score.
--
-- This does NOT touch the existing publish gate (get_published_assessment_
-- result/list_published_assessment_results/publish_assessment_results all
-- unchanged) - that remains the "official", staff-controlled record. This
-- is a separate, softer preview shown only to the submitting student, only
-- on their own just-submitted session, only when the assessment's author
-- opted in.
--
-- Delivered on the SAME "Assessment submitted" confirmation screen both
-- entry methods already land on (assessment-session-runtime.tsx) - an
-- access-code entrant's cookie is cleared immediately after submit (see
-- submitAssessmentSession), so that screen (rendered from already-fetched
-- client state, not a fresh authenticated request) is the only moment they
-- can ever see anything without re-entering a code. An authenticated
-- student sees the identical screen. Computed synchronously inside the
-- existing submit Server Action using the session_key already in scope
-- there, before the cookie is cleared - no new client-facing entry point.
-- ---------------------------------------------------------------------------

alter table public.assessments
  add column reveal_results_immediately boolean not null default false;

-- ---------------------------------------------------------------------------
-- create_assessment / update_assessment forward-fix (live bodies verified
-- via pg_get_functiondef before writing this, not assumed from the
-- original migration text - both have already diverged from their
-- original 000060 versions via 000071/000079's review-workflow additions).
-- Same jsonb-payload extraction pattern as every other delivery-setting
-- field (enable_proctoring is the direct precedent).
-- ---------------------------------------------------------------------------

create or replace function public.create_assessment(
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
  v_title text := nullif(trim(p_payload->>'title'), '');
  v_subject_id uuid := (p_payload->>'subject_id')::uuid;
  v_academic_level_id uuid := nullif(p_payload->>'academic_level_id', '')::uuid;
  v_department_id uuid := nullif(p_payload->>'department_id', '')::uuid;
  v_duration_minutes integer := (p_payload->>'duration_minutes')::integer;
  v_status text := coalesce(p_payload->>'status', 'draft');
  v_scheduled_opens_at timestamptz := nullif(p_payload->>'scheduled_opens_at', '')::timestamptz;
  v_scheduled_closes_at timestamptz := nullif(p_payload->>'scheduled_closes_at', '')::timestamptz;
  v_passing_score numeric := nullif(p_payload->>'passing_score', '')::numeric;
  v_randomize_questions boolean := coalesce((p_payload->>'randomize_questions')::boolean, false);
  v_randomize_options boolean := coalesce((p_payload->>'randomize_options')::boolean, false);
  v_question_pick_count integer := nullif(p_payload->>'question_pick_count', '')::integer;
  v_enable_proctoring boolean := coalesce((p_payload->>'enable_proctoring')::boolean, false);
  v_reveal_results_immediately boolean := coalesce((p_payload->>'reveal_results_immediately')::boolean, false);
  v_can_approve boolean;
  v_review_status text := 'not_submitted';
  v_id uuid;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  if v_title is null then
    raise exception 'EXAMINATION_ASSESSMENT_TITLE_REQUIRED';
  end if;

  if v_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = v_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_SUBJECT';
  end if;

  if v_academic_level_id is not null and not exists (
    select 1 from public.academic_levels al where al.id = v_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_ACADEMIC_LEVEL';
  end if;

  if v_department_id is not null and not exists (
    select 1 from public.departments d where d.id = v_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_DEPARTMENT';
  end if;

  if not public.has_assessment_scope(p_tenant_id, v_academic_level_id, v_department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if v_duration_minutes is null or v_duration_minutes <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_DURATION';
  end if;

  if v_status is null or v_status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_STATUS';
  end if;

  if v_status = 'scheduled' and (v_scheduled_opens_at is null or v_scheduled_closes_at is null) then
    raise exception 'EXAMINATION_ASSESSMENT_SCHEDULE_REQUIRED';
  end if;

  if v_scheduled_opens_at is not null and v_scheduled_closes_at is not null
    and v_scheduled_opens_at > v_scheduled_closes_at
  then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_SCHEDULE_WINDOW';
  end if;

  if v_passing_score is not null and v_passing_score < 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_PASSING_SCORE';
  end if;

  if v_question_pick_count is not null and v_question_pick_count <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_QUESTION_PICK_COUNT';
  end if;

  v_can_approve := public.has_tenant_permission(p_tenant_id, 'examinations.assessment.approve');

  if v_status = 'scheduled' then
    if not v_can_approve then
      raise exception 'EXAMINATION_ASSESSMENT_REVIEW_REQUIRED';
    end if;
    v_review_status := 'approved';
  end if;

  insert into public.assessments (
    tenant_id, title, subject_id, academic_level_id, department_id,
    duration_minutes, status, scheduled_opens_at, scheduled_closes_at, passing_score,
    randomize_questions, randomize_options, question_pick_count, enable_proctoring,
    reveal_results_immediately, review_status, created_by_profile_id
  )
  values (
    p_tenant_id, v_title, v_subject_id, v_academic_level_id, v_department_id,
    v_duration_minutes, v_status, v_scheduled_opens_at, v_scheduled_closes_at, v_passing_score,
    v_randomize_questions, v_randomize_options, v_question_pick_count, v_enable_proctoring,
    v_reveal_results_immediately, v_review_status, v_actor.actor_profile_id
  )
  returning assessments.id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.created', 'assessment', v_id, 'success', 'server_action',
    jsonb_build_object(
      'title', v_title, 'subject_id', v_subject_id, 'academic_level_id', v_academic_level_id,
      'department_id', v_department_id, 'duration_minutes', v_duration_minutes, 'status', v_status,
      'scheduled_opens_at', v_scheduled_opens_at, 'scheduled_closes_at', v_scheduled_closes_at,
      'passing_score', v_passing_score, 'randomize_questions', v_randomize_questions,
      'randomize_options', v_randomize_options, 'question_pick_count', v_question_pick_count,
      'enable_proctoring', v_enable_proctoring, 'reveal_results_immediately', v_reveal_results_immediately,
      'review_status', v_review_status
    ),
    jsonb_build_object('description', 'Assessment was created through the examinations RPC.')
  );

  return query select v_id;
end;
$$;

create or replace function public.update_assessment(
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
  v_existing public.assessments%rowtype;
  v_title text := nullif(trim(p_payload->>'title'), '');
  v_subject_id uuid := (p_payload->>'subject_id')::uuid;
  v_academic_level_id uuid := nullif(p_payload->>'academic_level_id', '')::uuid;
  v_department_id uuid := nullif(p_payload->>'department_id', '')::uuid;
  v_duration_minutes integer := (p_payload->>'duration_minutes')::integer;
  v_status text := coalesce(p_payload->>'status', 'draft');
  v_scheduled_opens_at timestamptz := nullif(p_payload->>'scheduled_opens_at', '')::timestamptz;
  v_scheduled_closes_at timestamptz := nullif(p_payload->>'scheduled_closes_at', '')::timestamptz;
  v_passing_score numeric := nullif(p_payload->>'passing_score', '')::numeric;
  v_randomize_questions boolean := coalesce((p_payload->>'randomize_questions')::boolean, false);
  v_randomize_options boolean := coalesce((p_payload->>'randomize_options')::boolean, false);
  v_question_pick_count integer := nullif(p_payload->>'question_pick_count', '')::integer;
  v_enable_proctoring boolean := coalesce((p_payload->>'enable_proctoring')::boolean, false);
  v_reveal_results_immediately boolean := coalesce((p_payload->>'reveal_results_immediately')::boolean, false);
  v_can_approve boolean;
  v_review_status text;
  v_review_notes text;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  select * into v_existing
  from public.assessments a
  where a.id = p_id and a.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_ASSESSMENT_STALE';
  end if;

  if v_existing.status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_EDITABLE';
  end if;

  if not public.has_assessment_scope(p_tenant_id, v_existing.academic_level_id, v_existing.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if not public.has_assessment_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id) then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_CREATOR';
  end if;

  if v_title is null then
    raise exception 'EXAMINATION_ASSESSMENT_TITLE_REQUIRED';
  end if;

  if v_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = v_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_SUBJECT';
  end if;

  if v_academic_level_id is not null and not exists (
    select 1 from public.academic_levels al where al.id = v_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_ACADEMIC_LEVEL';
  end if;

  if v_department_id is not null and not exists (
    select 1 from public.departments d where d.id = v_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_DEPARTMENT';
  end if;

  if not public.has_assessment_scope(p_tenant_id, v_academic_level_id, v_department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if v_duration_minutes is null or v_duration_minutes <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_DURATION';
  end if;

  if v_status is null or v_status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_STATUS';
  end if;

  if v_status = 'scheduled' and (v_scheduled_opens_at is null or v_scheduled_closes_at is null) then
    raise exception 'EXAMINATION_ASSESSMENT_SCHEDULE_REQUIRED';
  end if;

  if v_scheduled_opens_at is not null and v_scheduled_closes_at is not null
    and v_scheduled_opens_at > v_scheduled_closes_at
  then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_SCHEDULE_WINDOW';
  end if;

  if v_passing_score is not null and v_passing_score < 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_PASSING_SCORE';
  end if;

  if v_question_pick_count is not null and v_question_pick_count <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_QUESTION_PICK_COUNT';
  end if;

  v_can_approve := public.has_tenant_permission(p_tenant_id, 'examinations.assessment.approve');

  if v_status = 'scheduled' then
    if v_existing.review_status = 'approved' then
      if v_can_approve then
        v_review_status := 'approved';
        v_review_notes := v_existing.review_notes;
      else
        v_status := 'draft';
        v_review_status := 'not_submitted';
        v_review_notes := null;
      end if;
    elsif v_can_approve then
      v_review_status := 'approved';
      v_review_notes := null;
    else
      raise exception 'EXAMINATION_ASSESSMENT_REVIEW_REQUIRED';
    end if;
  else
    if not v_can_approve and v_existing.review_status in ('approved', 'changes_requested') then
      v_review_status := 'not_submitted';
      v_review_notes := null;
    else
      v_review_status := v_existing.review_status;
      v_review_notes := v_existing.review_notes;
    end if;
  end if;

  update public.assessments
  set title = v_title,
      subject_id = v_subject_id,
      academic_level_id = v_academic_level_id,
      department_id = v_department_id,
      duration_minutes = v_duration_minutes,
      status = v_status,
      scheduled_opens_at = v_scheduled_opens_at,
      scheduled_closes_at = v_scheduled_closes_at,
      passing_score = v_passing_score,
      randomize_questions = v_randomize_questions,
      randomize_options = v_randomize_options,
      question_pick_count = v_question_pick_count,
      enable_proctoring = v_enable_proctoring,
      reveal_results_immediately = v_reveal_results_immediately,
      review_status = v_review_status,
      review_notes = v_review_notes
  where assessments.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.updated', 'assessment', p_id, 'success', 'server_action',
    jsonb_build_object(
      'title', v_existing.title, 'subject_id', v_existing.subject_id, 'academic_level_id', v_existing.academic_level_id,
      'department_id', v_existing.department_id, 'duration_minutes', v_existing.duration_minutes, 'status', v_existing.status,
      'scheduled_opens_at', v_existing.scheduled_opens_at, 'scheduled_closes_at', v_existing.scheduled_closes_at,
      'passing_score', v_existing.passing_score, 'randomize_questions', v_existing.randomize_questions,
      'randomize_options', v_existing.randomize_options, 'question_pick_count', v_existing.question_pick_count,
      'enable_proctoring', v_existing.enable_proctoring, 'reveal_results_immediately', v_existing.reveal_results_immediately,
      'review_status', v_existing.review_status
    ),
    jsonb_build_object(
      'title', v_title, 'subject_id', v_subject_id, 'academic_level_id', v_academic_level_id,
      'department_id', v_department_id, 'duration_minutes', v_duration_minutes, 'status', v_status,
      'scheduled_opens_at', v_scheduled_opens_at, 'scheduled_closes_at', v_scheduled_closes_at,
      'passing_score', v_passing_score, 'randomize_questions', v_randomize_questions,
      'randomize_options', v_randomize_options, 'question_pick_count', v_question_pick_count,
      'enable_proctoring', v_enable_proctoring, 'reveal_results_immediately', v_reveal_results_immediately,
      'review_status', v_review_status
    ),
    jsonb_build_object('description', 'Assessment was updated through the examinations RPC.')
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- get_own_assessment_session_result - session-key authenticated, exactly
-- like save_assessment_answer/send_assessment_session_heartbeat, so it
-- works identically for both access-code and authenticated entrants.
-- Returns ZERO ROWS (not a false-flag column) when the flag is off or the
-- session isn't submitted yet - the caller falls back to the existing
-- generic "results pending" message in that case.
--
-- score_so_far sums assessment_session_answers.score directly (ignoring
-- nulls) rather than reading assessment_sessions.total_score, which
-- recompute_assessment_session_grading deliberately nulls out whenever
-- grading_status isn't 'graded' (see that function's own header) - exactly
-- the case this feature needs to handle (a mix of auto-graded and still-
-- pending short-answer questions). max_possible_score is computed from
-- THIS participant's own assessment_session_questions snapshot (not the
-- full assessment question pool), matching question_pick_count's
-- per-participant-subset design (000070) and list_assessment_submissions_
-- for_grading's own established pattern for the same reason.
-- ---------------------------------------------------------------------------

create or replace function public.get_own_assessment_session_result(
  p_tenant_id uuid,
  p_session_key uuid
)
returns table (
  score_so_far numeric,
  max_possible_score numeric,
  fully_graded boolean,
  pending_question_count integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.assessment_sessions%rowtype;
  v_assessment public.assessments%rowtype;
begin
  select *
  into v_session
  from public.assessment_sessions s
  where s.tenant_id = p_tenant_id and s.session_key = p_session_key;

  if v_session.id is null then
    raise exception 'EXAMINATION_SESSION_NOT_FOUND';
  end if;

  if v_session.status <> 'submitted' then
    return;
  end if;

  select *
  into v_assessment
  from public.assessments a
  where a.id = v_session.assessment_id and a.tenant_id = p_tenant_id;

  if v_assessment.id is null or not v_assessment.reveal_results_immediately then
    return;
  end if;

  return query
  select
    coalesce((
      select sum(sa.score)
      from public.assessment_session_answers sa
      where sa.tenant_id = p_tenant_id and sa.session_id = v_session.id
    ), 0),
    coalesce((
      select sum(coalesce(aq.points_override, q.points))
      from public.assessment_session_questions ssq
      join public.assessment_questions aq on aq.id = ssq.assessment_question_id and aq.tenant_id = p_tenant_id
      join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
      where ssq.tenant_id = p_tenant_id and ssq.session_id = v_session.id
    ), 0),
    v_session.grading_status = 'graded',
    (
      select count(*)::integer
      from public.assessment_session_answers sa
      where sa.tenant_id = p_tenant_id and sa.session_id = v_session.id and sa.score is null
    );
end;
$$;

revoke all on function public.get_own_assessment_session_result(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_own_assessment_session_result(uuid, uuid) to service_role;
