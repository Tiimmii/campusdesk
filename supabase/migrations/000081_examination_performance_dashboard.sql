-- Examinations dashboard: extends get_assessment_performance_overview
-- (000064, Story 7.6) with the 3 fields a role-scoped dashboard needs that
-- the existing table view never did: created_by_profile_id and a display
-- name (for the new HOD/School-Administrator "per-teacher" breakdown -
-- 000079 added created_by_profile_id, this is the first feature to read
-- it back out), and review_status (for a "pending review" KPI tile).
--
-- Deliberately still one query, not a new RPC - has_assessment_scope
-- already does exactly the row-filtering this dashboard needs: an HOD's
-- own department-restricted scope naturally limits them to "their
-- department's teachers," while a School Administrator's typically
-- unrestricted scope naturally gives the "holistic, everyone" view - no
-- new staff-hierarchy concept needed, this falls out of the existing
-- scope system for free. All rollups (status breakdown, pass rate,
-- per-teacher grouping) are computed client-side over this same row set,
-- mirroring finance-dashboard.tsx's own established
-- `summary.balanceSummary.reduce(...)` pattern rather than adding new
-- aggregate SQL.
--
-- This is a RETURNS TABLE column-list change, not just a body change -
-- confirmed live (scratch pg_temp function test) that `create or replace
-- function` rejects this with "cannot change return type of existing
-- function" even though the input arguments are unchanged - a second,
-- distinct gotcha alongside the already-known arg-count/overload one.
-- Must drop first.

drop function if exists public.get_assessment_performance_overview(uuid, text);

create function public.get_assessment_performance_overview(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  assessment_id uuid,
  assessment_title text,
  subject_name text,
  academic_level_name text,
  department_name text,
  status text,
  published boolean,
  submitted_count integer,
  graded_count integer,
  average_score numeric,
  max_possible_score numeric,
  average_percentage numeric,
  pass_rate numeric,
  review_status text,
  created_by_profile_id uuid,
  created_by_display_name text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.read');

  return query
  select
    a.id,
    a.title,
    sub.name,
    al.name,
    dept.name,
    a.status,
    a.results_published_at is not null,
    coalesce(stats.submitted_count, 0)::integer,
    coalesce(stats.graded_count, 0)::integer,
    stats.average_score,
    coalesce(points.total_points, 0),
    case
      when points.total_points > 0 and stats.average_score is not null
        then round(stats.average_score / points.total_points * 100, 1)
      else null
    end,
    case
      when a.passing_score is not null and coalesce(stats.graded_count, 0) > 0
        then round(stats.pass_count::numeric / stats.graded_count * 100, 1)
      else null
    end,
    a.review_status,
    a.created_by_profile_id,
    creator.display_name
  from public.assessments a
  join public.subjects sub on sub.id = a.subject_id and sub.tenant_id = p_tenant_id
  left join public.academic_levels al on al.id = a.academic_level_id and al.tenant_id = p_tenant_id
  left join public.departments dept on dept.id = a.department_id and dept.tenant_id = p_tenant_id
  left join public.user_profiles creator on creator.id = a.created_by_profile_id
  left join lateral (
    select
      count(*) filter (where s.status = 'submitted') as submitted_count,
      count(*) filter (where s.status = 'submitted' and s.grading_status = 'graded') as graded_count,
      avg(s.total_score) filter (where s.status = 'submitted' and s.grading_status = 'graded') as average_score,
      count(*) filter (
        where s.status = 'submitted'
          and s.grading_status = 'graded'
          and a.passing_score is not null
          and s.total_score >= a.passing_score
      ) as pass_count
    from public.assessment_sessions s
    where s.tenant_id = p_tenant_id and s.assessment_id = a.id
  ) stats on true
  left join lateral (
    select coalesce(sum(coalesce(aq.points_override, q.points)), 0) as total_points
    from public.assessment_questions aq
    join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
    where aq.tenant_id = p_tenant_id and aq.assessment_id = a.id
  ) points on true
  where a.tenant_id = p_tenant_id
    and public.has_assessment_scope(p_tenant_id, a.academic_level_id, a.department_id)
  order by a.created_at desc;
end;
$$;

revoke all on function public.get_assessment_performance_overview(uuid, text) from public, anon, authenticated;
grant execute on function public.get_assessment_performance_overview(uuid, text) to authenticated;
