-- ---------------------------------------------------------------------------
-- User request: allow a student to retake an assessment even after they've
-- already submitted (and possibly been graded/published). V1 deliberately
-- had `unique (tenant_id, assessment_id, student_id)` - "no retakes" was a
-- conscious constraint, not an oversight (see 000061's own header).
--
-- Design (confirmed with the user):
--   - Authority: HOD/School Admin (examinations.assessment.approve) OR ICT
--     support (examinations.assessment_session.support) can grant a retake -
--     same tier as force-submit/Manage sessions, not opened up to Teacher.
--   - The original submitted attempt is KEPT as history, not discarded - a
--     fresh session is what the student gets next, not a wipe of the old one.
--
-- Mechanism: `superseded_at` (null = current attempt) + `attempt_number`.
-- Granting a retake only flips the OLD row's superseded_at - it does not
-- create a new session itself. The student's next Start/redeem call
-- naturally creates attempt N+1, because the existing-session lookup in
-- both entry RPCs now filters `where superseded_at is null` and finds
-- nothing. This reuses every existing entry/eligibility code path
-- unchanged instead of duplicating session-creation logic in the grant RPC.
--
-- The unique constraint becomes a PARTIAL unique index scoped to
-- non-superseded rows, so "at most one CURRENT session per student per
-- assessment" still holds exactly as before - every function that reads
-- assessment_sessions filtered by student_id/assessment_id (not by a
-- specific session_id/session_key, which are already unaffected) has been
-- audited and given a `superseded_at is null` filter below, so a retake
-- never double-counts in grading queues, dashboard stats, or results.
-- ---------------------------------------------------------------------------

alter table public.assessment_sessions
  add column attempt_number integer not null default 1,
  add column superseded_at timestamptz;

alter table public.assessment_sessions
  drop constraint assessment_sessions_tenant_assessment_student_key;

create unique index assessment_sessions_current_attempt_key
  on public.assessment_sessions (tenant_id, assessment_id, student_id)
  where superseded_at is null;

-- ---------------------------------------------------------------------------
-- start_assessment_session - forward-fix (live body verified via direct
-- pg_proc query before writing this, not assumed from 000061's original
-- text - it already diverged once, e.g. the initialize_assessment_session_
-- questions call added later). Two changes: (1) both existing-session
-- lookups now exclude superseded rows, so a retaking student is treated as
-- a fresh entrant once their old attempt is superseded; (2) the insert
-- stamps attempt_number as one past whatever attempt number (if any)
-- already exists for this student+assessment.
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

-- ---------------------------------------------------------------------------
-- redeem_assessment_access_code - live signature is the 4-arg version
-- (p_tenant_id, p_tenant_slug, p_code, p_pin) - assessment_id is resolved
-- from the access code itself, not a caller-supplied param (this already
-- diverged from 000061's original 5-arg version by the time 000074 forward-
-- fixed it). Same two changes as start_assessment_session above.
-- ---------------------------------------------------------------------------

create or replace function public.redeem_assessment_access_code(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_code text,
  p_pin text
)
returns table (session_key uuid, status text, assessment_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant public.tenants%rowtype;
  v_access_code public.assessment_access_codes%rowtype;
  v_student public.students%rowtype;
  v_assessment public.assessments%rowtype;
  v_existing public.assessment_sessions%rowtype;
  v_module_id uuid;
  v_id uuid;
  v_session_key uuid;
  v_status text;
  v_attempt_number integer;
  v_max_pin_attempts constant integer := 5;
  v_lockout_minutes constant integer := 15;
begin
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

  select *
  into v_access_code
  from public.assessment_access_codes aac
  where aac.tenant_id = p_tenant_id and aac.code = p_code
  for update;

  if v_access_code.id is null then
    raise exception 'EXAMINATION_ACCESS_CODE_INVALID';
  end if;

  if v_access_code.expires_at < now() then
    raise exception 'EXAMINATION_ACCESS_CODE_INVALID';
  end if;

  if v_access_code.locked_until is not null and v_access_code.locked_until > now() then
    raise exception 'EXAMINATION_ACCESS_CODE_LOCKED';
  end if;

  if v_access_code.pin_hash <> extensions.crypt(p_pin, v_access_code.pin_hash) then
    if v_access_code.failed_pin_attempts + 1 >= v_max_pin_attempts then
      update public.assessment_access_codes
      set failed_pin_attempts = 0, locked_until = now() + (v_lockout_minutes || ' minutes')::interval
      where id = v_access_code.id;
    else
      update public.assessment_access_codes
      set failed_pin_attempts = failed_pin_attempts + 1
      where id = v_access_code.id;
    end if;
    raise exception 'EXAMINATION_ACCESS_CODE_INVALID';
  end if;

  if v_access_code.failed_pin_attempts > 0 or v_access_code.locked_until is not null then
    update public.assessment_access_codes
    set failed_pin_attempts = 0, locked_until = null
    where id = v_access_code.id;
  end if;

  select *
  into v_student
  from public.students s
  where s.id = v_access_code.student_id
    and s.tenant_id = p_tenant_id
    and s.status = 'active';

  if v_student.id is null then
    raise exception 'EXAMINATION_ACCESS_CODE_INVALID';
  end if;

  select *
  into v_assessment
  from public.assessments a
  where a.id = v_access_code.assessment_id and a.tenant_id = p_tenant_id
  for update;

  if v_assessment.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;

  select *
  into v_existing
  from public.assessment_sessions ases
  where ases.tenant_id = p_tenant_id
    and ases.assessment_id = v_assessment.id
    and ases.student_id = v_student.id
    and ases.superseded_at is null
  for update;

  select mo.id into v_module_id from public.modules mo where mo.slug = 'examinations';

  if v_existing.id is not null then
    if v_access_code.redeemed_at is null then
      update public.assessment_access_codes set redeemed_at = now() where id = v_access_code.id;
    end if;
    if v_existing.status = 'submitted' then
      raise exception 'EXAMINATION_SESSION_ALREADY_SUBMITTED';
    end if;
    return query select v_existing.session_key, v_existing.status, v_existing.assessment_id;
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

  select coalesce(max(attempt_number), 0) + 1
  into v_attempt_number
  from public.assessment_sessions
  where tenant_id = p_tenant_id and assessment_id = v_assessment.id and student_id = v_student.id;

  begin
    insert into public.assessment_sessions (
      tenant_id, assessment_id, student_id, entry_method, status, started_at, expected_ends_at, attempt_number
    )
    values (
      p_tenant_id, v_assessment.id, v_student.id, 'access_code', 'in_progress', now(),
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
        and ases.assessment_id = v_assessment.id
        and ases.student_id = v_student.id
        and ases.superseded_at is null;

      if v_access_code.redeemed_at is null then
        update public.assessment_access_codes set redeemed_at = now() where id = v_access_code.id;
      end if;

      return query select v_existing.session_key, v_existing.status, v_existing.assessment_id;
      return;
  end;

  perform public.initialize_assessment_session_questions(
    p_tenant_id, v_id, v_assessment.id,
    v_assessment.randomize_questions, v_assessment.randomize_options, v_assessment.question_pick_count
  );

  update public.assessment_access_codes set redeemed_at = now() where id = v_access_code.id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, null, null, null, v_module_id,
    'examinations.assessment_session.started', 'assessment_session', v_id, 'success', 'server_action',
    jsonb_build_object('assessment_id', v_assessment.id, 'entry_method', 'access_code', 'student_id', v_student.id),
    jsonb_build_object('description', 'Assessment session started via access code through the examinations RPC.')
  );

  return query select v_session_key, v_status, v_assessment.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Every read of assessment_sessions filtered by student_id/assessment_id
-- (not session_id/session_key) gets a superseded_at is null filter, so a
-- retake never double-counts a student's old, superseded attempt.
-- ---------------------------------------------------------------------------

create or replace function public.list_assessment_submissions_for_grading(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid
)
returns table (
  session_id uuid,
  student_id uuid,
  student_name text,
  entry_method text,
  submitted_at timestamptz,
  grading_status text,
  total_score numeric,
  max_possible_score numeric,
  answered_count integer,
  total_questions integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_assessment public.assessments%rowtype;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.grade');

  select *
  into v_assessment
  from public.assessments a
  where a.id = p_assessment_id and a.tenant_id = p_tenant_id;

  if v_assessment.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  return query
  select
    s.id,
    s.student_id,
    trim(concat_ws(' ', st.first_name, st.last_name)),
    s.entry_method,
    s.submitted_at,
    s.grading_status,
    s.total_score,
    (
      select coalesce(sum(coalesce(aq.points_override, q.points)), 0)
      from public.assessment_session_questions ssq
      join public.assessment_questions aq on aq.id = ssq.assessment_question_id and aq.tenant_id = p_tenant_id
      join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
      where ssq.tenant_id = p_tenant_id and ssq.session_id = s.id
    ),
    (
      select count(*)::integer
      from public.assessment_session_answers sa
      where sa.tenant_id = p_tenant_id and sa.session_id = s.id
    ),
    (
      select count(*)::integer
      from public.assessment_session_questions ssq
      where ssq.tenant_id = p_tenant_id and ssq.session_id = s.id
    )
  from public.assessment_sessions s
  join public.students st on st.id = s.student_id and st.tenant_id = p_tenant_id
  where s.tenant_id = p_tenant_id
    and s.assessment_id = p_assessment_id
    and s.status = 'submitted'
    and s.superseded_at is null
  order by s.submitted_at asc nulls last;
end;
$$;

create or replace function public.publish_assessment_results(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid
)
returns table (id uuid, results_published_at timestamptz, published_count integer)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_assessment public.assessments%rowtype;
  v_total_submitted integer;
  v_not_graded integer;
  v_module_id uuid;
  v_published_at timestamptz;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.publish');

  select *
  into v_assessment
  from public.assessments a
  where a.id = p_assessment_id and a.tenant_id = p_tenant_id
  for update;

  if v_assessment.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  select count(*)
  into v_total_submitted
  from public.assessment_sessions s
  where s.tenant_id = p_tenant_id and s.assessment_id = p_assessment_id and s.status = 'submitted' and s.superseded_at is null;

  if v_assessment.results_published_at is not null then
    return query select v_assessment.id, v_assessment.results_published_at, v_total_submitted;
    return;
  end if;

  if v_assessment.status <> 'completed' then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_COMPLETED';
  end if;

  if v_total_submitted = 0 then
    raise exception 'EXAMINATION_NO_SUBMISSIONS_TO_PUBLISH';
  end if;

  select count(*)
  into v_not_graded
  from public.assessment_sessions s
  where s.tenant_id = p_tenant_id
    and s.assessment_id = p_assessment_id
    and s.status = 'submitted'
    and s.superseded_at is null
    and s.grading_status <> 'graded';

  if v_not_graded > 0 then
    raise exception 'EXAMINATION_GRADING_INCOMPLETE';
  end if;

  update public.assessments
  set results_published_at = now()
  where id = p_assessment_id and tenant_id = p_tenant_id
  returning assessments.results_published_at into v_published_at;

  select mo.id into v_module_id from public.modules mo where mo.slug = 'examinations';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.results_published', 'assessment', p_assessment_id, 'success', 'server_action',
    jsonb_build_object('description', 'Assessment results were published through the examinations RPC.', 'published_count', v_total_submitted)
  );

  return query select p_assessment_id, v_published_at, v_total_submitted;
end;
$$;

create or replace function public.get_published_assessment_result(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid
)
returns table (
  session_id uuid,
  assessment_title text,
  status text,
  total_score numeric,
  max_possible_score numeric,
  passing_score numeric,
  submitted_at timestamptz,
  questions jsonb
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
  v_assessment public.assessments%rowtype;
  v_session public.assessment_sessions%rowtype;
  v_total_points numeric;
begin
  if v_auth_user_id is null then
    raise exception 'EXAMINATION_RESULT_AUTH_REQUIRED';
  end if;

  select up.id
  into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'EXAMINATION_RESULT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'EXAMINATION_RESULT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'EXAMINATION_RESULT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'examinations') then
    raise exception 'EXAMINATION_RESULT_MODULE_DISABLED';
  end if;

  select sa.*
  into v_student_account
  from public.student_accounts sa
  where sa.user_profile_id = v_profile_id
    and sa.tenant_id = p_tenant_id;

  if v_student_account.id is null then
    raise exception 'EXAMINATION_RESULT_NO_STUDENT_ACCOUNT';
  end if;

  select *
  into v_student
  from public.students s
  where s.id = v_student_account.student_id
    and s.tenant_id = p_tenant_id
    and s.status = 'active';

  if v_student.id is null then
    raise exception 'EXAMINATION_RESULT_STUDENT_NOT_FOUND';
  end if;

  select *
  into v_assessment
  from public.assessments a
  where a.id = p_assessment_id and a.tenant_id = p_tenant_id;

  if v_assessment.id is null or v_assessment.results_published_at is null then
    raise exception 'EXAMINATION_RESULT_NOT_AVAILABLE';
  end if;

  select *
  into v_session
  from public.assessment_sessions s
  where s.tenant_id = p_tenant_id
    and s.assessment_id = p_assessment_id
    and s.student_id = v_student.id
    and s.superseded_at is null;

  if v_session.id is null or v_session.status <> 'submitted' then
    raise exception 'EXAMINATION_RESULT_NOT_AVAILABLE';
  end if;
  if v_session.grading_status <> 'graded' then
    raise exception 'EXAMINATION_RESULT_NOT_AVAILABLE';
  end if;

  select coalesce(sum(coalesce(aq.points_override, q.points)), 0)
  into v_total_points
  from public.assessment_questions aq
  join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
  where aq.assessment_id = p_assessment_id and aq.tenant_id = p_tenant_id;

  return query
  select
    v_session.id,
    v_assessment.title,
    v_session.status,
    v_session.total_score,
    v_total_points,
    v_assessment.passing_score,
    v_session.submitted_at,
    coalesce(qs.questions, '[]'::jsonb)
  from (
    select
      jsonb_agg(
        jsonb_build_object(
          'assessmentQuestionId', aq.id,
          'sequence', aq.sequence,
          'type', q.type,
          'prompt', coalesce(sa.question_prompt, q.prompt),
          'options', coalesce(sa.question_options, q.options),
          'answer', sa.answer,
          'score', sa.score,
          'feedback', sa.feedback
        )
        order by aq.sequence
      ) as questions
    from public.assessment_questions aq
    join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
    left join public.assessment_session_answers sa
      on sa.session_id = v_session.id and sa.assessment_question_id = aq.id and sa.tenant_id = p_tenant_id
    where aq.tenant_id = p_tenant_id and aq.assessment_id = p_assessment_id
  ) qs;
end;
$$;

create or replace function public.list_published_assessment_results(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  assessment_id uuid,
  assessment_title text,
  total_score numeric,
  max_possible_score numeric,
  passing_score numeric,
  submitted_at timestamptz,
  results_published_at timestamptz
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
    raise exception 'EXAMINATION_RESULT_AUTH_REQUIRED';
  end if;

  select up.id
  into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'EXAMINATION_RESULT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'EXAMINATION_RESULT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'EXAMINATION_RESULT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'examinations') then
    raise exception 'EXAMINATION_RESULT_MODULE_DISABLED';
  end if;

  select sa.*
  into v_student_account
  from public.student_accounts sa
  where sa.user_profile_id = v_profile_id
    and sa.tenant_id = p_tenant_id;

  if v_student_account.id is null then
    raise exception 'EXAMINATION_RESULT_NO_STUDENT_ACCOUNT';
  end if;

  select *
  into v_student
  from public.students s
  where s.id = v_student_account.student_id
    and s.tenant_id = p_tenant_id
    and s.status = 'active';

  if v_student.id is null then
    raise exception 'EXAMINATION_RESULT_STUDENT_NOT_FOUND';
  end if;

  return query
  select
    a.id,
    a.title,
    s.total_score,
    coalesce((
      select sum(coalesce(aq.points_override, q.points))
      from public.assessment_questions aq
      join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
      where aq.assessment_id = a.id and aq.tenant_id = p_tenant_id
    ), 0),
    a.passing_score,
    s.submitted_at,
    a.results_published_at
  from public.assessment_sessions s
  join public.assessments a on a.id = s.assessment_id and a.tenant_id = p_tenant_id
  where s.tenant_id = p_tenant_id
    and s.student_id = v_student.id
    and s.status = 'submitted'
    and s.superseded_at is null
    and s.grading_status = 'graded'
    and a.results_published_at is not null
  order by a.results_published_at desc;
end;
$$;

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
    where s.tenant_id = p_tenant_id and s.assessment_id = a.id and s.superseded_at is null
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
-- ICT-support RPCs: surface attempt_number/superseded_at so staff can see
-- attempt history in the Manage Sessions sheet (RETURNS TABLE column-list
-- change - drop before recreate, same reasoning as 000081/000083/000084).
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
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment_session.support');

  return query
  select
    s.id, s.assessment_id, s.student_id,
    st.first_name || ' ' || st.last_name,
    st.academic_level_id, al.name,
    st.department_id, dept.name,
    s.entry_method, s.status, s.started_at, s.submitted_at, s.last_seen_at, s.exited_at, s.expected_ends_at,
    s.attempt_number, s.superseded_at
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
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment_session.support');

  return query
  select
    s.id, s.assessment_id, s.student_id,
    st.first_name || ' ' || st.last_name,
    st.academic_level_id, al.name,
    st.department_id, dept.name,
    s.entry_method, s.status, s.started_at, s.submitted_at, s.last_seen_at, s.exited_at, s.expected_ends_at,
    s.attempt_number, s.superseded_at
  from public.assessment_sessions s
  join public.students st on st.id = s.student_id
  left join public.academic_levels al on al.id = st.academic_level_id
  left join public.departments dept on dept.id = st.department_id
  where s.tenant_id = p_tenant_id and s.assessment_id = p_assessment_id
  order by s.student_id, s.attempt_number desc;
end;
$$;

revoke all on function public.list_assessment_sessions_for_support(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.list_assessment_sessions_for_support(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- grant_assessment_session_retake - the actual retake grant. Either
-- examinations.assessment.approve (HOD/School Admin) or
-- examinations.assessment_session.support (ICT/School Admin) may call this -
-- tries .approve first, falls back to .support, mirroring
-- resolve_examination_actor's own single-permission-code shape without
-- duplicating its tenant/profile/module resolution logic. No scope check
-- (matches force_submit_assessment_session's precedent - both permissions
-- gating this are already effectively tenant-wide override authorities, not
-- department-scoped like .manage/.grade).
--
-- Only supersedes the row - never creates a new session itself (see this
-- migration's header for why: the student's next Start/redeem call already
-- creates attempt N+1 for free once superseded_at is set).
-- ---------------------------------------------------------------------------

create or replace function public.grant_assessment_session_retake(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_session_id uuid
)
returns table (id uuid, attempt_number integer)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_session public.assessment_sessions%rowtype;
begin
  begin
    select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.approve');
  exception
    when others then
      select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment_session.support');
  end;

  select *
  into v_session
  from public.assessment_sessions s
  where s.id = p_session_id and s.tenant_id = p_tenant_id
  for update;

  if v_session.id is null then
    raise exception 'EXAMINATION_SESSION_NOT_FOUND';
  end if;
  if v_session.superseded_at is not null then
    raise exception 'EXAMINATION_SESSION_RETAKE_ALREADY_GRANTED';
  end if;
  if v_session.status <> 'submitted' then
    raise exception 'EXAMINATION_SESSION_RETAKE_NOT_SUBMITTED';
  end if;

  update public.assessment_sessions
  set superseded_at = now()
  where id = v_session.id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment_session.retake_granted', 'assessment_session', v_session.id, 'success', 'server_action',
    jsonb_build_object('description', 'A retake was granted - this attempt was superseded.', 'student_id', v_session.student_id, 'attempt_number', v_session.attempt_number)
  );

  return query select v_session.id, v_session.attempt_number;
end;
$$;

revoke all on function public.grant_assessment_session_retake(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.grant_assessment_session_retake(uuid, text, uuid) to authenticated;
