-- Story 9.4: two small, tenant-wide count RPCs for the Teacher and ICT
-- Administrator dashboards. Neither was assumed at story-creation time to
-- need new backend work, but investigation during implementation found:
-- - list_assessment_sessions_for_support (000061) is per-ASSESSMENT, not
--   tenant-wide, and returns full rows with no "needs support" filter (that
--   judgment is left to the caller) - not reusable as-is for a dashboard
--   count.
-- - No tenant-wide "assessments needing grading" aggregate exists anywhere
--   (grading-queue-table.tsx is per-assessment only), confirmed at story
--   creation time.
-- Both RPCs reuse resolve_examination_actor (000059) for the exact same
-- actor-resolution + permission-check pattern every other Examinations RPC
-- already uses - not a new authorization mechanism.

-- ---------------------------------------------------------------------------
-- count_assessment_sessions_needing_grading - Teacher dashboard.
-- Scope-filtered via has_student_scope(tenant_id, a.academic_level_id,
-- a.department_id) reused as-is (000018) - mechanically it only ever
-- compares a membership's academicLevelIds/departmentIds against a
-- nullable (academic_level_id, department_id) pair, exactly assessments'
-- own shape, despite its student-specific name. Writing a second,
-- near-identical scope-comparison function would duplicate ~40 lines of
-- already-hardened logic for no real difference.
-- ---------------------------------------------------------------------------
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
    and public.has_student_scope(p_tenant_id, a.academic_level_id, a.department_id);

  return v_count;
end;
$$;

revoke all on function public.count_assessment_sessions_needing_grading(uuid, text) from public, anon, authenticated;
grant execute on function public.count_assessment_sessions_needing_grading(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- count_assessment_sessions_needing_recovery - ICT Administrator dashboard.
-- "Needs recovery" mirrors the same stuck-session signal ICT's own
-- force_submit_assessment_session (000061) exists to resolve: an
-- in_progress session past its own expected_ends_at. Not scope-filtered -
-- ICT Administrator is confirmed unrestricted (broad .read grants, no
-- academicLevelIds/departmentIds concept applied to this role anywhere
-- else in the codebase).
-- ---------------------------------------------------------------------------
create or replace function public.count_assessment_sessions_needing_recovery(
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
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment_session.support');

  return (
    select count(*)
    from public.assessment_sessions s
    where s.tenant_id = p_tenant_id
      and s.status = 'in_progress'
      and s.expected_ends_at is not null
      and s.expected_ends_at < now()
  );
end;
$$;

revoke all on function public.count_assessment_sessions_needing_recovery(uuid, text) from public, anon, authenticated;
grant execute on function public.count_assessment_sessions_needing_recovery(uuid, text) to authenticated;
