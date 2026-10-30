-- Code-review fix for 000104's count_assessment_sessions_needing_grading:
-- it reused has_student_scope (records domain), whose "unrestricted"
-- branch requires holding records.student.manage - an unrelated Records
-- permission Teacher/HOD do not hold by default. For a school-wide
-- assessment (academic_level_id and department_id both null), this meant
-- the RPC silently undercounted for every Teacher/HOD without that grant,
-- contradicting Resolved Decision 7's claim that the reuse "mechanically
-- only compares" the scope shape.
--
-- The correct, already-established precedent (000060) is
-- has_assessment_scope, whose "unrestricted" branch requires
-- examinations.assessment.manage - which school_administrator, hod, and
-- teacher all hold (000060/000062 seed grants) - exactly mirroring how
-- every other grading RPC in 000062 pairs
-- resolve_examination_actor(..., 'examinations.assessment.grade') with
-- has_assessment_scope(...), not has_student_scope.
create or replace function public.count_assessment_sessions_needing_grading(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_count integer;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.grade');

  select count(*)
  into v_count
  from public.assessment_sessions s
  join public.assessments a on a.id = s.assessment_id
  where s.tenant_id = p_tenant_id
    and s.status = 'submitted'
    and s.grading_status <> 'graded'
    and public.has_assessment_scope(p_tenant_id, a.academic_level_id, a.department_id);

  return v_count;
end;
$$;
