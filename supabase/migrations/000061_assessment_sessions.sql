-- S11-3 (Epic 7, Story 7.3): Deliver assessment sessions with autosave and
-- recovery.
--
-- 000059/000060 are both pushed to remote as of this migration (confirmed
-- via `npx supabase migration list` before writing any SQL here) - they are
-- forward-fixed below (remove_assessment_question), never edited in place.
--
-- This is the first story in this codebase where an actor may have NO
-- Supabase Auth session at all (the access-code participant path). Every
-- session-key-validated RPC below is granted to the service_role Postgres
-- role ONLY - verified directly that no function in this codebase has ever
-- carried an anonymous-role grant before this migration - so these RPCs
-- are called from Next.js Server Actions via
-- createServiceRoleSupabaseClient(), mirroring
-- claim_student_invitation_attempt's exact established precedent
-- (000024_student_accounts_and_bulk_import.sql), not via a direct
-- browser-client RPC call and not via resolve_examination_actor (which
-- requires auth.uid() and a permission code - neither applies to a
-- participant).
--
-- assessments.status transitions scheduled -> active -> completed via a
-- durable Inngest workflow (step.sleepUntil + cancelOn), not a lazy
-- on-access check - AMS has a real, established Inngest setup already used
-- by the bulk-import stories (src/lib/inngest/), confirmed directly before
-- writing this migration. Entry eligibility below checks BOTH the stored
-- status (must be 'scheduled' or 'active' - a coarse guard ruling out
-- draft/completed/archived/cancelled) AND a direct now() BETWEEN
-- scheduled_opens_at AND scheduled_closes_at comparison (the actual
-- fine-grained gate) - corrected during code review from an earlier claim
-- that status was never checked at all. Allowing both 'scheduled' and
-- 'active' means a delayed or missed workflow transition between those two
-- statuses can never incorrectly block entry within the real time window.
--
-- Code-review pass (2026-08-01) also added: PIN-attempt lockout on access
-- codes, an expire_assessment_session/force_submit_assessment_session pair
-- so a session that misses the submit grace window is never permanently
-- stuck, assessment-scoped access-code redemption, and several other fixes
-- documented inline at each call site below.

-- ---------------------------------------------------------------------------
-- Permission
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('examinations.assessment_session.support', 'examinations', 'assessment_session', 'support', 'Read-only assessment session recovery visibility for ICT support - never includes answer content or scores.', 'sensitive')
)
insert into public.permissions (code, module_id, area, action, description, sensitivity)
select pr.code, m.id, pr.area, pr.action, pr.description, pr.sensitivity
from permission_rows pr
join public.modules m on m.slug = pr.module_slug
on conflict (code) do update
set module_id = excluded.module_id,
    area = excluded.area,
    action = excluded.action,
    description = excluded.description,
    sensitivity = excluded.sensitivity,
    updated_at = now();

-- Deliberately excludes teacher/hod - they already have full assessment
-- visibility via examinations.assessment.manage and don't need this
-- narrow, answer-content-free recovery view.
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('ict_administrator', 'examinations.assessment_session.support', true),
    ('school_administrator', 'examinations.assessment_session.support', true)
)
insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select rt.id, p.id, true, mr.locked
from mapping_rows mr
join public.role_templates rt on rt.slug = mr.role_slug
join public.permissions p on p.code = mr.permission_code
on conflict (role_template_id, permission_id) do update
set granted = excluded.granted,
    locked = excluded.locked,
    updated_at = now();

-- ---------------------------------------------------------------------------
-- assessment_sessions
--
-- unique (tenant_id, assessment_id, student_id) means no retakes in V1 -
-- starting is idempotent (returns the existing row) rather than ever
-- creating a second one. No 'blocked' status exists - no proctoring in V1,
-- so nothing sets it.
-- ---------------------------------------------------------------------------

create table public.assessment_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  session_key uuid not null default gen_random_uuid(),
  entry_method text not null check (entry_method in ('authenticated', 'access_code')),
  status text not null default 'not_started' check (status in ('not_started', 'in_progress', 'submitted', 'expired')),
  started_at timestamptz,
  submitted_at timestamptz,
  last_seen_at timestamptz,
  expected_ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint assessment_sessions_tenant_assessment_student_key unique (tenant_id, assessment_id, student_id),
  constraint assessment_sessions_session_key_key unique (session_key)
);

create index idx_assessment_sessions_tenant_assessment on public.assessment_sessions (tenant_id, assessment_id);
create index idx_assessment_sessions_tenant_student on public.assessment_sessions (tenant_id, student_id);

create trigger assessment_sessions_set_updated_at
before update on public.assessment_sessions
for each row execute function public.set_updated_at();

alter table public.assessment_sessions enable row level security;
-- No grants at all to authenticated/anon - a session may be read/written by
-- a participant with no auth.uid() at all (the access-code path), so
-- auth.uid()-based RLS cannot gate this table the way every other table in
-- this domain is gated. Every access, read or write, goes through a
-- session_key-validating, service_role-only RPC below.
revoke all on public.assessment_sessions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- assessment_session_answers
--
-- Snapshots question content at first-save time - not a live join to
-- questions - so a later question-bank edit never retroactively alters
-- what a participant saw or answered. on delete restrict toward
-- assessment_questions mirrors 7.2's own reasoning: an answered question
-- must not be silently orphaned (see remove_assessment_question's
-- forward-fix below).
-- ---------------------------------------------------------------------------

create table public.assessment_session_answers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  session_id uuid not null references public.assessment_sessions(id) on delete cascade,
  assessment_question_id uuid not null references public.assessment_questions(id) on delete restrict,
  question_type text not null check (question_type in ('multiple_choice', 'true_false', 'short_answer')),
  question_prompt text not null,
  question_options jsonb,
  answer jsonb,
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint assessment_session_answers_session_question_key unique (session_id, assessment_question_id)
);

create index idx_assessment_session_answers_tenant_session on public.assessment_session_answers (tenant_id, session_id);
create index idx_assessment_session_answers_tenant_aq on public.assessment_session_answers (tenant_id, assessment_question_id);

create trigger assessment_session_answers_set_updated_at
before update on public.assessment_session_answers
for each row execute function public.set_updated_at();

alter table public.assessment_session_answers enable row level security;
-- Same "no auth.uid() at all on the access-code path" reasoning as
-- assessment_sessions above - every answer read/write is RPC-mediated.
revoke all on public.assessment_session_answers from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- assessment_access_codes
--
-- pin_hash uses pgcrypto's crypt()/gen_salt('bf') - already enabled since
-- 000001_platform_foundation.sql - not a new npm dependency. Codes/PIN
-- hashes must never be client-readable directly, hence no grants at all.
-- failed_pin_attempts/locked_until support a lockout guard in
-- redeem_assessment_access_code (code review, no new dependency - no
-- Upstash/CAPTCHA per this codebase's established constraint).
-- ---------------------------------------------------------------------------

create table public.assessment_access_codes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  code text not null,
  pin_hash text not null,
  expires_at timestamptz not null,
  redeemed_at timestamptz,
  failed_pin_attempts integer not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  constraint assessment_access_codes_tenant_code_key unique (tenant_id, code),
  constraint assessment_access_codes_tenant_assessment_student_key unique (tenant_id, assessment_id, student_id)
);

create index idx_assessment_access_codes_tenant_assessment on public.assessment_access_codes (tenant_id, assessment_id);

alter table public.assessment_access_codes enable row level security;
-- Same "no auth.uid() at all" reasoning as assessment_sessions above - and
-- codes/PIN hashes must never be client-readable directly either way.
revoke all on public.assessment_access_codes from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- advance_assessment_status - service_role-only, called exclusively by the
-- Inngest workflow (src/lib/inngest/functions/assessment-status-
-- transitions.ts) via the service-role client. Compare-and-swap semantics
-- so a workflow racing a manual admin edit can't clobber it.
-- ---------------------------------------------------------------------------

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

  -- Only audit an actual transition, not a no-op CAS (e.g. a workflow
  -- racing a manual admin edit) - matches every other RPC in this domain
  -- auditing exactly once per real mutation (code review: this RPC
  -- previously left zero audit trail for the one automated status path).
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

revoke all on function public.advance_assessment_status(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.advance_assessment_status(uuid, uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- start_assessment_session - authenticated path only. Resolves auth.uid()
-- -> student_accounts -> students.id, the exact bridge
-- 000024_student_accounts_and_bulk_import.sql established. Idempotent:
-- returns the existing session if one already exists for this
-- student+assessment (unique (tenant_id, assessment_id, student_id)) -
-- resuming an existing session is checked BEFORE the status/time-window
-- gate below, so a closed window can never block legitimate recovery.
-- Eligibility for a brand-new session checks both status ('scheduled' or
-- 'active' - a coarse guard) and the scheduled_opens_at/scheduled_closes_at
-- window (the fine-grained gate).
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

  -- Existing-session lookup happens BEFORE the status/time-window checks
  -- below (code review fix) - a participant resuming their own already
  -- in_progress session must never be blocked by a window that has since
  -- closed; the window only gates creating a brand-new session.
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
      -- Two near-simultaneous calls (double-click, two tabs) both saw "no
      -- existing session" and both attempted to insert; the loser lands
      -- here instead of surfacing a raw, unmapped DB error (code review
      -- fix) - just return the row the winner created.
      select *
      into v_existing
      from public.assessment_sessions ases
      where ases.tenant_id = p_tenant_id
        and ases.assessment_id = p_assessment_id
        and ases.student_id = v_student.id;

      return query select v_existing.session_key, v_existing.status;
      return;
  end;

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

revoke all on function public.start_assessment_session(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.start_assessment_session(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- redeem_assessment_access_code - access-code path, no auth.uid() involved
-- at all. Never reveals whether a failure was a bad code vs a bad PIN
-- (both collapse to one generic error). service_role-only - called from
-- the Server Action via createServiceRoleSupabaseClient(), never a direct
-- browser-client call (Resolved Decision 1).
--
-- Code review fixes: p_assessment_id is now required and validated against
-- the code's own assessment_id (a code is unique per-tenant, not
-- per-assessment - without this, a code for a different assessment would
-- silently redeem against whichever assessment happened to be on screen).
-- failed_pin_attempts/locked_until add a no-new-dependency lockout guard
-- (5 wrong PINs locks the code for 15 minutes) since this path previously
-- had no rate limiting at all despite the header comment flagging it.
-- ---------------------------------------------------------------------------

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

  -- Existing-session lookup happens BEFORE the status/time-window checks
  -- below (code review fix) - a participant resuming their own already
  -- in_progress session must never be blocked by a window that has since
  -- closed; the window only gates creating a brand-new session.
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
      -- Same concurrent-double-entry race as start_assessment_session -
      -- return the row the winner created instead of a raw DB error.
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

revoke all on function public.redeem_assessment_access_code(uuid, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.redeem_assessment_access_code(uuid, text, uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- get_assessment_session_state - session-key validated. Question
-- projection strips correct_answer entirely (Resolved Decision 11) -
-- mirrors a legacy exam platform's exam_questions_public_view safe-projection principle.
-- Used both for initial session load and periodic timer-resync polling.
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

  -- Questions are aggregated in a separate single-row subquery (code
  -- review fix) rather than driving the whole outer SELECT off an INNER
  -- JOIN over assessment_questions - the old shape produced ZERO output
  -- rows (losing session/assessment metadata too, not just the question
  -- list) whenever an assessment had no questions yet, which is reachable
  -- since a question can be removed from a 'scheduled' assessment up
  -- until a student actually answers it.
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
          'sequence', aq.sequence,
          'type', q.type,
          'prompt', q.prompt,
          'mediaPath', q.media_path,
          'options', (
            case when q.options is not null then (
              select jsonb_agg(jsonb_build_object('id', o->>'id', 'text', o->>'text', 'mediaPath', o->>'mediaPath'))
              from jsonb_array_elements(q.options) o
            ) else null end
          ),
          'answer', sa.answer
        )
        order by aq.sequence
      ) as questions
    from public.assessment_questions aq
    join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
    left join public.assessment_session_answers sa
      on sa.session_id = v_session.id and sa.assessment_question_id = aq.id
    where aq.tenant_id = p_tenant_id and aq.assessment_id = v_session.assessment_id
  ) qs;
end;
$$;

revoke all on function public.get_assessment_session_state(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_assessment_session_state(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- save_assessment_answer - real per-answer server autosave (Resolved
-- Decision 10), an upsert, idempotent, not separately audited. Rejects
-- once the session is no longer in_progress or past expected_ends_at plus
-- the same 30-second grace window submit_assessment_session allows (code
-- review fix - previously this had no grace at all, so an answer typed in
-- the final seconds could fail to autosave even though the auto-submit
-- firing in that same window still succeeded, silently losing it).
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

revoke all on function public.save_assessment_answer(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_assessment_answer(uuid, uuid, uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- send_assessment_session_heartbeat - updates last_seen_at only (Resolved
-- Decision 13). Never drives any auto-block/auto-submit behavior. Only
-- updates while in_progress (code review fix) - without this guard a
-- submitted/expired session's last_seen_at kept advancing, undermining the
-- ICT-support staleness signal Decision 13 relies on.
-- ---------------------------------------------------------------------------

create or replace function public.send_assessment_session_heartbeat(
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

revoke all on function public.send_assessment_session_heartbeat(uuid, uuid) from public, anon, authenticated;
grant execute on function public.send_assessment_session_heartbeat(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- submit_assessment_session - finalizes only (Resolved Decision 14). Sets
-- status='submitted', never computes a score - Story 7.4's job. The exact
-- same RPC handles both an explicit Submit click and an auto-submit-on-
-- timeout call from the client - there is exactly one way a session
-- becomes submitted. A small, fixed, non-client-negotiable grace window
-- covers in-flight requests near the deadline.
-- ---------------------------------------------------------------------------

create or replace function public.submit_assessment_session(
  p_tenant_id uuid,
  p_session_key uuid
)
returns table (id uuid, status text)
language plpgsql
security definer
set search_path = public
as $$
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

revoke all on function public.submit_assessment_session(uuid, uuid) from public, anon, authenticated;
grant execute on function public.submit_assessment_session(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- expire_stale_assessment_sessions - service_role-only auto-expiry
-- backstop (code review fix: no code path ever set status='expired',
-- so a session that missed the 30-second submit grace window - dropped
-- connection, backgrounded tab - was stuck in_progress forever with no
-- way to ever finish, since the unique (tenant_id, assessment_id,
-- student_id) constraint also forbids a fresh attempt). Called by the
-- Inngest workflow right after it flips an assessment to 'completed',
-- sweeping any session still in_progress past its own grace window.
-- force_submit_assessment_session below gives ICT support a way to
-- finalize a student's already-autosaved answers BEFORE this sweep runs,
-- if the student reports the problem in time.
-- ---------------------------------------------------------------------------

create or replace function public.expire_stale_assessment_sessions(
  p_tenant_id uuid,
  p_assessment_id uuid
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
  select mo.id into v_module_id from public.modules mo where mo.slug = 'examinations';

  for v_session in
    update public.assessment_sessions
    set status = 'expired'
    where tenant_id = p_tenant_id
      and assessment_id = p_assessment_id
      and status = 'in_progress'
      and expected_ends_at is not null
      and now() > expected_ends_at + interval '30 seconds'
    returning assessment_sessions.id, assessment_sessions.student_id, assessment_sessions.entry_method
  loop
    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, previous_values, new_values, data
    )
    values (
      p_tenant_id, null, null, null, v_module_id,
      'examinations.assessment_session.expired', 'assessment_session', v_session.id, 'success', 'server_action',
      jsonb_build_object('status', 'in_progress'),
      jsonb_build_object('status', 'expired'),
      jsonb_build_object('description', 'Assessment session was auto-expired after missing the submit grace window.', 'student_id', v_session.student_id, 'entry_method', v_session.entry_method)
    );

    id := v_session.id;
    return next;
  end loop;
end;
$$;

revoke all on function public.expire_stale_assessment_sessions(uuid, uuid) from public, anon, authenticated;
grant execute on function public.expire_stale_assessment_sessions(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- generate_assessment_access_codes - staff-facing, reuses
-- resolve_examination_actor + has_assessment_scope normally (Task 1's one
-- RPC that does). Eligible = within the assessment's own academic scope
-- AND has no student_accounts row (Resolved Decision 8). Idempotent per
-- student - re-running skips any student who already has a code that is
-- either redeemed or still unexpired; only a student whose code both
-- expired AND was never redeemed is eligible for a fresh one (code review
-- fix: the previous check only looked at "unexpired AND unredeemed",
-- which meant an ALREADY-redeemed student was never excluded and silently
-- got a fresh, unredeemed code on every re-run).
--
-- Code/PIN generation uses pgcrypto's gen_random_bytes (a CSPRNG), not
-- Postgres's plain random(), matching the entropy pgcrypto already
-- provides for the hash two lines below (code review fix). A collision
-- against a DIFFERENT student's still-valid code (the separate
-- unique (tenant_id, code) constraint, not the on-conflict target below)
-- retries with a fresh code instead of aborting the whole batch loop
-- (code review fix).
-- ---------------------------------------------------------------------------

create or replace function public.generate_assessment_access_codes(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid
)
returns table (student_id uuid, code text, pin text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_assessment public.assessments%rowtype;
  v_student record;
  v_code text;
  v_pin text;
  v_pin_bytes bytea;
  v_id uuid;
  v_code_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_i integer;
  v_attempt integer;
  v_max_attempts constant integer := 10;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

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

  for v_student in
    select s.id
    from public.students s
    where s.tenant_id = p_tenant_id
      and s.status = 'active'
      and (v_assessment.academic_level_id is null or s.academic_level_id = v_assessment.academic_level_id)
      and (v_assessment.department_id is null or s.department_id = v_assessment.department_id)
      and not exists (
        select 1 from public.student_accounts sac
        where sac.student_id = s.id and sac.tenant_id = p_tenant_id
      )
      and not exists (
        select 1 from public.assessment_access_codes aac
        where aac.tenant_id = p_tenant_id
          and aac.assessment_id = p_assessment_id
          and aac.student_id = s.id
          and (aac.redeemed_at is not null or aac.expires_at > now())
      )
  loop
    v_id := null;

    for v_attempt in 1..v_max_attempts loop
      v_code := '';
      for v_i in 1..8 loop
        v_code := v_code || substr(v_code_chars, 1 + (get_byte(gen_random_bytes(1), 0) % length(v_code_chars)), 1);
      end loop;
      v_pin_bytes := gen_random_bytes(4);
      v_pin := lpad((
        (
          (get_byte(v_pin_bytes, 0)::bigint << 24) |
          (get_byte(v_pin_bytes, 1)::bigint << 16) |
          (get_byte(v_pin_bytes, 2)::bigint << 8) |
          get_byte(v_pin_bytes, 3)::bigint
        ) % 1000000
      )::text, 6, '0');

      begin
        insert into public.assessment_access_codes (
          tenant_id, assessment_id, student_id, code, pin_hash, expires_at, failed_pin_attempts, locked_until
        )
        values (
          p_tenant_id, p_assessment_id, v_student.id, v_code, crypt(v_pin, gen_salt('bf')),
          coalesce(v_assessment.scheduled_closes_at, now() + interval '30 days'), 0, null
        )
        on conflict (tenant_id, assessment_id, student_id) do update
        set code = excluded.code, pin_hash = excluded.pin_hash, expires_at = excluded.expires_at,
            redeemed_at = null, failed_pin_attempts = 0, locked_until = null
        returning assessment_access_codes.id into v_id;

        exit;
      exception
        when unique_violation then
          v_id := null;
      end;
    end loop;

    if v_id is null then
      raise exception 'EXAMINATION_ACCESS_CODE_GENERATION_FAILED';
    end if;

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, new_values, data
    )
    values (
      p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
      'examinations.assessment_access_code.created', 'assessment_access_code', v_id, 'success', 'server_action',
      jsonb_build_object('assessment_id', p_assessment_id, 'student_id', v_student.id),
      jsonb_build_object('description', 'Access code was generated for a student through the examinations RPC.')
    );

    student_id := v_student.id;
    code := v_code;
    pin := v_pin;
    return next;
  end loop;
end;
$$;

revoke all on function public.generate_assessment_access_codes(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.generate_assessment_access_codes(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- get_assessment_session_support_view - staff-facing, gated by the new
-- narrow examinations.assessment_session.support permission (Resolved
-- Decision 9). Returns status/timestamps only - never
-- assessment_session_answers content - satisfying AC3's "without granting
-- ICT grading authority" literally.
-- ---------------------------------------------------------------------------

create or replace function public.get_assessment_session_support_view(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_session_id uuid
)
returns table (
  id uuid,
  assessment_id uuid,
  student_id uuid,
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
declare
  v_actor record;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment_session.support');

  return query
  select s.id, s.assessment_id, s.student_id, s.entry_method, s.status, s.started_at, s.submitted_at, s.last_seen_at, s.expected_ends_at
  from public.assessment_sessions s
  where s.id = p_session_id and s.tenant_id = p_tenant_id;
end;
$$;

revoke all on function public.get_assessment_session_support_view(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.get_assessment_session_support_view(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- list_assessment_sessions_for_support - the browsable counterpart to
-- get_assessment_session_support_view, same permission gate, same
-- answer-content-free column set - an ICT support actor needs to see every
-- session under an assessment to find the one they're recovering, not just
-- look one up by an id they'd have no way to already know.
-- ---------------------------------------------------------------------------

create or replace function public.list_assessment_sessions_for_support(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid
)
returns table (
  id uuid,
  assessment_id uuid,
  student_id uuid,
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
declare
  v_actor record;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment_session.support');

  return query
  select s.id, s.assessment_id, s.student_id, s.entry_method, s.status, s.started_at, s.submitted_at, s.last_seen_at, s.expected_ends_at
  from public.assessment_sessions s
  where s.tenant_id = p_tenant_id and s.assessment_id = p_assessment_id
  order by s.started_at desc nulls last;
end;
$$;

revoke all on function public.list_assessment_sessions_for_support(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.list_assessment_sessions_for_support(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- force_submit_assessment_session - staff-facing, same
-- examinations.assessment_session.support gate as the read-only support
-- view above (code review fix, pairs with expire_stale_assessment_sessions
-- to close the "no recovery path" gap: this lets ICT finalize a student's
-- already-autosaved answers even after the submit grace window has
-- passed, as long as the auto-expire sweep hasn't already run first).
-- Deliberately bypasses the time-window check entirely - that is the
-- whole point of this RPC, a human override of the normal deadline.
-- ---------------------------------------------------------------------------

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

revoke all on function public.force_submit_assessment_session(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.force_submit_assessment_session(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- remove_assessment_question forward-fix (000060 is pushed to remote -
-- verified via `npx supabase migration list` before this migration was
-- written, so it is forward-fixed here via create or replace, never edited
-- in place). Adds a dependent-guard against assessment_session_answers,
-- mirroring 7.1/7.2's established dependent-delete-guard pattern
-- (delete_fee_category's exact precedent). Necessary, not redundant: a
-- session can exist while assessments.status is still 'scheduled' (the lag
-- window before the Inngest workflow flips it to 'active'), and
-- remove_assessment_question's existing draft/scheduled-only editability
-- check does not by itself prevent removing a question a student has
-- already answered during that window.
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
