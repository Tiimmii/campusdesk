-- ---------------------------------------------------------------------------
-- User request: filter the Grade submissions queue by student/class/
-- department (search too), mirroring the search + Class/Department filter
-- already built for the Manage Sessions (ICT support) sheet (000083).
-- list_assessment_submissions_for_grading currently returns only
-- student_name - nothing to filter by class/department against. Adding
-- academic_level_id/name and department_id/name, joined from students/
-- academic_levels/departments exactly like 000083's own two RPCs.
--
-- RETURNS TABLE column-list changes are rejected by `create or replace`
-- (established gotcha - see 000083's own header) - dropped and recreated,
-- body otherwise unchanged from its current live definition.
-- ---------------------------------------------------------------------------

drop function if exists public.list_assessment_submissions_for_grading(uuid, text, uuid);

create function public.list_assessment_submissions_for_grading(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid
)
returns table (
  session_id uuid,
  student_id uuid,
  student_name text,
  academic_level_id uuid,
  academic_level_name text,
  department_id uuid,
  department_name text,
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
#variable_conflict use_column
declare
  v_actor record;
  v_assessment public.assessments%rowtype;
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

  return query
  select
    s.id,
    s.student_id,
    trim(concat_ws(' ', st.first_name, st.last_name)),
    st.academic_level_id, al.name,
    st.department_id, dept.name,
    s.entry_method,
    s.submitted_at,
    s.grading_status,
    s.total_score,
    (
      select coalesce(sum(coalesce(aq.points_override, q.points)), 0)
      from public.assessment_session_questions ssq
      join public.assessment_questions aq on aq.id = ssq.assessment_question_id and aq.tenant_id = p_tenant_id
      join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
      where ssq.tenant_id = p_tenant_id and ssq.session_id = s.id
    ),
    (
      select count(*)::integer
      from public.assessment_session_answers sa
      where sa.tenant_id = p_tenant_id and sa.session_id = s.id
    ),
    (
      select count(*)::integer
      from public.assessment_session_questions ssq
      where ssq.tenant_id = p_tenant_id and ssq.session_id = s.id
    )
  from public.assessment_sessions s
  join public.students st on st.id = s.student_id and st.tenant_id = p_tenant_id
  left join public.academic_levels al on al.id = st.academic_level_id
  left join public.departments dept on dept.id = st.department_id
  where s.tenant_id = p_tenant_id
    and s.assessment_id = p_assessment_id
    and s.status = 'submitted'
    and s.superseded_at is null
  order by s.submitted_at asc nulls last;
end;
$$;

revoke all on function public.list_assessment_submissions_for_grading(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.list_assessment_submissions_for_grading(uuid, text, uuid) to authenticated;
