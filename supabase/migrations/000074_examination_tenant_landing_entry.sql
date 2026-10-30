-- Tenant-level exam landing page (/exam/[tenantSlug]): ICT-lab computers
-- currently have to be re-pointed at a fresh /exam/[tenantSlug]/[assessmentId]
-- URL every exam sitting, since that route requires a known assessment id.
-- This migration makes the access-code path derive its assessment from the
-- code alone (already possible - a code is unique per tenant, not per
-- assessment, and its row already carries assessment_id) so a single
-- bookmarked tenant URL with a code+PIN box works for any exam without the
-- caller needing to know which assessment ahead of time. It also adds a
-- companion RPC so an authenticated ("online") student can be shown/routed
-- into their own currently-open assessment(s) from the same landing page.
--
-- ---------------------------------------------------------------------------
-- 1. redeem_assessment_access_code signature change (000061, forward-fixed
-- in 000070, both pushed) - drops p_assessment_id.
--
-- Read the live function body before making this change: p_assessment_id
-- was used in exactly one place, a mismatch check
-- (v_access_code.assessment_id <> p_assessment_id) - every other use in the
-- function already reads v_access_code.assessment_id (looked up from
-- (tenant_id, code) alone), and the function already returns assessment_id
-- in its result row. So this is a narrow, low-risk change: drop the
-- parameter and that one check.
--
-- This is a parameter-list change, not just a body change - `create or
-- replace function` with a different arg list creates a NEW overload
-- instead of replacing the old one (the function-overload gotcha that has
-- bitten this codebase before), so the old 5-arg signature must be
-- explicitly dropped first. Confirmed via `supabase migration list` that
-- this function is granted to service_role only (never exposed via
-- PostgREST to authenticated/anon), so this is purely an internal contract
-- change - only assessment-session-actions.ts's own call site needs to
-- follow.
-- ---------------------------------------------------------------------------

drop function if exists public.redeem_assessment_access_code(uuid, text, uuid, text, text);

create function public.redeem_assessment_access_code(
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

revoke all on function public.redeem_assessment_access_code(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.redeem_assessment_access_code(uuid, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 2. list_student_open_assessments - new. Companion to start_assessment_session
-- for the authenticated/"online" branch of the tenant landing page: an
-- authenticated student may have more than one currently-open, eligible
-- assessment (overlapping windows across subjects), so the landing page
-- needs a list to either auto-continue through (exactly one match) or
-- present as a short personal picker (more than one) - there is no
-- existing "what can this student currently enter" query anywhere.
--
-- Reuses start_assessment_session's exact identity/eligibility resolution
-- (auth.uid() -> active user_profiles -> student_accounts -> active
-- students, then academic_level_id/department_id scope match) rather than
-- calling it, since this returns a set instead of starting one session -
-- assessments RLS requires examinations.assessment.read, which the student
-- role template never holds, so this must run security definer like every
-- other student-facing session RPC in this file. Granted to `authenticated`.
-- (not service_role), matching start_assessment_session's own grant -
-- needs the caller's own session to resolve auth.uid().
--
-- Excludes any assessment the student has already fully submitted (no
-- retakes - nothing left to do there) but does NOT exclude one with an
-- existing in_progress session (that's a legitimate "resume" case the
-- landing page should still route them back into).
-- ---------------------------------------------------------------------------

create function public.list_student_open_assessments(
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
    )
  order by a.scheduled_closes_at asc;
end;
$$;

revoke all on function public.list_student_open_assessments(uuid, text) from public, anon, authenticated;
grant execute on function public.list_student_open_assessments(uuid, text) to authenticated;
