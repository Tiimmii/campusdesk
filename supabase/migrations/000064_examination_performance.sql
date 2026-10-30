-- S11-6 (Epic 7, Story 7.6): Track basic assessment performance.
--
-- Sixth and final Epic 7 story. Purely a read-only reporting layer over
-- data 7.2/7.3/7.4/7.5 already produce - no new column, no new table, no
-- mutation of any kind, so no audit event either (matches every other
-- read-only RPC in this domain: get_assessment_total_points,
-- list_assessment_submissions_for_grading, get_published_assessment_result -
-- none of them audit a read).
--
-- No new permission - reuses examinations.assessment.read (000060),
-- already granted to teacher/hod/school_administrator, the exact three
-- roles this story's AC names. Unlike .grade (000062, a write capability)
-- or .publish (000063, a deliberately narrower approval gate), viewing a
-- performance summary is just another read over the same domain .read
-- already governs - a fourth examinations.assessment.* permission here
-- would be pure proliferation with no behavioral difference.
--
-- One overview RPC, not four separate "by assessment/student/class/
-- department" RPCs - AC1 lists four breakdown dimensions, but "by class"/
-- "by department" are client-side filters over one per-assessment dataset,
-- and "by student" is NOT rebuilt here at all: list_assessment_submissions_
-- for_grading (000062) already is the per-student breakdown for a given
-- assessment - the UI links into that existing page instead of duplicating
-- it.
--
-- This RPC is security definer and therefore bypasses RLS - the
-- has_assessment_scope filter from assessments_select_permitted (000060's
-- own RLS policy) is replicated explicitly in the WHERE clause below,
-- since nothing else would enforce it for a list spanning many assessments.
-- This is the literal mechanism satisfying AC2's "department-level scope
-- is enforced" for a HOD.

create or replace function public.get_assessment_performance_overview(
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
  pass_rate numeric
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
    -- Percentage, not raw average_score, is the comparable metric across
    -- assessments with different point totals (Resolved Decision 4).
    case
      when points.total_points > 0 and stats.average_score is not null
        then round(stats.average_score / points.total_points * 100, 1)
      else null
    end,
    -- Only meaningful when the assessment actually declares a passing
    -- score and at least one session has been graded.
    case
      when a.passing_score is not null and coalesce(stats.graded_count, 0) > 0
        then round(stats.pass_count::numeric / stats.graded_count * 100, 1)
      else null
    end
  from public.assessments a
  join public.subjects sub on sub.id = a.subject_id and sub.tenant_id = p_tenant_id
  left join public.academic_levels al on al.id = a.academic_level_id and al.tenant_id = p_tenant_id
  left join public.departments dept on dept.id = a.department_id and dept.tenant_id = p_tenant_id
  left join lateral (
    select
      count(*) filter (where s.status = 'submitted') as submitted_count,
      count(*) filter (where s.status = 'submitted' and s.grading_status = 'graded') as graded_count,
      -- Computed over graded submissions regardless of publication state
      -- (Resolved Decision 3) - publication gates what a STUDENT sees
      -- (000063), never what staff can see; requiring publication here
      -- would hide exactly the assessments a teacher most needs to check
      -- on mid-grading.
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
    -- Mirrors the total-points join shape of 000060's own points-total
    -- helper rather than calling that helper directly - it gates on
    -- examinations.assessment.read itself, which would be redundant
    -- self-gating here (this RPC already resolved its own .read-holding
    -- actor above).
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
