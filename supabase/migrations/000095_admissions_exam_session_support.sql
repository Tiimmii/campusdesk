-- ---------------------------------------------------------------------------
-- Admissions <-> Examinations integration follow-up: session support/
-- recovery for admissions exams. User asked directly "where do I manage
-- sessions for an admission assessment" - the answer was "nowhere, that
-- was never built." Mirrors the Examinations "Manage Sessions" pair
-- (list_assessment_sessions_for_support / force_submit_assessment_session,
-- 000061/000083) exactly, minus academic_level/department (prospects have
-- neither) and entry_method (admissions_exam_sessions has no such column -
-- access code is the only entry path, see 000092's own header).
--
-- Single admissions.exam.manage permission gates this, not a separate
-- ".support" tier like Examinations has - Admissions doesn't have an
-- ICT-support role distinct from the officer/admin who already manages
-- everything else in this domain.
-- ---------------------------------------------------------------------------

create function public.list_admissions_exam_sessions_for_support(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_admissions_exam_id uuid
)
returns table (
  id uuid,
  admissions_exam_id uuid,
  prospect_id uuid,
  prospect_name text,
  status text,
  started_at timestamptz,
  submitted_at timestamptz,
  last_seen_at timestamptz,
  exited_at timestamptz,
  expected_ends_at timestamptz,
  attempt_number integer,
  superseded_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  return query
  select
    s.id, s.admissions_exam_id, s.prospect_id,
    trim(concat_ws(' ', pr.first_name, pr.last_name)),
    s.status, s.started_at, s.submitted_at, s.last_seen_at, s.exited_at, s.expected_ends_at,
    s.attempt_number, s.superseded_at
  from public.admissions_exam_sessions s
  join public.prospects pr on pr.id = s.prospect_id and pr.tenant_id = p_tenant_id
  where s.tenant_id = p_tenant_id and s.admissions_exam_id = p_admissions_exam_id
  order by s.prospect_id, s.attempt_number desc;
end;
$$;

revoke all on function public.list_admissions_exam_sessions_for_support(uuid, text, uuid) from public, anon;
grant execute on function public.list_admissions_exam_sessions_for_support(uuid, text, uuid) to authenticated;

create function public.force_submit_admissions_exam_session(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_session_id uuid
)
returns table (id uuid, status text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_session public.admissions_exam_sessions%rowtype;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  select *
  into v_session
  from public.admissions_exam_sessions s
  where s.id = p_session_id and s.tenant_id = p_tenant_id
  for update;

  if v_session.id is null then
    raise exception 'ADMISSIONS_EXAM_SESSION_NOT_FOUND';
  end if;
  if v_session.status = 'submitted' then
    raise exception 'ADMISSIONS_EXAM_SESSION_ALREADY_SUBMITTED';
  end if;
  if v_session.status not in ('in_progress', 'expired') then
    raise exception 'ADMISSIONS_EXAM_SESSION_NOT_IN_PROGRESS';
  end if;

  update public.admissions_exam_sessions
  set status = 'submitted', submitted_at = now()
  where id = v_session.id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions.exam_session.force_submitted', 'admissions_exam_session', v_session.id, 'success', 'server_action',
    jsonb_build_object('status', v_session.status),
    jsonb_build_object('status', 'submitted'),
    jsonb_build_object('description', 'Admissions exam session was force-submitted through the admissions RPC.', 'prospect_id', v_session.prospect_id)
  );

  return query select v_session.id, 'submitted'::text;
end;
$$;

revoke all on function public.force_submit_admissions_exam_session(uuid, text, uuid) from public, anon;
grant execute on function public.force_submit_admissions_exam_session(uuid, text, uuid) to authenticated;
