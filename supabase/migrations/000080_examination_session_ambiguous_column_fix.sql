-- Bug fix: "column reference \"id\" is ambiguous" when a student submits an
-- assessment. The same class of bug as remove_assessment_question's
-- earlier "id is ambiguous" regression and generate_assessment_access_
-- codes's "student_id is ambiguous" fix (000078): `returns table (id uuid,
-- ...)` (or `..., status text`) implicitly declares PL/pgSQL variables
-- named after each OUT column, and a bare (unqualified) reference to that
-- same name inside a WHERE/SET clause is ambiguous between the variable
-- and the table column.
--
-- Found submit_assessment_session broken live (reported), then swept
-- every sibling session RPC in this same file by hand and found three
-- more with the identical, previously-undetected shape - none of these
-- had ever been exercised end-to-end before now:
--   - submit_assessment_session: `where id = v_session.id` (id is an OUT
--     column)
--   - send_assessment_session_heartbeat: `where ... and status =
--     'in_progress' ... returning id, status` (both id and status are OUT
--     columns)
--   - force_submit_assessment_session: `where id = v_session.id` (id is
--     an OUT column) - the ICT-support recovery twin of
--     submit_assessment_session, same bug
--   - advance_assessment_status: `where id = p_assessment_id ... and
--     status = p_expected_status` (both id and status are OUT columns) -
--     this is the RPC the automated scheduled-status-transition Inngest
--     workflow calls, so every assessment's scheduled->active->completed
--     transition has been silently broken too
--
-- Fixed by adding #variable_conflict use_column to all four - same fix,
-- same reasoning, applied consistently. Same-signature `create or
-- replace` for every one of these, no drop needed - only the pragma is
-- added, nothing else changes.

create or replace function public.submit_assessment_session(
  p_tenant_id uuid,
  p_session_key uuid
)
returns table (id uuid, status text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_session public.assessment_sessions%rowtype;
  v_module_id uuid;
begin
  select *
  into v_session
  from public.assessment_sessions s
  where s.tenant_id = p_tenant_id and s.session_key = p_session_key
  for update;

  if v_session.id is null then
    raise exception 'EXAMINATION_SESSION_NOT_FOUND';
  end if;
  if v_session.status = 'submitted' then
    raise exception 'EXAMINATION_SESSION_ALREADY_SUBMITTED';
  end if;
  if v_session.status <> 'in_progress' then
    raise exception 'EXAMINATION_SESSION_NOT_IN_PROGRESS';
  end if;
  if v_session.expected_ends_at is not null and now() > v_session.expected_ends_at + interval '30 seconds' then
    raise exception 'EXAMINATION_SESSION_TIME_EXPIRED';
  end if;

  update public.assessment_sessions
  set status = 'submitted', submitted_at = now()
  where id = v_session.id;

  select mo.id into v_module_id from public.modules mo where mo.slug = 'examinations';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, null, null, null, v_module_id,
    'examinations.assessment_session.submitted', 'assessment_session', v_session.id, 'success', 'server_action',
    jsonb_build_object('status', v_session.status),
    jsonb_build_object('status', 'submitted'),
    jsonb_build_object('description', 'Assessment session was submitted through the examinations RPC.', 'student_id', v_session.student_id, 'entry_method', v_session.entry_method)
  );

  return query select v_session.id, 'submitted'::text;
end;
$$;

create or replace function public.send_assessment_session_heartbeat(
  p_tenant_id uuid,
  p_session_key uuid
)
returns table (status text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_id uuid;
  v_status text;
begin
  update public.assessment_sessions
  set last_seen_at = now()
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

create or replace function public.force_submit_assessment_session(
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
  v_session public.assessment_sessions%rowtype;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment_session.support');

  select *
  into v_session
  from public.assessment_sessions s
  where s.id = p_session_id and s.tenant_id = p_tenant_id
  for update;

  if v_session.id is null then
    raise exception 'EXAMINATION_SESSION_NOT_FOUND';
  end if;
  if v_session.status = 'submitted' then
    raise exception 'EXAMINATION_SESSION_ALREADY_SUBMITTED';
  end if;
  if v_session.status not in ('in_progress', 'expired') then
    raise exception 'EXAMINATION_SESSION_NOT_IN_PROGRESS';
  end if;

  update public.assessment_sessions
  set status = 'submitted', submitted_at = now()
  where id = v_session.id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment_session.force_submitted', 'assessment_session', v_session.id, 'success', 'server_action',
    jsonb_build_object('status', v_session.status),
    jsonb_build_object('status', 'submitted'),
    jsonb_build_object('description', 'Assessment session was force-submitted by ICT support recovery.', 'student_id', v_session.student_id, 'entry_method', v_session.entry_method)
  );

  return query select v_session.id, 'submitted'::text;
end;
$$;

create or replace function public.advance_assessment_status(
  p_tenant_id uuid,
  p_assessment_id uuid,
  p_expected_status text,
  p_next_status text
)
returns table (id uuid, status text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_id uuid;
  v_status text;
  v_module_id uuid;
begin
  update public.assessments
  set status = p_next_status
  where id = p_assessment_id
    and tenant_id = p_tenant_id
    and status = p_expected_status
  returning assessments.id, assessments.status into v_id, v_status;

  if v_id is not null then
    select mo.id into v_module_id from public.modules mo where mo.slug = 'examinations';

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, previous_values, new_values, data
    )
    values (
      p_tenant_id, null, null, null, v_module_id,
      'examinations.assessment.status_advanced', 'assessment', v_id, 'success', 'server_action',
      jsonb_build_object('status', p_expected_status),
      jsonb_build_object('status', v_status),
      jsonb_build_object('description', 'Assessment status was advanced by the scheduled status-transition workflow.')
    );
  end if;

  return query select v_id, v_status;
end;
$$;
