-- ---------------------------------------------------------------------------
-- Admissions <-> Examinations integration, Phase 2 (of 4): exam DELIVERY -
-- the part that actually lets a prospect sit an exam. Phase 1 (000091)
-- built authoring only; this adds a parallel session/access-code pipeline,
-- structurally mirroring the assessment_sessions family (000061/000070/
-- 000076-78/000084/000085) almost line-for-line, but keyed to prospect_id
-- instead of student_id - a prospect has no students row until conversion,
-- so it cannot use the real student pipeline's tables as-is (student_id is
-- a NOT NULL FK there). Widening that live, heavily-hardened pipeline was
-- explicitly rejected during planning in favor of this parallel build - see
-- s5-support-admissions-examinations-integration.md for the full reasoning.
--
-- Retakes are built in from day one (not retrofitted), per explicit user
-- request ("you never know what can happen, maybe internet or something") -
-- attempt_number + superseded_at, identical mechanism to 000085.
--
-- Deliberate simplification vs the student pipeline: no `entry_method`
-- column. Students have two entry paths (authenticated login OR access
-- code); prospects have exactly one (access code only - they have no login
-- until conversion), so there is nothing to distinguish.
-- ---------------------------------------------------------------------------

create table public.admissions_exam_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  admissions_exam_id uuid not null references public.admissions_exams(id) on delete cascade,
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  session_key uuid not null default gen_random_uuid(),
  status text not null default 'not_started'
    check (status in ('not_started', 'in_progress', 'submitted', 'expired')),
  started_at timestamptz,
  submitted_at timestamptz,
  last_seen_at timestamptz,
  expected_ends_at timestamptz,
  exited_at timestamptz,
  grading_status text not null default 'not_graded'
    check (grading_status in ('not_graded', 'partially_graded', 'graded')),
  total_score numeric,
  attempt_number integer not null default 1,
  superseded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admissions_exam_sessions_session_key_key unique (session_key)
);

create index idx_admissions_exam_sessions_tenant_exam on public.admissions_exam_sessions (tenant_id, admissions_exam_id);
create index idx_admissions_exam_sessions_tenant_prospect on public.admissions_exam_sessions (tenant_id, prospect_id);
create trigger admissions_exam_sessions_set_updated_at before update on public.admissions_exam_sessions
  for each row execute function public.set_updated_at();

-- "At most one CURRENT session per prospect per exam" - a superseded
-- (retaken) attempt no longer blocks a fresh one, mirroring 000085 exactly.
create unique index admissions_exam_sessions_current_attempt_key
  on public.admissions_exam_sessions (tenant_id, admissions_exam_id, prospect_id)
  where superseded_at is null;

alter table public.admissions_exam_sessions enable row level security;
revoke all on public.admissions_exam_sessions from public, anon, authenticated;

create table public.admissions_exam_session_answers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  session_id uuid not null references public.admissions_exam_sessions(id) on delete cascade,
  admissions_exam_question_id uuid not null references public.admissions_exam_questions(id) on delete restrict,
  question_type text not null
    check (question_type in ('single_choice', 'multiple_choice', 'true_false', 'short_answer')),
  question_prompt text not null,
  question_options jsonb,
  answer jsonb,
  answered_at timestamptz,
  score numeric check (score is null or score >= 0),
  feedback text,
  graded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admissions_exam_session_answers_session_question_key unique (session_id, admissions_exam_question_id)
);

create index idx_admissions_exam_session_answers_tenant_session on public.admissions_exam_session_answers (tenant_id, session_id);
create index idx_admissions_exam_session_answers_tenant_aq on public.admissions_exam_session_answers (tenant_id, admissions_exam_question_id);
create trigger admissions_exam_session_answers_set_updated_at before update on public.admissions_exam_session_answers
  for each row execute function public.set_updated_at();

alter table public.admissions_exam_session_answers enable row level security;
revoke all on public.admissions_exam_session_answers from public, anon, authenticated;

create table public.admissions_exam_session_questions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  session_id uuid not null references public.admissions_exam_sessions(id) on delete cascade,
  admissions_exam_question_id uuid not null references public.admissions_exam_questions(id) on delete restrict,
  sequence integer not null,
  option_order jsonb,
  created_at timestamptz not null default now(),
  constraint admissions_exam_session_questions_session_question_key unique (session_id, admissions_exam_question_id),
  constraint admissions_exam_session_questions_session_sequence_key unique (session_id, sequence)
);

create index idx_admissions_exam_session_questions_tenant_session on public.admissions_exam_session_questions (tenant_id, session_id);

alter table public.admissions_exam_session_questions enable row level security;
revoke all on public.admissions_exam_session_questions from public, anon, authenticated;

create table public.admissions_exam_access_codes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  admissions_exam_id uuid not null references public.admissions_exams(id) on delete cascade,
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  code text not null,
  pin_hash text not null,
  expires_at timestamptz not null,
  redeemed_at timestamptz,
  failed_pin_attempts integer not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  constraint admissions_exam_access_codes_tenant_code_key unique (tenant_id, code),
  constraint admissions_exam_access_codes_tenant_exam_prospect_key unique (tenant_id, admissions_exam_id, prospect_id)
);

create index idx_admissions_exam_access_codes_tenant_exam on public.admissions_exam_access_codes (tenant_id, admissions_exam_id);

alter table public.admissions_exam_access_codes enable row level security;
revoke all on public.admissions_exam_access_codes from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- initialize_admissions_exam_session_questions - internal-only helper,
-- mirrors initialize_assessment_session_questions exactly. Never granted to
-- any client role - only reachable via `perform` from another security
-- definer function, which executes as the function owner regardless of the
-- calling role's own grants.
-- ---------------------------------------------------------------------------

create function public.initialize_admissions_exam_session_questions(
  p_tenant_id uuid,
  p_session_id uuid,
  p_admissions_exam_id uuid,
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
  from public.admissions_exam_questions aq
  where aq.tenant_id = p_tenant_id and aq.admissions_exam_id = p_admissions_exam_id;

  v_take := least(coalesce(p_question_pick_count, v_pool_count), v_pool_count);

  if v_take <= 0 then
    return;
  end if;

  insert into public.admissions_exam_session_questions (
    tenant_id, session_id, admissions_exam_question_id, sequence, option_order
  )
  select
    p_tenant_id,
    p_session_id,
    picked.admissions_exam_question_id,
    row_number() over (
      order by case when p_randomize_questions then picked.rand_key else picked.original_sequence end
    ),
    picked.option_order
  from (
    select
      aq.id as admissions_exam_question_id,
      aq.sequence as original_sequence,
      random() as rand_key,
      (
        case when p_randomize_options and q.options is not null then (
          select jsonb_agg(o->>'id' order by random())
          from jsonb_array_elements(q.options) o
        ) else null end
      ) as option_order
    from public.admissions_exam_questions aq
    join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
    where aq.tenant_id = p_tenant_id and aq.admissions_exam_id = p_admissions_exam_id
    order by random()
    limit v_take
  ) picked;
end;
$$;

revoke all on function public.initialize_admissions_exam_session_questions(uuid, uuid, uuid, boolean, boolean, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Candidate picker - deliberately NOT scoped/restricted server-side (the
-- user's explicit direction: "it dosent have to be enforced... it could be
-- a filter"). Returns every non-deleted prospect; status and application-
-- completeness (reusing the admissions_application_completeness view from
-- 000040 rather than recomputing it) are returned as data for the CLIENT
-- to filter on, off by default.
-- ---------------------------------------------------------------------------

create function public.list_admissions_exam_candidate_prospects(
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

revoke all on function public.list_admissions_exam_candidate_prospects(uuid, text) from public, anon;
grant execute on function public.list_admissions_exam_candidate_prospects(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- assign_admissions_exam_package - the explicit, officer-driven batch
-- assignment RPC (mirrors 000076's redesigned generate_assessment_access_
-- codes: explicit picker, not auto-select). Access codes stay PER-EXAM, not
-- per-package (confirmed design) - a prospect assigned to a 3-exam package
-- gets 3 separate codes. Re-assigning a prospect already assigned
-- unconditionally regenerates their codes (mirrors 000076's own precedent
-- for re-selecting a student).
--
-- One audit row per PROSPECT (not per prospect-exam pair) summarizing which
-- exams they were assigned - avoids a combinatorial audit-log explosion for
-- a large batch against a multi-exam package, while still keeping "who was
-- assigned, and to what" traceable at the level that actually matters.
-- ---------------------------------------------------------------------------

create function public.assign_admissions_exam_package(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_package_id uuid,
  p_prospect_ids uuid[]
)
returns table (prospect_id uuid, admissions_exam_id uuid, code text, pin text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_package public.admissions_exam_packages%rowtype;
  v_exam public.admissions_exams%rowtype;
  v_prospect record;
  v_exam_ids uuid[];
  v_exam_titles text[];
  v_code text;
  v_pin text;
  v_pin_bytes bytea;
  v_id uuid;
  v_code_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_i integer;
  v_attempt integer;
  v_max_attempts constant integer := 10;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  select * into v_package
  from public.admissions_exam_packages p
  where p.id = p_package_id and p.tenant_id = p_tenant_id;

  if v_package.id is null then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_NOT_FOUND';
  end if;
  if v_package.status = 'archived' then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_ALREADY_ARCHIVED';
  end if;

  if p_prospect_ids is null or array_length(p_prospect_ids, 1) is null then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_PROSPECTS_REQUIRED';
  end if;

  select array_agg(i.admissions_exam_id order by i.sequence)
  into v_exam_ids
  from public.admissions_exam_package_items i
  where i.tenant_id = p_tenant_id and i.package_id = p_package_id;

  if coalesce(array_length(v_exam_ids, 1), 0) = 0 then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_HAS_NO_EXAMS';
  end if;

  for v_prospect in
    select p.id, p.first_name, p.last_name
    from public.prospects p
    where p.tenant_id = p_tenant_id
      and p.deleted_at is null
      and p.id = any (p_prospect_ids)
  loop
    v_exam_titles := array[]::text[];

    foreach admissions_exam_id in array v_exam_ids
    loop
      select * into v_exam
      from public.admissions_exams e
      where e.id = admissions_exam_id and e.tenant_id = p_tenant_id;

      if v_exam.id is null then
        continue;
      end if;

      v_id := null;

      for v_attempt in 1..v_max_attempts loop
        v_code := '';
        for v_i in 1..8 loop
          v_code := v_code || substr(v_code_chars, 1 + (get_byte(extensions.gen_random_bytes(1), 0) % length(v_code_chars)), 1);
        end loop;
        v_pin_bytes := extensions.gen_random_bytes(4);
        v_pin := lpad((
          (
            (get_byte(v_pin_bytes, 0)::bigint << 24) |
            (get_byte(v_pin_bytes, 1)::bigint << 16) |
            (get_byte(v_pin_bytes, 2)::bigint << 8) |
            get_byte(v_pin_bytes, 3)::bigint
          ) % 1000000
        )::text, 6, '0');

        begin
          insert into public.admissions_exam_access_codes (
            tenant_id, admissions_exam_id, prospect_id, code, pin_hash, expires_at, failed_pin_attempts, locked_until
          )
          values (
            p_tenant_id, v_exam.id, v_prospect.id, v_code, extensions.crypt(v_pin, extensions.gen_salt('bf')),
            coalesce(v_exam.scheduled_closes_at, now() + interval '30 days'), 0, null
          )
          on conflict (tenant_id, admissions_exam_id, prospect_id) do update
          set code = excluded.code, pin_hash = excluded.pin_hash, expires_at = excluded.expires_at,
              redeemed_at = null, failed_pin_attempts = 0, locked_until = null
          returning admissions_exam_access_codes.id into v_id;

          exit;
        exception
          when unique_violation then
            v_id := null;
        end;
      end loop;

      if v_id is null then
        raise exception 'ADMISSIONS_EXAM_ACCESS_CODE_GENERATION_FAILED';
      end if;

      v_exam_titles := array_append(v_exam_titles, v_exam.title);

      prospect_id := v_prospect.id;
      admissions_exam_id := v_exam.id;
      code := v_code;
      pin := v_pin;
      return next;
    end loop;

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, new_values, data
    )
    values (
      p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
      'admissions.exam_package.assigned', 'prospect', v_prospect.id, 'success', 'server_action',
      jsonb_build_object('package_id', p_package_id, 'exam_titles', to_jsonb(v_exam_titles)),
      jsonb_build_object('description', 'Prospect was assigned an admissions exam package through the admissions RPC.')
    );
  end loop;

  return;
end;
$$;

revoke all on function public.assign_admissions_exam_package(uuid, text, uuid, uuid[]) from public, anon;
grant execute on function public.assign_admissions_exam_package(uuid, text, uuid, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Participant-facing RPCs - service_role only, no auth.uid() involved
-- (matching 000061/000070's exact pattern: an httpOnly session-key cookie
-- read server-side by a Next.js Server Action, which then uses a service-
-- role Supabase client to call these - the SQL functions themselves are the
-- real authorization boundary, validating the session/code directly rather
-- than trusting the caller).
-- ---------------------------------------------------------------------------

create function public.redeem_admissions_exam_access_code(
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

  select coalesce(max(attempt_number), 0) + 1
  into v_attempt_number
  from public.admissions_exam_sessions
  where tenant_id = p_tenant_id and admissions_exam_id = v_exam.id and prospect_id = v_prospect.id;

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

revoke all on function public.redeem_admissions_exam_access_code(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.redeem_admissions_exam_access_code(uuid, text, text, text) to service_role;

create function public.get_admissions_exam_session_state(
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

revoke all on function public.get_admissions_exam_session_state(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_admissions_exam_session_state(uuid, uuid) to service_role;

create function public.save_admissions_exam_answer(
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

revoke all on function public.save_admissions_exam_answer(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_admissions_exam_answer(uuid, uuid, uuid, jsonb) to service_role;

create function public.send_admissions_exam_session_heartbeat(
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
  set last_seen_at = now()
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

revoke all on function public.send_admissions_exam_session_heartbeat(uuid, uuid) from public, anon, authenticated;
grant execute on function public.send_admissions_exam_session_heartbeat(uuid, uuid) to service_role;

create function public.submit_admissions_exam_session(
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
  v_session public.admissions_exam_sessions%rowtype;
  v_module_id uuid;
begin
  select *
  into v_session
  from public.admissions_exam_sessions s
  where s.tenant_id = p_tenant_id and s.session_key = p_session_key
  for update;

  if v_session.id is null then
    raise exception 'ADMISSIONS_EXAM_SESSION_NOT_FOUND';
  end if;
  if v_session.status = 'submitted' then
    raise exception 'ADMISSIONS_EXAM_SESSION_ALREADY_SUBMITTED';
  end if;
  if v_session.status <> 'in_progress' then
    raise exception 'ADMISSIONS_EXAM_SESSION_NOT_IN_PROGRESS';
  end if;
  if v_session.expected_ends_at is not null and now() > v_session.expected_ends_at + interval '30 seconds' then
    raise exception 'ADMISSIONS_EXAM_SESSION_TIME_EXPIRED';
  end if;

  update public.admissions_exam_sessions
  set status = 'submitted', submitted_at = now()
  where id = v_session.id;

  select mo.id into v_module_id from public.modules mo where mo.slug = 'admissions';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, null, null, null, v_module_id,
    'admissions.exam_session.submitted', 'admissions_exam_session', v_session.id, 'success', 'server_action',
    jsonb_build_object('status', v_session.status),
    jsonb_build_object('status', 'submitted'),
    jsonb_build_object('description', 'Admissions exam session was submitted through the admissions RPC.', 'prospect_id', v_session.prospect_id)
  );

  return query select v_session.id, 'submitted'::text;
end;
$$;

revoke all on function public.submit_admissions_exam_session(uuid, uuid) from public, anon, authenticated;
grant execute on function public.submit_admissions_exam_session(uuid, uuid) to service_role;

create function public.record_admissions_exam_session_exit(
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

revoke all on function public.record_admissions_exam_session_exit(uuid, uuid) from public, anon, authenticated;
grant execute on function public.record_admissions_exam_session_exit(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Grading plumbing (auto-grade + recompute) - system-triggered, same
-- service_role posture as the student pipeline. Reuses the existing generic
-- jsonb_text_array_to_sorted_set helper (000066) rather than duplicating it -
-- it isn't assessment-specific.
-- ---------------------------------------------------------------------------

create function public.recompute_admissions_exam_session_grading(
  p_tenant_id uuid,
  p_session_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.admissions_exam_sessions%rowtype;
  v_total_questions integer;
  v_scored_answers integer;
  v_ungraded_answers integer;
  v_total_score numeric;
  v_grading_status text;
begin
  select *
  into v_session
  from public.admissions_exam_sessions s
  where s.id = p_session_id and s.tenant_id = p_tenant_id
  for update;

  if v_session.id is null then
    return;
  end if;

  select count(*)
  into v_total_questions
  from public.admissions_exam_session_questions ssq
  where ssq.tenant_id = p_tenant_id and ssq.session_id = p_session_id;

  select
    count(*) filter (where score is not null),
    count(*) filter (where score is null),
    sum(score)
  into v_scored_answers, v_ungraded_answers, v_total_score
  from public.admissions_exam_session_answers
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

  update public.admissions_exam_sessions
  set grading_status = v_grading_status, total_score = v_total_score
  where id = p_session_id and tenant_id = p_tenant_id;
end;
$$;

revoke all on function public.recompute_admissions_exam_session_grading(uuid, uuid) from public, anon, authenticated;

create function public.auto_grade_admissions_exam_session_answers(
  p_tenant_id uuid,
  p_session_id uuid
)
returns table (graded_count integer)
language plpgsql
security definer
set search_path = public
as $$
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

revoke all on function public.auto_grade_admissions_exam_session_answers(uuid, uuid) from public, anon, authenticated;
grant execute on function public.auto_grade_admissions_exam_session_answers(uuid, uuid) to service_role;

create function public.expire_stale_admissions_exam_sessions(
  p_tenant_id uuid,
  p_admissions_exam_id uuid
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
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

revoke all on function public.expire_stale_admissions_exam_sessions(uuid, uuid) from public, anon, authenticated;
grant execute on function public.expire_stale_admissions_exam_sessions(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Retake - identical mechanism to grant_assessment_session_retake (000085):
-- only flips superseded_at, never creates the new session itself - the next
-- redeem call naturally creates attempt N+1 because the existing-session
-- lookup already filters superseded_at is null. Single permission (no try/
-- fallback like the student version needs) since Admissions has one flat
-- permission, not a two-tier approve/support split.
-- ---------------------------------------------------------------------------

create function public.grant_admissions_exam_session_retake(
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
  if v_session.superseded_at is not null then
    raise exception 'ADMISSIONS_EXAM_SESSION_RETAKE_ALREADY_GRANTED';
  end if;
  if v_session.status <> 'submitted' then
    raise exception 'ADMISSIONS_EXAM_SESSION_RETAKE_NOT_SUBMITTED';
  end if;

  update public.admissions_exam_sessions
  set superseded_at = now()
  where id = v_session.id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions.exam_session.retake_granted', 'admissions_exam_session', v_session.id, 'success', 'server_action',
    jsonb_build_object('description', 'A retake was granted - this attempt was superseded.', 'prospect_id', v_session.prospect_id, 'attempt_number', v_session.attempt_number)
  );

  return query select v_session.id, v_session.attempt_number;
end;
$$;

revoke all on function public.grant_admissions_exam_session_retake(uuid, text, uuid) from public, anon;
grant execute on function public.grant_admissions_exam_session_retake(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Forward-fix (flagged in 000091's own header): remove_admissions_exam_
-- question now guards against removing a question already in use by a
-- session, mirroring remove_assessment_question exactly. Signature/return
-- type unchanged, so create or replace is safe here.
-- ---------------------------------------------------------------------------

create or replace function public.remove_admissions_exam_question(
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
#variable_conflict use_column
declare
  v_actor record;
  v_existing public.admissions_exam_questions%rowtype;
  v_exam public.admissions_exams%rowtype;
  v_session_answer_count integer;
  v_session_question_count integer;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  select * into v_existing
  from public.admissions_exam_questions aq
  where aq.id = p_id and aq.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'ADMISSIONS_EXAM_QUESTION_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'ADMISSIONS_EXAM_QUESTION_STALE';
  end if;

  select * into v_exam
  from public.admissions_exams e
  where e.id = v_existing.admissions_exam_id and e.tenant_id = p_tenant_id
  for update;

  if v_exam.status not in ('draft', 'scheduled') then
    raise exception 'ADMISSIONS_EXAM_NOT_EDITABLE';
  end if;

  select count(*) into v_session_answer_count
  from public.admissions_exam_session_answers sa
  where sa.tenant_id = p_tenant_id and sa.admissions_exam_question_id = p_id;

  if v_session_answer_count > 0 then
    raise exception 'ADMISSIONS_EXAM_QUESTION_HAS_SESSION_ANSWERS';
  end if;

  select count(*) into v_session_question_count
  from public.admissions_exam_session_questions ssq
  where ssq.tenant_id = p_tenant_id and ssq.admissions_exam_question_id = p_id;

  if v_session_question_count > 0 then
    raise exception 'ADMISSIONS_EXAM_QUESTION_ASSIGNED_TO_SESSION';
  end if;

  delete from public.admissions_exam_questions where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions.exam_question.deleted', 'admissions_exam_question', p_id, 'success', 'server_action',
    jsonb_build_object('question_id', v_existing.question_id, 'sequence', v_existing.sequence),
    jsonb_build_object('description', 'Question was removed from an admissions exam through the admissions RPC.')
  );

  return query select p_id;
end;
$$;
