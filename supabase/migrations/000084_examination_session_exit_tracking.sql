-- ---------------------------------------------------------------------------
-- User feedback: the new "Exit without submitting" button (client-only
-- navigation) left ICT/School Admin with no way to tell a student had
-- deliberately left mid-exam versus just being idle - the support sheet
-- only ever showed last_seen_at, which a still-open, still-heartbeating tab
-- would keep advancing regardless. exited_at is a plain "last voluntary
-- exit" marker, set by the client the moment the student confirms exiting.
-- No clearing logic is needed: last_seen_at already keeps advancing via the
-- existing 60s heartbeat once the student reopens the exam and the runtime
-- remounts, so comparing exited_at to last_seen_at tells support staff
-- whether the student has been back since they left.
-- ---------------------------------------------------------------------------

alter table public.assessment_sessions
  add column exited_at timestamptz;

-- Mirrors send_assessment_session_heartbeat exactly (Resolved Decision 13's
-- shape) - session-key authenticated, only while in_progress, one column
-- write, no side effects beyond the timestamp itself.
create or replace function public.record_assessment_session_exit(
  p_tenant_id uuid,
  p_session_key uuid
)
returns table (status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_status text;
begin
  update public.assessment_sessions
  set exited_at = now()
  where tenant_id = p_tenant_id and session_key = p_session_key and status = 'in_progress'
  returning id, status into v_id, v_status;

  if v_id is null then
    select s.id, s.status into v_id, v_status
    from public.assessment_sessions s
    where s.tenant_id = p_tenant_id and s.session_key = p_session_key;

    if v_id is null then
      raise exception 'EXAMINATION_SESSION_NOT_FOUND';
    end if;
  end if;

  return query select v_status;
end;
$$;

revoke all on function public.record_assessment_session_exit(uuid, uuid) from public, anon, authenticated;
grant execute on function public.record_assessment_session_exit(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Surface exited_at on both ICT-support RPCs (same RETURNS TABLE
-- column-list-change reasoning as 000083/000081 - drop before recreate).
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
  exited_at timestamptz,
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
    s.entry_method, s.status, s.started_at, s.submitted_at, s.last_seen_at, s.exited_at, s.expected_ends_at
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
  exited_at timestamptz,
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
    s.entry_method, s.status, s.started_at, s.submitted_at, s.last_seen_at, s.exited_at, s.expected_ends_at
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
