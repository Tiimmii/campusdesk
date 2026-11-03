-- Rework phase 1 (Today): the desk needs "what is waiting to be marked",
-- grouped per assessment, not just the single total that
-- count_assessment_sessions_needing_grading returns. Same actor gate and the
-- same scope rule as that count, so the two can never disagree.

create or replace function public.list_desk_marking_queue(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  assessment_id uuid,
  assessment_title text,
  waiting_count integer,
  oldest_submitted_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
begin
  select * into v_actor
  from public.resolve_examination_actor(
    p_tenant_id,
    p_tenant_slug,
    'examinations.assessment.grade'
  );

  return query
  select
    a.id,
    a.title,
    count(*)::integer,
    min(s.submitted_at)
  from public.assessment_sessions s
  join public.assessments a on a.id = s.assessment_id
  where s.tenant_id = p_tenant_id
    and s.status = 'submitted'
    and s.grading_status <> 'graded'
    and public.has_assessment_scope(
      p_tenant_id,
      a.academic_level_id,
      a.department_id
    )
  group by a.id, a.title
  order by min(s.submitted_at) asc nulls last;
end;
$$;

revoke all on function public.list_desk_marking_queue(uuid, text)
  from public, anon;
grant execute on function public.list_desk_marking_queue(uuid, text)
  to authenticated;
