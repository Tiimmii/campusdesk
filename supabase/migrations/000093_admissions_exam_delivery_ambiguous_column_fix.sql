-- ---------------------------------------------------------------------------
-- Forward-fix, caught by live smoke-testing immediately after pushing
-- 000092: redeem_admissions_exam_access_code raised
-- "column reference \"admissions_exam_id\" is ambiguous" on its very first
-- real redemption. Root cause is the exact recurring bug class documented
-- extensively in s11-support-examinations-post-launch-hardening.md - a
-- `returns table (..., admissions_exam_id uuid)` OUT column implicitly
-- declares a PL/pgSQL variable of that name, and any *unqualified*
-- reference to that name in a WHERE/SET/RETURNING clause against a table
-- that also has an `admissions_exam_id` column becomes ambiguous. Hit here
-- in `where tenant_id = p_tenant_id and admissions_exam_id = v_exam.id and
-- prospect_id = v_prospect.id` (no table alias).
--
-- This was caught by directly redeeming a real access code end-to-end
-- against the linked database immediately after pushing 000092, rather
-- than only checking that the migration applied - `db push` succeeding
-- proves the SQL is syntactically valid, not that every embedded statement
-- is unambiguous, since that's only resolved at first execution of each
-- statement, not at CREATE FUNCTION time.
--
-- Given this bug class has now been proven to recur even in fresh code
-- written specifically to avoid it, every function in 000092 gets
-- `#variable_conflict use_column` added defensively here, not just the one
-- that was proven to fail - a cheap, blanket fix rather than re-litigating
-- "is this specific statement actually safe" function by function. All
-- signatures are unchanged, so `create or replace function` is safe
-- throughout - only bodies gain the pragma as their first line.
-- ---------------------------------------------------------------------------

create or replace function public.list_admissions_exam_candidate_prospects(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  prospect_id uuid,
  first_name text,
  last_name text,
  status text,
  missing_required_count integer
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
    p.id,
    p.first_name,
    p.last_name,
    p.status,
    coalesce(c.missing_required_count, 0)
  from public.prospects p
  left join public.admissions_application_completeness c
    on c.prospect_id = p.id and c.tenant_id = p_tenant_id
  where p.tenant_id = p_tenant_id and p.deleted_at is null
  order by p.last_name, p.first_name;
end;
$$;

create or replace function public.redeem_admissions_exam_access_code(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_code text,
  p_pin text
)
returns table (session_key uuid, status text, admissions_exam_id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_tenant public.tenants%rowtype;
  v_access_code public.admissions_exam_access_codes%rowtype;
  v_prospect public.prospects%rowtype;
  v_exam public.admissions_exams%rowtype;
  v_existing public.admissions_exam_sessions%rowtype;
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
    raise exception 'ADMISSIONS_EXAM_SESSION_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status = 'suspended' then
    raise exception 'ADMISSIONS_EXAM_SESSION_TENANT_SUSPENDED';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ADMISSIONS_EXAM_SESSION_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'admissions')
    or not public.has_active_tenant_module(p_tenant_id, 'examinations')
  then
    raise exception 'ADMISSIONS_EXAM_SESSION_MODULE_DISABLED';
  end if;

  select *
  into v_access_code
  from public.admissions_exam_access_codes aac
  where aac.tenant_id = p_tenant_id and aac.code = p_code
  for update;

  if v_access_code.id is null then
    raise exception 'ADMISSIONS_EXAM_ACCESS_CODE_INVALID';
  end if;

  if v_access_code.expires_at < now() then
    raise exception 'ADMISSIONS_EXAM_ACCESS_CODE_INVALID';
  end if;

  if v_access_code.locked_until is not null and v_access_code.locked_until > now() then
    raise exception 'ADMISSIONS_EXAM_ACCESS_CODE_LOCKED';
  end if;

  if v_access_code.pin_hash <> extensions.crypt(p_pin, v_access_code.pin_hash) then
    if v_access_code.failed_pin_attempts + 1 >= v_max_pin_attempts then
      update public.admissions_exam_access_codes
      set failed_pin_attempts = 0, locked_until = now() + (v_lockout_minutes || ' minutes')::interval
      where id = v_access_code.id;
    else
      update public.admissions_exam_access_codes
      set failed_pin_attempts = failed_pin_attempts + 1
      where id = v_access_code.id;
    end if;
    raise exception 'ADMISSIONS_EXAM_ACCESS_CODE_INVALID';
  end if;

  if v_access_code.failed_pin_attempts > 0 or v_access_code.locked_until is not null then
    update public.admissions_exam_access_codes
    set failed_pin_attempts = 0, locked_until = null
    where id = v_access_code.id;
  end if;

  select *
  into v_prospect
  from public.prospects p
  where p.id = v_access_code.prospect_id
    and p.tenant_id = p_tenant_id
    and p.deleted_at is null;

  if v_prospect.id is null then
    raise exception 'ADMISSIONS_EXAM_ACCESS_CODE_INVALID';
  end if;

  select *
  into v_exam
  from public.admissions_exams e
  where e.id = v_access_code.admissions_exam_id and e.tenant_id = p_tenant_id
  for update;

  if v_exam.id is null then
    raise exception 'ADMISSIONS_EXAM_NOT_FOUND';
  end if;

  select *
  into v_existing
  from public.admissions_exam_sessions aes
  where aes.tenant_id = p_tenant_id
    and aes.admissions_exam_id = v_exam.id
    and aes.prospect_id = v_prospect.id
    and aes.superseded_at is null
  for update;

  select mo.id into v_module_id from public.modules mo where mo.slug = 'admissions';

  if v_existing.id is not null then
    if v_access_code.redeemed_at is null then
      update public.admissions_exam_access_codes set redeemed_at = now() where id = v_access_code.id;
    end if;
    if v_existing.status = 'submitted' then
      raise exception 'ADMISSIONS_EXAM_SESSION_ALREADY_SUBMITTED';
    end if;
    return query select v_existing.session_key, v_existing.status, v_existing.admissions_exam_id;
    return;
  end if;

  if v_exam.status not in ('scheduled', 'active') then
    raise exception 'ADMISSIONS_EXAM_SESSION_NOT_AVAILABLE';
  end if;

  if v_exam.scheduled_opens_at is null or v_exam.scheduled_closes_at is null
    or now() < v_exam.scheduled_opens_at or now() > v_exam.scheduled_closes_at
  then
    raise exception 'ADMISSIONS_EXAM_SESSION_WINDOW_CLOSED';
  end if;

  select coalesce(max(aes2.attempt_number), 0) + 1
  into v_attempt_number
  from public.admissions_exam_sessions aes2
  where aes2.tenant_id = p_tenant_id and aes2.admissions_exam_id = v_exam.id and aes2.prospect_id = v_prospect.id;

  begin
    insert into public.admissions_exam_sessions (
      tenant_id, admissions_exam_id, prospect_id, status, started_at, expected_ends_at, attempt_number
    )
    values (
      p_tenant_id, v_exam.id, v_prospect.id, 'in_progress', now(),
      now() + (v_exam.duration_minutes || ' minutes')::interval, v_attempt_number
    )
    returning admissions_exam_sessions.id, admissions_exam_sessions.session_key, admissions_exam_sessions.status
    into v_id, v_session_key, v_status;
  exception
    when unique_violation then
      select *
      into v_existing
      from public.admissions_exam_sessions aes
      where aes.tenant_id = p_tenant_id
        and aes.admissions_exam_id = v_exam.id
        and aes.prospect_id = v_prospect.id
        and aes.superseded_at is null;

      if v_access_code.redeemed_at is null then
        update public.admissions_exam_access_codes set redeemed_at = now() where id = v_access_code.id;
      end if;

      return query select v_existing.session_key, v_existing.status, v_existing.admissions_exam_id;
      return;
  end;

  perform public.initialize_admissions_exam_session_questions(
    p_tenant_id, v_id, v_exam.id,
    v_exam.randomize_questions, v_exam.randomize_options, v_exam.question_pick_count
  );

  update public.admissions_exam_access_codes set redeemed_at = now() where id = v_access_code.id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, null, null, null, v_module_id,
    'admissions.exam_session.started', 'admissions_exam_session', v_id, 'success', 'server_action',
    jsonb_build_object('admissions_exam_id', v_exam.id, 'prospect_id', v_prospect.id),
    jsonb_build_object('description', 'Admissions exam session started via access code through the admissions RPC.')
  );

  return query select v_session_key, v_status, v_exam.id;
end;
$$;

create or replace function public.get_admissions_exam_session_state(
  p_tenant_id uuid,
  p_session_key uuid
)
returns table (
  session_id uuid,
  status text,
  expected_ends_at timestamptz,
  exam_title text,
  duration_minutes integer,
  passing_score numeric,
  questions jsonb
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_session public.admissions_exam_sessions%rowtype;
  v_exam public.admissions_exams%rowtype;
begin
  select *
  into v_session
  from public.admissions_exam_sessions s
  where s.tenant_id = p_tenant_id and s.session_key = p_session_key;

  if v_session.id is null then
    raise exception 'ADMISSIONS_EXAM_SESSION_NOT_FOUND';
  end if;

  select *
  into v_exam
  from public.admissions_exams e
  where e.id = v_session.admissions_exam_id and e.tenant_id = p_tenant_id;

  return query
  select
    v_session.id,
    v_session.status,
    v_session.expected_ends_at,
    v_exam.title,
    v_exam.duration_minutes,
    v_exam.passing_score,
    coalesce(qs.questions, '[]'::jsonb)
  from (
    select
      jsonb_agg(
        jsonb_build_object(
          'assessmentQuestionId', aq.id,
          'sequence', ssq.sequence,
          'type', q.type,
          'prompt', q.prompt,
          'mediaPath', q.media_path,
          'options', (
            case when q.options is not null then (
              select jsonb_agg(
                jsonb_build_object('id', opt->>'id', 'text', opt->>'text', 'mediaPath', opt->>'mediaPath')
                order by coalesce(reorder.ord, opt_ord.ord)
              )
              from jsonb_array_elements(q.options) with ordinality as opt_ord(opt, ord)
              left join lateral (
                select ord2.ord as ord
                from jsonb_array_elements_text(ssq.option_order) with ordinality as ord2(val, ord)
                where ord2.val = opt_ord.opt->>'id'
              ) reorder on true
            ) else null end
          ),
          'answer', sa.answer
        )
        order by ssq.sequence
      ) as questions
    from public.admissions_exam_session_questions ssq
    join public.admissions_exam_questions aq on aq.id = ssq.admissions_exam_question_id and aq.tenant_id = p_tenant_id
    join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
    left join public.admissions_exam_session_answers sa
      on sa.session_id = v_session.id and sa.admissions_exam_question_id = aq.id
    where ssq.tenant_id = p_tenant_id and ssq.session_id = v_session.id
  ) qs;
end;
$$;

create or replace function public.save_admissions_exam_answer(
  p_tenant_id uuid,
  p_session_key uuid,
  p_admissions_exam_question_id uuid,
  p_answer jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_session public.admissions_exam_sessions%rowtype;
  v_aq public.admissions_exam_questions%rowtype;
  v_question public.questions%rowtype;
  v_id uuid;
begin
  select *
  into v_session
  from public.admissions_exam_sessions s
  where s.tenant_id = p_tenant_id and s.session_key = p_session_key
  for update;

  if v_session.id is null then
    raise exception 'ADMISSIONS_EXAM_SESSION_NOT_FOUND';
  end if;
  if v_session.status <> 'in_progress' then
    raise exception 'ADMISSIONS_EXAM_SESSION_NOT_IN_PROGRESS';
  end if;
  if v_session.expected_ends_at is not null and now() > v_session.expected_ends_at + interval '30 seconds' then
    raise exception 'ADMISSIONS_EXAM_SESSION_TIME_EXPIRED';
  end if;

  select *
  into v_aq
  from public.admissions_exam_questions aq
  where aq.id = p_admissions_exam_question_id
    and aq.tenant_id = p_tenant_id
    and aq.admissions_exam_id = v_session.admissions_exam_id;

  if v_aq.id is null then
    raise exception 'ADMISSIONS_EXAM_QUESTION_NOT_FOUND';
  end if;

  if not exists (
    select 1 from public.admissions_exam_session_questions ssq
    where ssq.tenant_id = p_tenant_id
      and ssq.session_id = v_session.id
      and ssq.admissions_exam_question_id = p_admissions_exam_question_id
  ) then
    raise exception 'ADMISSIONS_EXAM_QUESTION_NOT_FOUND';
  end if;

  select *
  into v_question
  from public.questions q
  where q.id = v_aq.question_id and q.tenant_id = p_tenant_id;

  insert into public.admissions_exam_session_answers (
    tenant_id, session_id, admissions_exam_question_id, question_type, question_prompt, question_options, answer, answered_at
  )
  values (
    p_tenant_id, v_session.id, p_admissions_exam_question_id, v_question.type, v_question.prompt, v_question.options, p_answer, now()
  )
  on conflict (session_id, admissions_exam_question_id)
  do update set answer = excluded.answer, answered_at = now()
  returning admissions_exam_session_answers.id into v_id;

  return query select v_id;
end;
$$;

create or replace function public.record_admissions_exam_session_exit(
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
  update public.admissions_exam_sessions
  set exited_at = now()
  where tenant_id = p_tenant_id and session_key = p_session_key and status = 'in_progress'
  returning id, status into v_id, v_status;

  if v_id is null then
    select s.id, s.status into v_id, v_status
    from public.admissions_exam_sessions s
    where s.tenant_id = p_tenant_id and s.session_key = p_session_key;

    if v_id is null then
      raise exception 'ADMISSIONS_EXAM_SESSION_NOT_FOUND';
    end if;
  end if;

  return query select v_status;
end;
$$;

create or replace function public.auto_grade_admissions_exam_session_answers(
  p_tenant_id uuid,
  p_session_id uuid
)
returns table (graded_count integer)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_session public.admissions_exam_sessions%rowtype;
  v_module_id uuid;
  v_graded_count integer := 0;
  v_answer record;
begin
  select *
  into v_session
  from public.admissions_exam_sessions s
  where s.id = p_session_id and s.tenant_id = p_tenant_id
  for update;

  if v_session.id is null then
    raise exception 'ADMISSIONS_EXAM_SESSION_NOT_FOUND';
  end if;
  if v_session.status <> 'submitted' then
    raise exception 'ADMISSIONS_EXAM_SESSION_NOT_SUBMITTED';
  end if;

  for v_answer in
    select
      sa.id as answer_id,
      sa.question_type,
      sa.answer,
      q.correct_answer,
      coalesce(aq.points_override, q.points) as max_score
    from public.admissions_exam_session_answers sa
    join public.admissions_exam_questions aq on aq.id = sa.admissions_exam_question_id and aq.tenant_id = p_tenant_id
    join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
    where sa.tenant_id = p_tenant_id
      and sa.session_id = p_session_id
      and sa.question_type in ('single_choice', 'true_false', 'multiple_choice')
      and sa.score is null
  loop
    update public.admissions_exam_session_answers
    set score = case
        when v_answer.question_type = 'multiple_choice' then
          case when public.jsonb_text_array_to_sorted_set(v_answer.answer)
                  = public.jsonb_text_array_to_sorted_set(v_answer.correct_answer)
               then v_answer.max_score else 0 end
        else
          case when v_answer.answer = v_answer.correct_answer then v_answer.max_score else 0 end
      end,
      graded_at = now()
    where id = v_answer.answer_id and tenant_id = p_tenant_id;

    v_graded_count := v_graded_count + 1;
  end loop;

  perform public.recompute_admissions_exam_session_grading(p_tenant_id, p_session_id);

  if v_graded_count > 0 then
    select mo.id into v_module_id from public.modules mo where mo.slug = 'admissions';

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, data
    )
    values (
      p_tenant_id, null, null, null, v_module_id,
      'admissions.exam_session.auto_graded', 'admissions_exam_session', p_session_id, 'success', 'server_action',
      jsonb_build_object('description', 'Objective questions were auto-graded through the admissions RPC.', 'graded_count', v_graded_count)
    );
  end if;

  return query select v_graded_count;
end;
$$;

create or replace function public.expire_stale_admissions_exam_sessions(
  p_tenant_id uuid,
  p_admissions_exam_id uuid
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_module_id uuid;
  v_session record;
begin
  select mo.id into v_module_id from public.modules mo where mo.slug = 'admissions';

  for v_session in
    update public.admissions_exam_sessions
    set status = 'expired'
    where tenant_id = p_tenant_id
      and admissions_exam_id = p_admissions_exam_id
      and status = 'in_progress'
      and expected_ends_at is not null
      and now() > expected_ends_at + interval '30 seconds'
    returning admissions_exam_sessions.id, admissions_exam_sessions.prospect_id
  loop
    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, previous_values, new_values, data
    )
    values (
      p_tenant_id, null, null, null, v_module_id,
      'admissions.exam_session.expired', 'admissions_exam_session', v_session.id, 'success', 'server_action',
      jsonb_build_object('status', 'in_progress'),
      jsonb_build_object('status', 'expired'),
      jsonb_build_object('description', 'Admissions exam session was auto-expired after missing the submit grace window.', 'prospect_id', v_session.prospect_id)
    );

    id := v_session.id;
    return next;
  end loop;
end;
$$;
