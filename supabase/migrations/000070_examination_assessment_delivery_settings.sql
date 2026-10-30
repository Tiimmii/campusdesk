-- Epic 7 follow-up: assessment delivery settings - randomize question
-- order, randomize answer-option order, and "pick N of M" (each
-- participant draws a random subset of the attached question pool, so
-- different participants can see different questions). enable_proctoring
-- is a persisted toggle only - deliberately no enforcement logic anywhere
-- in this migration, per explicit product decision to defer proctoring.
--
-- 000059-000069 are all pushed to remote (confirmed via
-- `npx supabase migration list` before writing any SQL here) - every
-- change below is either a genuinely new object or a `create or replace`/
-- `alter table add column` forward-fix, never an edit to an already-pushed
-- migration in place.
--
-- The core structural gap this closes: AMS previously had no per-session
-- question list at all - get_assessment_session_state (000061) joined
-- live against the shared assessment_questions table, same rows/order for
-- every participant. That made "different participants, different
-- subsets/order" structurally impossible. This migration adds a
-- per-session snapshot table (assessment_session_questions) populated
-- ONCE at session-start time and never recomputed, mirroring
-- assessment_session_answers' own established "resolve once, snapshot,
-- never recompute" pattern (000061's header comment) - not a legacy exam platform's
-- client-side-only, localStorage-persisted shuffle, which reshuffles a
-- live attempt on device switch/storage clear and leaves no server record
-- of what a participant actually saw.

-- ---------------------------------------------------------------------------
-- 1. New assessments columns
--
-- question_pick_count is null = every attached question (today's existing
-- behavior, unchanged). enable_proctoring has zero enforcement logic
-- anywhere in this codebase - toggle-and-persist only.
-- ---------------------------------------------------------------------------

alter table public.assessments
  add column randomize_questions boolean not null default false,
  add column randomize_options boolean not null default false,
  add column question_pick_count integer check (question_pick_count is null or question_pick_count > 0),
  add column enable_proctoring boolean not null default false;

-- ---------------------------------------------------------------------------
-- 2. assessment_session_questions - the per-participant snapshot
--
-- on delete restrict toward assessment_questions mirrors
-- assessment_session_answers' own FK reasoning exactly - a question a
-- participant was assigned must not be silently orphaned by a later
-- removal. option_order is a nullable jsonb array of option id strings
-- (options already carry stable ids - see get_assessment_session_state's
-- existing 'id', o->>'id' mapping) - only populated when randomize_options
-- is on and the question actually has options. Grading always compares
-- answer to correct_answer by id, never by position, so shuffling display
-- order never touches scoring correctness.
--
-- No grants to authenticated/anon - same "a participant may have no
-- auth.uid() at all on the access-code path" reasoning as
-- assessment_sessions/assessment_session_answers (000061's header
-- comment). Every access is RPC-mediated.
-- ---------------------------------------------------------------------------

create table public.assessment_session_questions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  session_id uuid not null references public.assessment_sessions(id) on delete cascade,
  assessment_question_id uuid not null references public.assessment_questions(id) on delete restrict,
  sequence integer not null,
  option_order jsonb,
  created_at timestamptz not null default now(),
  constraint assessment_session_questions_session_question_key unique (session_id, assessment_question_id),
  constraint assessment_session_questions_session_sequence_key unique (session_id, sequence)
);

create index idx_assessment_session_questions_tenant_session on public.assessment_session_questions (tenant_id, session_id);

alter table public.assessment_session_questions enable row level security;
revoke all on public.assessment_session_questions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. initialize_assessment_session_questions - private helper (mirrors
-- recompute_assessment_session_grading's own "revoked from
-- public/anon/authenticated, no explicit grant to anyone" shape - callable
-- only from other security definer functions in this migration).
--
-- Subset selection is always random when p_question_pick_count is set
-- (order by random() limit least(...)) - "different from another
-- participant" applies to WHICH questions regardless of the order toggle.
-- Final ordering is a SEPARATE concern: random() when
-- p_randomize_questions is true, else the original aq.sequence - so a
-- pick-N-of-M subset with randomize-order off still appears in original
-- authoring order. option_order is only populated when
-- p_randomize_options is true and the question actually has options.
--
-- With all-default settings (false/false/null) this produces exactly
-- "every question, in original order, no option shuffle" - today's
-- existing behavior, byte-for-byte. That's what makes the backfill in
-- section 5 below safe for every pre-existing session.
-- ---------------------------------------------------------------------------

create or replace function public.initialize_assessment_session_questions(
  p_tenant_id uuid,
  p_session_id uuid,
  p_assessment_id uuid,
  p_randomize_questions boolean,
  p_randomize_options boolean,
  p_question_pick_count integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pool_count integer;
  v_take integer;
begin
  select count(*) into v_pool_count
  from public.assessment_questions aq
  where aq.tenant_id = p_tenant_id and aq.assessment_id = p_assessment_id;

  v_take := least(coalesce(p_question_pick_count, v_pool_count), v_pool_count);

  if v_take <= 0 then
    return;
  end if;

  insert into public.assessment_session_questions (
    tenant_id, session_id, assessment_question_id, sequence, option_order
  )
  select
    p_tenant_id,
    p_session_id,
    picked.assessment_question_id,
    row_number() over (
      order by case when p_randomize_questions then picked.rand_key else picked.original_sequence end
    ),
    picked.option_order
  from (
    select
      aq.id as assessment_question_id,
      aq.sequence as original_sequence,
      random() as rand_key,
      (
        case when p_randomize_options and q.options is not null then (
          select jsonb_agg(o->>'id' order by random())
          from jsonb_array_elements(q.options) o
        ) else null end
      ) as option_order
    from public.assessment_questions aq
    join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
    where aq.tenant_id = p_tenant_id and aq.assessment_id = p_assessment_id
    order by random()
    limit v_take
  ) picked;
end;
$$;

revoke all on function public.initialize_assessment_session_questions(uuid, uuid, uuid, boolean, boolean, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. create_assessment / update_assessment forward-fixes (000060, pushed) -
-- parse, validate, persist, and audit the 4 new fields. No signature
-- change, so no new grant/revoke statements needed (mirrors 000065's own
-- "true replaces of existing signatures" precedent).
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

  -- These RPCs only ever set draft/scheduled - active/completed/archived
  -- are set by later stories' own RPCs (delivery, grading, archive_assessment).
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

  insert into public.assessments (
    tenant_id, title, subject_id, academic_level_id, department_id,
    duration_minutes, status, scheduled_opens_at, scheduled_closes_at, passing_score,
    randomize_questions, randomize_options, question_pick_count, enable_proctoring
  )
  values (
    p_tenant_id, v_title, v_subject_id, v_academic_level_id, v_department_id,
    v_duration_minutes, v_status, v_scheduled_opens_at, v_scheduled_closes_at, v_passing_score,
    v_randomize_questions, v_randomize_options, v_question_pick_count, v_enable_proctoring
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
      'enable_proctoring', v_enable_proctoring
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
      enable_proctoring = v_enable_proctoring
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
      'enable_proctoring', v_existing.enable_proctoring
    ),
    jsonb_build_object(
      'title', v_title, 'subject_id', v_subject_id, 'academic_level_id', v_academic_level_id,
      'department_id', v_department_id, 'duration_minutes', v_duration_minutes, 'status', v_status,
      'scheduled_opens_at', v_scheduled_opens_at, 'scheduled_closes_at', v_scheduled_closes_at,
      'passing_score', v_passing_score, 'randomize_questions', v_randomize_questions,
      'randomize_options', v_randomize_options, 'question_pick_count', v_question_pick_count,
      'enable_proctoring', v_enable_proctoring
    ),
    jsonb_build_object('description', 'Assessment was updated through the examinations RPC.')
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. remove_assessment_question forward-fix (000060/000061 chain, pushed) -
-- adds a guard mirroring the existing HAS_SESSION_ANSWERS check: reject
-- removing a question already assigned to some participant's session
-- snapshot, even if unanswered. The FK's on delete restrict is the
-- database-level backstop; this gives the same clean, mapped error every
-- other guard in this domain has instead of a raw FK violation.
-- ---------------------------------------------------------------------------

create or replace function public.remove_assessment_question(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.assessment_questions%rowtype;
  v_assessment public.assessments%rowtype;
  v_session_answer_count integer;
  v_session_question_count integer;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  select * into v_existing
  from public.assessment_questions aq
  where aq.id = p_id and aq.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_STALE';
  end if;

  select * into v_assessment
  from public.assessments a
  where a.id = v_existing.assessment_id and a.tenant_id = p_tenant_id
  for update;

  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;
  if v_assessment.status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_EDITABLE';
  end if;

  select count(*) into v_session_answer_count
  from public.assessment_session_answers sa
  where sa.tenant_id = p_tenant_id and sa.assessment_question_id = p_id;

  if v_session_answer_count > 0 then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_HAS_SESSION_ANSWERS';
  end if;

  select count(*) into v_session_question_count
  from public.assessment_session_questions ssq
  where ssq.tenant_id = p_tenant_id and ssq.assessment_question_id = p_id;

  if v_session_question_count > 0 then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_ASSIGNED_TO_SESSION';
  end if;

  delete from public.assessment_questions where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment_question.deleted', 'assessment_question', p_id, 'success', 'server_action',
    jsonb_build_object('question_id', v_existing.question_id, 'sequence', v_existing.sequence),
    jsonb_build_object('description', 'Question was removed from an assessment through the examinations RPC.')
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. start_assessment_session / redeem_assessment_access_code forward-fixes
-- (000061, pushed) - each now calls initialize_assessment_session_questions
-- exactly once, right after a genuinely NEW session row is inserted. Never
-- called on the "existing session found, resume" early-return branches or
-- the unique_violation race-loser branches - the winner of that race
-- already created the snapshot; the loser must reuse it, never regenerate.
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

  begin
    insert into public.assessment_sessions (
      tenant_id, assessment_id, student_id, entry_method, status, started_at, expected_ends_at
    )
    values (
      p_tenant_id, p_assessment_id, v_student.id, 'authenticated', 'in_progress', now(),
      now() + (v_assessment.duration_minutes || ' minutes')::interval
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
        and ases.student_id = v_student.id;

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

create or replace function public.redeem_assessment_access_code(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid,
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

  if v_access_code.id is null or v_access_code.assessment_id <> p_assessment_id then
    raise exception 'EXAMINATION_ACCESS_CODE_INVALID';
  end if;

  if v_access_code.expires_at < now() then
    raise exception 'EXAMINATION_ACCESS_CODE_INVALID';
  end if;

  if v_access_code.locked_until is not null and v_access_code.locked_until > now() then
    raise exception 'EXAMINATION_ACCESS_CODE_LOCKED';
  end if;

  if v_access_code.pin_hash <> crypt(p_pin, v_access_code.pin_hash) then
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

  begin
    insert into public.assessment_sessions (
      tenant_id, assessment_id, student_id, entry_method, status, started_at, expected_ends_at
    )
    values (
      p_tenant_id, v_assessment.id, v_student.id, 'access_code', 'in_progress', now(),
      now() + (v_assessment.duration_minutes || ' minutes')::interval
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
        and ases.student_id = v_student.id;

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
-- 7. get_assessment_session_state forward-fix (000061, pushed) - joins
-- through assessment_session_questions (this participant's own snapshot)
-- instead of the live, shared assessment_questions set, ordered by the
-- snapshot's own sequence. Options are reordered to match
-- ssq.option_order via a lateral join matching by option id, falling back
-- to each option's natural array position when option_order is null (one
-- query, no branching). Still strips correct_answer entirely.
-- ---------------------------------------------------------------------------

create or replace function public.get_assessment_session_state(
  p_tenant_id uuid,
  p_session_key uuid
)
returns table (
  session_id uuid,
  status text,
  entry_method text,
  expected_ends_at timestamptz,
  assessment_title text,
  duration_minutes integer,
  passing_score numeric,
  questions jsonb
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.assessment_sessions%rowtype;
  v_assessment public.assessments%rowtype;
begin
  select *
  into v_session
  from public.assessment_sessions s
  where s.tenant_id = p_tenant_id and s.session_key = p_session_key;

  if v_session.id is null then
    raise exception 'EXAMINATION_SESSION_NOT_FOUND';
  end if;

  select *
  into v_assessment
  from public.assessments a
  where a.id = v_session.assessment_id and a.tenant_id = p_tenant_id;

  return query
  select
    v_session.id,
    v_session.status,
    v_session.entry_method,
    v_session.expected_ends_at,
    v_assessment.title,
    v_assessment.duration_minutes,
    v_assessment.passing_score,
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
    from public.assessment_session_questions ssq
    join public.assessment_questions aq on aq.id = ssq.assessment_question_id and aq.tenant_id = p_tenant_id
    join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
    left join public.assessment_session_answers sa
      on sa.session_id = v_session.id and sa.assessment_question_id = aq.id
    where ssq.tenant_id = p_tenant_id and ssq.session_id = v_session.id
  ) qs;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. save_assessment_answer forward-fix (000061, pushed) - adds a
-- session-membership check: the assessment_question_id must exist in THIS
-- session's own snapshot, not merely belong to the same assessment. Closes
-- the gap where a participant could otherwise answer a question outside
-- their assigned subset by guessing a valid assessment_question_id.
-- Reuses EXAMINATION_ASSESSMENT_QUESTION_NOT_FOUND - no new error code
-- needed, this is the same "not a valid question for you right now" case
-- the existing check already covers.
-- ---------------------------------------------------------------------------

create or replace function public.save_assessment_answer(
  p_tenant_id uuid,
  p_session_key uuid,
  p_assessment_question_id uuid,
  p_answer jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.assessment_sessions%rowtype;
  v_aq public.assessment_questions%rowtype;
  v_question public.questions%rowtype;
  v_id uuid;
begin
  select *
  into v_session
  from public.assessment_sessions s
  where s.tenant_id = p_tenant_id and s.session_key = p_session_key
  for update;

  if v_session.id is null then
    raise exception 'EXAMINATION_SESSION_NOT_FOUND';
  end if;
  if v_session.status <> 'in_progress' then
    raise exception 'EXAMINATION_SESSION_NOT_IN_PROGRESS';
  end if;
  if v_session.expected_ends_at is not null and now() > v_session.expected_ends_at + interval '30 seconds' then
    raise exception 'EXAMINATION_SESSION_TIME_EXPIRED';
  end if;

  select *
  into v_aq
  from public.assessment_questions aq
  where aq.id = p_assessment_question_id
    and aq.tenant_id = p_tenant_id
    and aq.assessment_id = v_session.assessment_id;

  if v_aq.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_NOT_FOUND';
  end if;

  if not exists (
    select 1 from public.assessment_session_questions ssq
    where ssq.tenant_id = p_tenant_id
      and ssq.session_id = v_session.id
      and ssq.assessment_question_id = p_assessment_question_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_NOT_FOUND';
  end if;

  select *
  into v_question
  from public.questions q
  where q.id = v_aq.question_id and q.tenant_id = p_tenant_id;

  insert into public.assessment_session_answers (
    tenant_id, session_id, assessment_question_id, question_type, question_prompt, question_options, answer, answered_at
  )
  values (
    p_tenant_id, v_session.id, p_assessment_question_id, v_question.type, v_question.prompt, v_question.options, p_answer, now()
  )
  on conflict (session_id, assessment_question_id)
  do update set answer = excluded.answer, answered_at = now()
  returning assessment_session_answers.id into v_id;

  return query select v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. recompute_assessment_session_grading forward-fix (000062, pushed) -
-- v_total_questions now counts THIS session's own
-- assessment_session_questions snapshot, not the assessment's full pool -
-- required once pool size and per-session size can legitimately diverge
-- under pick-N-of-M. Everything else is unchanged.
-- ---------------------------------------------------------------------------

create or replace function public.recompute_assessment_session_grading(
  p_tenant_id uuid,
  p_session_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.assessment_sessions%rowtype;
  v_total_questions integer;
  v_scored_answers integer;
  v_ungraded_answers integer;
  v_total_score numeric;
  v_grading_status text;
begin
  select *
  into v_session
  from public.assessment_sessions s
  where s.id = p_session_id and s.tenant_id = p_tenant_id
  for update;

  if v_session.id is null then
    return;
  end if;

  select count(*)
  into v_total_questions
  from public.assessment_session_questions ssq
  where ssq.tenant_id = p_tenant_id and ssq.session_id = p_session_id;

  select
    count(*) filter (where score is not null),
    count(*) filter (where score is null),
    sum(score)
  into v_scored_answers, v_ungraded_answers, v_total_score
  from public.assessment_session_answers
  where tenant_id = p_tenant_id and session_id = p_session_id;

  if v_total_questions = 0 then
    v_grading_status := 'not_graded';
    v_total_score := null;
  elsif v_ungraded_answers = 0 then
    v_grading_status := 'graded';
    v_total_score := coalesce(v_total_score, 0);
  elsif v_scored_answers > 0 then
    v_grading_status := 'partially_graded';
    v_total_score := null;
  else
    v_grading_status := 'not_graded';
    v_total_score := null;
  end if;

  update public.assessment_sessions
  set grading_status = v_grading_status, total_score = v_total_score
  where id = p_session_id and tenant_id = p_tenant_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. list_assessment_submissions_for_grading forward-fix (000062,
-- pushed) - total_questions/max_possible_score were previously computed
-- ONCE outside the row loop and reused for every session; now per-row
-- correlated subqueries against each session's own
-- assessment_session_questions snapshot, since different sessions can now
-- legitimately have different totals under pick-N-of-M.
-- get_assessment_total_points (the authoring-time pool-wide total) is
-- deliberately untouched and no longer used here.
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
  order by s.submitted_at asc nulls last;
end;
$$;

-- ---------------------------------------------------------------------------
-- 11. get_assessment_session_for_grading forward-fix (000062, pushed) -
-- joins through assessment_session_questions, ordered by ssq.sequence, so
-- a teacher grading a submission only ever sees the questions that
-- specific participant was actually assigned - not the assessment's full
-- live pool. Option display order is left in natural order here
-- (unaffected by ssq.option_order) - a grader only needs to see the
-- prompt/options/correct answer/selected answer clearly, not reproduce
-- exactly what the participant visually saw, and answers are matched by
-- option id regardless of display order.
-- ---------------------------------------------------------------------------

create or replace function public.get_assessment_session_for_grading(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_session_id uuid
)
returns table (
  session_id uuid,
  student_id uuid,
  student_name text,
  status text,
  grading_status text,
  total_score numeric,
  submitted_at timestamptz,
  assessment_title text,
  questions jsonb
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_session public.assessment_sessions%rowtype;
  v_assessment public.assessments%rowtype;
  v_student public.students%rowtype;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.grade');

  select *
  into v_session
  from public.assessment_sessions s
  where s.id = p_session_id and s.tenant_id = p_tenant_id;

  if v_session.id is null then
    raise exception 'EXAMINATION_SESSION_NOT_FOUND';
  end if;
  if v_session.status <> 'submitted' then
    raise exception 'EXAMINATION_SESSION_NOT_SUBMITTED';
  end if;

  select *
  into v_assessment
  from public.assessments a
  where a.id = v_session.assessment_id and a.tenant_id = p_tenant_id;

  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  select * into v_student from public.students st where st.id = v_session.student_id and st.tenant_id = p_tenant_id;

  return query
  select
    v_session.id,
    v_session.student_id,
    trim(concat_ws(' ', v_student.first_name, v_student.last_name)),
    v_session.status,
    v_session.grading_status,
    v_session.total_score,
    v_session.submitted_at,
    v_assessment.title,
    coalesce(qs.questions, '[]'::jsonb)
  from (
    select
      jsonb_agg(
        jsonb_build_object(
          'answerId', sa.id,
          'assessmentQuestionId', aq.id,
          'sequence', ssq.sequence,
          'type', q.type,
          'prompt', coalesce(sa.question_prompt, q.prompt),
          'mediaPath', q.media_path,
          'options', coalesce(sa.question_options, q.options),
          'correctAnswer', q.correct_answer,
          'answer', sa.answer,
          'maxScore', coalesce(aq.points_override, q.points),
          'score', sa.score,
          'feedback', sa.feedback
        )
        order by ssq.sequence
      ) as questions
    from public.assessment_session_questions ssq
    join public.assessment_questions aq on aq.id = ssq.assessment_question_id and aq.tenant_id = p_tenant_id
    join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
    left join public.assessment_session_answers sa
      on sa.session_id = v_session.id and sa.assessment_question_id = aq.id and sa.tenant_id = p_tenant_id
    where ssq.tenant_id = p_tenant_id and ssq.session_id = v_session.id
  ) qs;
end;
$$;

-- ---------------------------------------------------------------------------
-- 12. Backfill - any assessment_sessions row created before this migration
-- has no assessment_session_questions rows yet. Since the new assessments
-- columns all default to false/false/null, running
-- initialize_assessment_session_questions with each session's (default)
-- settings reproduces exactly what that session already had - every
-- question, original order, no option shuffle - so this is a genuine no-op
-- in observable behavior, just backfilling the now-required snapshot rows.
-- Idempotent via the not exists guard - safe to re-run.
-- ---------------------------------------------------------------------------

do $$
declare
  v_row record;
begin
  for v_row in
    select s.id as session_id, s.tenant_id, s.assessment_id,
           a.randomize_questions, a.randomize_options, a.question_pick_count
    from public.assessment_sessions s
    join public.assessments a on a.id = s.assessment_id and a.tenant_id = s.tenant_id
    where not exists (
      select 1 from public.assessment_session_questions ssq where ssq.session_id = s.id
    )
  loop
    perform public.initialize_assessment_session_questions(
      v_row.tenant_id, v_row.session_id, v_row.assessment_id,
      v_row.randomize_questions, v_row.randomize_options, v_row.question_pick_count
    );
  end loop;
end;
$$;
