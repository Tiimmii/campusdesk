-- Admissions <-> Examinations integration: post-submission confirmation fix.
--
-- User report: a prospect who submitted their admissions exam then
-- reloaded/revisited the entry URL landed back on the bare access-code
-- entry form (looking like a login prompt) instead of a "submitted"
-- confirmation. Root cause was entirely in application code (see
-- exam-session-actions.ts's submitAdmissionsExamSession/
-- submitAssessmentSession - both proactively cleared the participant's
-- httpOnly session cookie right after a successful submit, even though the
-- entry page for both domains already special-cases "render the runtime for
-- ANY resolvable status, including submitted" specifically for this
-- reload/revisit case - it just never had a cookie left to resolve against).
-- No schema/RPC change was needed to fix that half.
--
-- This migration adds the other half the user asked for: "The confirmation
-- page could show the student result if it was toggled earlier like we
-- discussed" - admissions_exams.reveal_results_immediately (000091) has had
-- no backing RPC until now, mirroring get_own_assessment_session_result
-- (000086) exactly, adapted to the parallel admissions_exam_* tables.

create or replace function public.get_own_admissions_exam_session_result(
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
  v_session public.admissions_exam_sessions%rowtype;
  v_exam public.admissions_exams%rowtype;
begin
  select *
  into v_session
  from public.admissions_exam_sessions s
  where s.tenant_id = p_tenant_id and s.session_key = p_session_key;

  if v_session.id is null then
    raise exception 'ADMISSIONS_EXAM_SESSION_NOT_FOUND';
  end if;

  if v_session.status <> 'submitted' then
    return;
  end if;

  select *
  into v_exam
  from public.admissions_exams e
  where e.id = v_session.admissions_exam_id and e.tenant_id = p_tenant_id;

  if v_exam.id is null or not v_exam.reveal_results_immediately then
    return;
  end if;

  return query
  select
    coalesce((
      select sum(sa.score)
      from public.admissions_exam_session_answers sa
      where sa.tenant_id = p_tenant_id and sa.session_id = v_session.id
    ), 0),
    coalesce((
      select sum(coalesce(aeq.points_override, q.points))
      from public.admissions_exam_session_questions ssq
      join public.admissions_exam_questions aeq on aeq.id = ssq.admissions_exam_question_id and aeq.tenant_id = p_tenant_id
      join public.questions q on q.id = aeq.question_id and q.tenant_id = p_tenant_id
      where ssq.tenant_id = p_tenant_id and ssq.session_id = v_session.id
    ), 0),
    v_session.grading_status = 'graded',
    (
      select count(*)::integer
      from public.admissions_exam_session_answers sa
      where sa.tenant_id = p_tenant_id and sa.session_id = v_session.id and sa.score is null
    );
end;
$$;

revoke all on function public.get_own_admissions_exam_session_result(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_own_admissions_exam_session_result(uuid, uuid) to service_role;
