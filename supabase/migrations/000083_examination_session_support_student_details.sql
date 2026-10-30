-- ---------------------------------------------------------------------------
-- User feedback: the "Manage sessions" (ICT support) sheet listed sessions
-- with no student name at all - just a status badge and timestamps. There
-- was no way to tell WHICH student a given session belonged to, which also
-- made a "search by student" request impossible to build (nothing to search
-- against). This migration adds student_name/academic_level_name/
-- department_name to both support RPCs, joined from students/academic_levels
-- /departments - still answer-content-free (Resolved Decision: this surface
-- never exposes question/answer data), just enough identity to find the
-- right session.
--
-- RETURNS TABLE column-list changes are rejected by `create or replace`
-- (confirmed empirically earlier this session via a scratch pg_temp
-- function test: "cannot change return type of existing function") - both
-- functions are dropped and recreated, body-only changes otherwise.
-- ---------------------------------------------------------------------------

drop function if exists public.get_assessment_session_support_view(uuid, text, uuid);

create function public.get_assessment_session_support_view(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_session_id uuid
)
returns table (
  id uuid,
  assessment_id uuid,
  student_id uuid,
  student_name text,
  academic_level_id uuid,
  academic_level_name text,
  department_id uuid,
  department_name text,
  entry_method text,
  status text,
  started_at timestamptz,
  submitted_at timestamptz,
  last_seen_at timestamptz,
  expected_ends_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment_session.support');

  return query
  select
    s.id, s.assessment_id, s.student_id,
    st.first_name || ' ' || st.last_name,
    st.academic_level_id, al.name,
    st.department_id, dept.name,
    s.entry_method, s.status, s.started_at, s.submitted_at, s.last_seen_at, s.expected_ends_at
  from public.assessment_sessions s
  join public.students st on st.id = s.student_id
  left join public.academic_levels al on al.id = st.academic_level_id
  left join public.departments dept on dept.id = st.department_id
  where s.id = p_session_id and s.tenant_id = p_tenant_id;
end;
$$;

revoke all on function public.get_assessment_session_support_view(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.get_assessment_session_support_view(uuid, text, uuid) to authenticated;

drop function if exists public.list_assessment_sessions_for_support(uuid, text, uuid);

create function public.list_assessment_sessions_for_support(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid
)
returns table (
  id uuid,
  assessment_id uuid,
  student_id uuid,
  student_name text,
  academic_level_id uuid,
  academic_level_name text,
  department_id uuid,
  department_name text,
  entry_method text,
  status text,
  started_at timestamptz,
  submitted_at timestamptz,
  last_seen_at timestamptz,
  expected_ends_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment_session.support');

  return query
  select
    s.id, s.assessment_id, s.student_id,
    st.first_name || ' ' || st.last_name,
    st.academic_level_id, al.name,
    st.department_id, dept.name,
    s.entry_method, s.status, s.started_at, s.submitted_at, s.last_seen_at, s.expected_ends_at
  from public.assessment_sessions s
  join public.students st on st.id = s.student_id
  left join public.academic_levels al on al.id = st.academic_level_id
  left join public.departments dept on dept.id = st.department_id
  where s.tenant_id = p_tenant_id and s.assessment_id = p_assessment_id
  order by s.started_at desc nulls last;
end;
$$;

revoke all on function public.list_assessment_sessions_for_support(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.list_assessment_sessions_for_support(uuid, text, uuid) to authenticated;
