-- Live feedback: schools sometimes need an assessment sat under controlled
-- conditions (e.g. an ICT lab) regardless of whether the student has their
-- own login account - access codes + PIN already support this (000076
-- deliberately allows issuing a code to a student WITH an account too), but
-- there was no way to REQUIRE it. A student who knew (or guessed) an
-- assessment's id could always start it themselves via the authenticated
-- dashboard path, bypassing the controlled-sitting intent entirely.
--
-- Adds assessments.access_code_only (default false, fully backward
-- compatible - every existing assessment keeps working exactly as before).
-- When true:
--   - list_student_open_assessments excludes it, so it never appears on a
--     logged-in student's own "assessments I can take" list.
--   - start_assessment_session rejects it outright (not just a list-hiding
--     UX nicety - this is the actual enforcement point, since a student
--     could otherwise call the RPC directly with a known assessment id).
--   - redeem_assessment_access_code is completely unaffected - this is
--     still the only, and now the ONLY, way in.
--
-- Deliberate scope boundary: published RESULTS visibility is untouched.
-- list_published_assessment_results/get_published_assessment_result still
-- show a completed access-code-only sitting on the student's own dashboard
-- once staff publish results, if that student happens to have a real
-- account - the assessment's results still belong to them regardless of
-- how it was taken, and staff already control if/when publication happens
-- as a separate, deliberate action. Flagging this explicitly as a product
-- decision that can be reversed later if the intent was actually "hide
-- this from the dashboard entirely, forever."

alter table public.assessments
add column access_code_only boolean not null default false;

-- ---------------------------------------------------------------------------
-- create_assessment / update_assessment - unchanged signatures, only the
-- body gains access_code_only parsing + persistence + audit trail.
-- ---------------------------------------------------------------------------

create or replace function public.create_assessment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_title text := nullif(trim(p_payload->>'title'), '');
  v_subject_id uuid := (p_payload->>'subject_id')::uuid;
  v_academic_level_id uuid := nullif(p_payload->>'academic_level_id', '')::uuid;
  v_department_id uuid := nullif(p_payload->>'department_id', '')::uuid;
  v_duration_minutes integer := (p_payload->>'duration_minutes')::integer;
  v_status text := coalesce(p_payload->>'status', 'draft');
  v_scheduled_opens_at timestamptz := nullif(p_payload->>'scheduled_opens_at', '')::timestamptz;
  v_scheduled_closes_at timestamptz := nullif(p_payload->>'scheduled_closes_at', '')::timestamptz;
  v_passing_score numeric := nullif(p_payload->>'passing_score', '')::numeric;
  v_randomize_questions boolean := coalesce((p_payload->>'randomize_questions')::boolean, false);
  v_randomize_options boolean := coalesce((p_payload->>'randomize_options')::boolean, false);
  v_question_pick_count integer := nullif(p_payload->>'question_pick_count', '')::integer;
  v_enable_proctoring boolean := coalesce((p_payload->>'enable_proctoring')::boolean, false);
  v_reveal_results_immediately boolean := coalesce((p_payload->>'reveal_results_immediately')::boolean, false);
  v_access_code_only boolean := coalesce((p_payload->>'access_code_only')::boolean, false);
  v_can_approve boolean;
  v_review_status text := 'not_submitted';
  v_id uuid;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  if v_title is null then
    raise exception 'EXAMINATION_ASSESSMENT_TITLE_REQUIRED';
  end if;

  if v_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = v_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_SUBJECT';
  end if;

  if v_academic_level_id is not null and not exists (
    select 1 from public.academic_levels al where al.id = v_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_ACADEMIC_LEVEL';
  end if;

  if v_department_id is not null and not exists (
    select 1 from public.departments d where d.id = v_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_DEPARTMENT';
  end if;

  if not public.has_assessment_scope(p_tenant_id, v_academic_level_id, v_department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if v_duration_minutes is null or v_duration_minutes <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_DURATION';
  end if;

  if v_status is null or v_status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_STATUS';
  end if;

  if v_status = 'scheduled' and (v_scheduled_opens_at is null or v_scheduled_closes_at is null) then
    raise exception 'EXAMINATION_ASSESSMENT_SCHEDULE_REQUIRED';
  end if;

  if v_scheduled_opens_at is not null and v_scheduled_closes_at is not null
    and v_scheduled_opens_at > v_scheduled_closes_at
  then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_SCHEDULE_WINDOW';
  end if;

  if v_passing_score is not null and v_passing_score < 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_PASSING_SCORE';
  end if;

  if v_question_pick_count is not null and v_question_pick_count <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_QUESTION_PICK_COUNT';
  end if;

  v_can_approve := public.has_tenant_permission(p_tenant_id, 'examinations.assessment.approve');

  if v_status = 'scheduled' then
    if not v_can_approve then
      raise exception 'EXAMINATION_ASSESSMENT_REVIEW_REQUIRED';
    end if;
    v_review_status := 'approved';
  end if;

  insert into public.assessments (
    tenant_id, title, subject_id, academic_level_id, department_id,
    duration_minutes, status, scheduled_opens_at, scheduled_closes_at, passing_score,
    randomize_questions, randomize_options, question_pick_count, enable_proctoring,
    reveal_results_immediately, access_code_only, review_status, created_by_profile_id
  )
  values (
    p_tenant_id, v_title, v_subject_id, v_academic_level_id, v_department_id,
    v_duration_minutes, v_status, v_scheduled_opens_at, v_scheduled_closes_at, v_passing_score,
    v_randomize_questions, v_randomize_options, v_question_pick_count, v_enable_proctoring,
    v_reveal_results_immediately, v_access_code_only, v_review_status, v_actor.actor_profile_id
  )
  returning assessments.id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.created', 'assessment', v_id, 'success', 'server_action',
    jsonb_build_object(
      'title', v_title, 'subject_id', v_subject_id, 'academic_level_id', v_academic_level_id,
      'department_id', v_department_id, 'duration_minutes', v_duration_minutes, 'status', v_status,
      'scheduled_opens_at', v_scheduled_opens_at, 'scheduled_closes_at', v_scheduled_closes_at,
      'passing_score', v_passing_score, 'randomize_questions', v_randomize_questions,
      'randomize_options', v_randomize_options, 'question_pick_count', v_question_pick_count,
      'enable_proctoring', v_enable_proctoring, 'reveal_results_immediately', v_reveal_results_immediately,
      'access_code_only', v_access_code_only, 'review_status', v_review_status
    ),
    jsonb_build_object('description', 'Assessment was created through the examinations RPC.')
  );

  return query select v_id;
end;
$$;

create or replace function public.update_assessment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_existing public.assessments%rowtype;
  v_title text := nullif(trim(p_payload->>'title'), '');
  v_subject_id uuid := (p_payload->>'subject_id')::uuid;
  v_academic_level_id uuid := nullif(p_payload->>'academic_level_id', '')::uuid;
  v_department_id uuid := nullif(p_payload->>'department_id', '')::uuid;
  v_duration_minutes integer := (p_payload->>'duration_minutes')::integer;
  v_status text := coalesce(p_payload->>'status', 'draft');
  v_scheduled_opens_at timestamptz := nullif(p_payload->>'scheduled_opens_at', '')::timestamptz;
  v_scheduled_closes_at timestamptz := nullif(p_payload->>'scheduled_closes_at', '')::timestamptz;
  v_passing_score numeric := nullif(p_payload->>'passing_score', '')::numeric;
  v_randomize_questions boolean := coalesce((p_payload->>'randomize_questions')::boolean, false);
  v_randomize_options boolean := coalesce((p_payload->>'randomize_options')::boolean, false);
  v_question_pick_count integer := nullif(p_payload->>'question_pick_count', '')::integer;
  v_enable_proctoring boolean := coalesce((p_payload->>'enable_proctoring')::boolean, false);
  v_reveal_results_immediately boolean := coalesce((p_payload->>'reveal_results_immediately')::boolean, false);
  v_access_code_only boolean := coalesce((p_payload->>'access_code_only')::boolean, false);
  v_can_approve boolean;
  v_review_status text;
  v_review_notes text;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  select * into v_existing
  from public.assessments a
  where a.id = p_id and a.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_ASSESSMENT_STALE';
  end if;

  if v_existing.status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_EDITABLE';
  end if;

  if not public.has_assessment_scope(p_tenant_id, v_existing.academic_level_id, v_existing.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if not public.has_assessment_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id) then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_CREATOR';
  end if;

  if v_title is null then
    raise exception 'EXAMINATION_ASSESSMENT_TITLE_REQUIRED';
  end if;

  if v_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = v_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_SUBJECT';
  end if;

  if v_academic_level_id is not null and not exists (
    select 1 from public.academic_levels al where al.id = v_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_ACADEMIC_LEVEL';
  end if;

  if v_department_id is not null and not exists (
    select 1 from public.departments d where d.id = v_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_DEPARTMENT';
  end if;

  if not public.has_assessment_scope(p_tenant_id, v_academic_level_id, v_department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if v_duration_minutes is null or v_duration_minutes <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_DURATION';
  end if;

  if v_status is null or v_status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_STATUS';
  end if;

  if v_status = 'scheduled' and (v_scheduled_opens_at is null or v_scheduled_closes_at is null) then
    raise exception 'EXAMINATION_ASSESSMENT_SCHEDULE_REQUIRED';
  end if;

  if v_scheduled_opens_at is not null and v_scheduled_closes_at is not null
    and v_scheduled_opens_at > v_scheduled_closes_at
  then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_SCHEDULE_WINDOW';
  end if;

  if v_passing_score is not null and v_passing_score < 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_PASSING_SCORE';
  end if;

  if v_question_pick_count is not null and v_question_pick_count <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_QUESTION_PICK_COUNT';
  end if;

  v_can_approve := public.has_tenant_permission(p_tenant_id, 'examinations.assessment.approve');

  if v_status = 'scheduled' then
    if v_existing.review_status = 'approved' then
      if v_can_approve then
        v_review_status := 'approved';
        v_review_notes := v_existing.review_notes;
      else
        v_status := 'draft';
        v_review_status := 'not_submitted';
        v_review_notes := null;
      end if;
    elsif v_can_approve then
      v_review_status := 'approved';
      v_review_notes := null;
    else
      raise exception 'EXAMINATION_ASSESSMENT_REVIEW_REQUIRED';
    end if;
  else
    if not v_can_approve and v_existing.review_status in ('approved', 'changes_requested') then
      v_review_status := 'not_submitted';
      v_review_notes := null;
    else
      v_review_status := v_existing.review_status;
      v_review_notes := v_existing.review_notes;
    end if;
  end if;

  update public.assessments
  set title = v_title,
      subject_id = v_subject_id,
      academic_level_id = v_academic_level_id,
      department_id = v_department_id,
      duration_minutes = v_duration_minutes,
      status = v_status,
      scheduled_opens_at = v_scheduled_opens_at,
      scheduled_closes_at = v_scheduled_closes_at,
      passing_score = v_passing_score,
      randomize_questions = v_randomize_questions,
      randomize_options = v_randomize_options,
      question_pick_count = v_question_pick_count,
      enable_proctoring = v_enable_proctoring,
      reveal_results_immediately = v_reveal_results_immediately,
      access_code_only = v_access_code_only,
      review_status = v_review_status,
      review_notes = v_review_notes
  where assessments.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.updated', 'assessment', p_id, 'success', 'server_action',
    jsonb_build_object(
      'title', v_existing.title, 'subject_id', v_existing.subject_id, 'academic_level_id', v_existing.academic_level_id,
      'department_id', v_existing.department_id, 'duration_minutes', v_existing.duration_minutes, 'status', v_existing.status,
      'scheduled_opens_at', v_existing.scheduled_opens_at, 'scheduled_closes_at', v_existing.scheduled_closes_at,
      'passing_score', v_existing.passing_score, 'randomize_questions', v_existing.randomize_questions,
      'randomize_options', v_existing.randomize_options, 'question_pick_count', v_existing.question_pick_count,
      'enable_proctoring', v_existing.enable_proctoring, 'reveal_results_immediately', v_existing.reveal_results_immediately,
      'access_code_only', v_existing.access_code_only, 'review_status', v_existing.review_status
    ),
    jsonb_build_object(
      'title', v_title, 'subject_id', v_subject_id, 'academic_level_id', v_academic_level_id,
      'department_id', v_department_id, 'duration_minutes', v_duration_minutes, 'status', v_status,
      'scheduled_opens_at', v_scheduled_opens_at, 'scheduled_closes_at', v_scheduled_closes_at,
      'passing_score', v_passing_score, 'randomize_questions', v_randomize_questions,
      'randomize_options', v_randomize_options, 'question_pick_count', v_question_pick_count,
      'enable_proctoring', v_enable_proctoring, 'reveal_results_immediately', v_reveal_results_immediately,
      'access_code_only', v_access_code_only, 'review_status', v_review_status
    ),
    jsonb_build_object('description', 'Assessment was updated through the examinations RPC.')
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- list_student_open_assessments - excludes access_code_only assessments
-- from a logged-in student's own "assessments I can take" list.
-- ---------------------------------------------------------------------------

create or replace function public.list_student_open_assessments(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  id uuid,
  title text,
  duration_minutes integer,
  scheduled_opens_at timestamptz,
  scheduled_closes_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_user_id uuid := auth.uid();
  v_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_student_account public.student_accounts%rowtype;
  v_student public.students%rowtype;
begin
  if v_auth_user_id is null then
    raise exception 'EXAMINATION_SESSION_AUTH_REQUIRED';
  end if;

  select up.id
  into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'EXAMINATION_SESSION_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'EXAMINATION_SESSION_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status = 'suspended' then
    raise exception 'EXAMINATION_SESSION_TENANT_SUSPENDED';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'EXAMINATION_SESSION_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'examinations') then
    raise exception 'EXAMINATION_SESSION_MODULE_DISABLED';
  end if;

  select sa.*
  into v_student_account
  from public.student_accounts sa
  where sa.user_profile_id = v_profile_id
    and sa.tenant_id = p_tenant_id;

  if v_student_account.id is null then
    raise exception 'EXAMINATION_SESSION_NO_STUDENT_ACCOUNT';
  end if;

  select *
  into v_student
  from public.students s
  where s.id = v_student_account.student_id
    and s.tenant_id = p_tenant_id
    and s.status = 'active';

  if v_student.id is null then
    raise exception 'EXAMINATION_SESSION_STUDENT_NOT_FOUND';
  end if;

  return query
  select a.id, a.title, a.duration_minutes, a.scheduled_opens_at, a.scheduled_closes_at
  from public.assessments a
  where a.tenant_id = p_tenant_id
    and a.status in ('scheduled', 'active')
    and a.scheduled_opens_at is not null
    and a.scheduled_closes_at is not null
    and now() between a.scheduled_opens_at and a.scheduled_closes_at
    and a.access_code_only = false
    and (a.academic_level_id is null or a.academic_level_id = v_student.academic_level_id)
    and (a.department_id is null or a.department_id = v_student.department_id)
    and not exists (
      select 1
      from public.assessment_sessions ases
      where ases.tenant_id = p_tenant_id
        and ases.assessment_id = a.id
        and ases.student_id = v_student.id
        and ases.status = 'submitted'
        and ases.superseded_at is null
    )
  order by a.scheduled_closes_at asc;
end;
$$;

-- ---------------------------------------------------------------------------
-- start_assessment_session - rejects access_code_only assessments outright.
-- This is the real enforcement point (list-hiding above is UX only) - a
-- student who already knows the assessment id cannot bypass it by calling
-- this RPC directly.
-- ---------------------------------------------------------------------------

create or replace function public.start_assessment_session(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid
)
returns table (session_key uuid, status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_user_id uuid := auth.uid();
  v_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_student_account public.student_accounts%rowtype;
  v_student public.students%rowtype;
  v_assessment public.assessments%rowtype;
  v_existing public.assessment_sessions%rowtype;
  v_module_id uuid;
  v_id uuid;
  v_session_key uuid;
  v_status text;
  v_attempt_number integer;
begin
  if v_auth_user_id is null then
    raise exception 'EXAMINATION_SESSION_AUTH_REQUIRED';
  end if;

  select up.id
  into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'EXAMINATION_SESSION_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'EXAMINATION_SESSION_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status = 'suspended' then
    raise exception 'EXAMINATION_SESSION_TENANT_SUSPENDED';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'EXAMINATION_SESSION_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'examinations') then
    raise exception 'EXAMINATION_SESSION_MODULE_DISABLED';
  end if;

  select sa.*
  into v_student_account
  from public.student_accounts sa
  where sa.user_profile_id = v_profile_id
    and sa.tenant_id = p_tenant_id;

  if v_student_account.id is null then
    raise exception 'EXAMINATION_SESSION_NO_STUDENT_ACCOUNT';
  end if;

  select *
  into v_student
  from public.students s
  where s.id = v_student_account.student_id
    and s.tenant_id = p_tenant_id
    and s.status = 'active';

  if v_student.id is null then
    raise exception 'EXAMINATION_SESSION_STUDENT_NOT_FOUND';
  end if;

  select *
  into v_assessment
  from public.assessments a
  where a.id = p_assessment_id and a.tenant_id = p_tenant_id
  for update;

  if v_assessment.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;

  if v_assessment.access_code_only then
    raise exception 'EXAMINATION_SESSION_ACCESS_CODE_ONLY';
  end if;

  if not (
    (v_assessment.academic_level_id is null or v_assessment.academic_level_id = v_student.academic_level_id)
    and (v_assessment.department_id is null or v_assessment.department_id = v_student.department_id)
  ) then
    raise exception 'EXAMINATION_SESSION_NOT_ELIGIBLE';
  end if;

  select *
  into v_existing
  from public.assessment_sessions ases
  where ases.tenant_id = p_tenant_id
    and ases.assessment_id = p_assessment_id
    and ases.student_id = v_student.id
    and ases.superseded_at is null
  for update;

  if v_existing.id is not null then
    if v_existing.status = 'submitted' then
      raise exception 'EXAMINATION_SESSION_ALREADY_SUBMITTED';
    end if;
    return query select v_existing.session_key, v_existing.status;
    return;
  end if;

  if v_assessment.status not in ('scheduled', 'active') then
    raise exception 'EXAMINATION_SESSION_NOT_AVAILABLE';
  end if;

  if v_assessment.scheduled_opens_at is null or v_assessment.scheduled_closes_at is null
    or now() < v_assessment.scheduled_opens_at or now() > v_assessment.scheduled_closes_at
  then
    raise exception 'EXAMINATION_SESSION_WINDOW_CLOSED';
  end if;

  select mo.id into v_module_id from public.modules mo where mo.slug = 'examinations';

  select coalesce(max(attempt_number), 0) + 1
  into v_attempt_number
  from public.assessment_sessions
  where tenant_id = p_tenant_id and assessment_id = p_assessment_id and student_id = v_student.id;

  begin
    insert into public.assessment_sessions (
      tenant_id, assessment_id, student_id, entry_method, status, started_at, expected_ends_at, attempt_number
    )
    values (
      p_tenant_id, p_assessment_id, v_student.id, 'authenticated', 'in_progress', now(),
      now() + (v_assessment.duration_minutes || ' minutes')::interval, v_attempt_number
    )
    returning assessment_sessions.id, assessment_sessions.session_key, assessment_sessions.status
    into v_id, v_session_key, v_status;
  exception
    when unique_violation then
      select *
      into v_existing
      from public.assessment_sessions ases
      where ases.tenant_id = p_tenant_id
        and ases.assessment_id = p_assessment_id
        and ases.student_id = v_student.id
        and ases.superseded_at is null;

      return query select v_existing.session_key, v_existing.status;
      return;
  end;

  perform public.initialize_assessment_session_questions(
    p_tenant_id, v_id, p_assessment_id,
    v_assessment.randomize_questions, v_assessment.randomize_options, v_assessment.question_pick_count
  );

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_profile_id, v_auth_user_id, v_student_account.membership_id, v_module_id,
    'examinations.assessment_session.started', 'assessment_session', v_id, 'success', 'server_action',
    jsonb_build_object('assessment_id', p_assessment_id, 'entry_method', 'authenticated', 'student_id', v_student.id),
    jsonb_build_object('description', 'Assessment session started through the examinations RPC.')
  );

  return query select v_session_key, v_status;
end;
$$;

comment on column public.assessments.access_code_only
is 'When true, this assessment is hidden from list_student_open_assessments and start_assessment_session rejects it outright - it can only be sat via redeem_assessment_access_code (staff-issued code + PIN), regardless of whether the student has a real login account.';
