-- S17-2 (Epic 13, Story 13.2): QR code attendance.
--
-- Adds an opaque, rotatable qr_token to students (Scope Decision 3) - not a
-- new table, since "rotate" just overwrites the column and the old value
-- stops matching anything, satisfying "old token is invalidated" without a
-- revocation list. Widens attendance_records.method to accept 'qr',
-- matching the narrow-then-widened notifications_category_check precedent
-- (000139/000161) 000168 itself flagged this migration would need to
-- follow.
--
-- No new module/permission rows and no role_templates self-sufficiency
-- block needed here - 000168 already seeded attendance.record.read/.manage
-- and every role grant this story's RPCs check; this story reuses
-- records.student.manage (000018) for the token issue/rotate RPC.

-- ---------------------------------------------------------------------------
-- students.qr_token - opaque, generated on demand (Scope Decision 4), never
-- backfilled for the whole existing student base. Partial unique index
-- (not a plain unique constraint) documents that most students won't have
-- one yet.
-- ---------------------------------------------------------------------------

alter table public.students add column qr_token text;

create unique index idx_students_qr_token
on public.students (qr_token)
where qr_token is not null;

-- ---------------------------------------------------------------------------
-- attendance_records.method widened to accept 'qr' (Scope Decision 5).
-- ---------------------------------------------------------------------------

alter table public.attendance_records drop constraint attendance_records_method_check;
alter table public.attendance_records add constraint attendance_records_method_check
check (method in ('manual', 'qr'));

-- ---------------------------------------------------------------------------
-- issue_or_rotate_student_qr_token - Task 2, Subtask 2.1. Gated on
-- records.student.manage (Scope Decision 8), not a new attendance
-- permission - this mutates the students table and is administratively a
-- Records action. Error-code prefix (STUDENT_RECORD_*), module-gate shape,
-- and the has_student_scope re-verification (a security definer function
-- bypasses RLS, so scope must be re-checked explicitly) all copied from
-- create_student_record (000018) for consistency with every other
-- student-mutating RPC in this codebase. Idempotent "ensure issued" when
-- p_force_rotate is false (returns the existing token unchanged if one
-- already exists); a genuine rotation when p_force_rotate is true (AC2) or
-- no token exists yet. Opaque token built from extensions.gen_random_bytes,
-- schema-qualified from day one - 000077 exists specifically because an
-- earlier migration got this wrong (pgcrypto lives in the extensions
-- schema here, not public); do not repeat that bug.
-- ---------------------------------------------------------------------------

create or replace function public.issue_or_rotate_student_qr_token(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid,
  p_force_rotate boolean default false
)
returns table (student_id uuid, qr_token text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_membership_id uuid;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_student public.students%rowtype;
  v_new_token text;
  v_is_rotation boolean := false;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STUDENT_RECORD_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_tenant.id is null then
    raise exception 'STUDENT_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'STUDENT_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STUDENT_RECORD_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'records') then
    raise exception 'STUDENT_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.student.manage') then
    raise exception 'STUDENT_RECORD_FORBIDDEN';
  end if;

  select st.* into v_student
  from public.students st
  where st.id = p_student_id
    and st.tenant_id = p_tenant_id
    and st.deleted_at is null
  for update;

  if not found then
    raise exception 'STUDENT_RECORD_NOT_FOUND';
  end if;

  if not public.has_student_scope(p_tenant_id, v_student.academic_level_id, v_student.department_id) then
    raise exception 'STUDENT_RECORD_SCOPE_DENIED';
  end if;

  -- Code review: a non-active student's card can never actually scan
  -- successfully (record_qr_attendance's own roster rule requires
  -- status = 'active'), so block issuance here rather than silently
  -- printing a card that will always fail at check-in.
  if v_student.status <> 'active' then
    raise exception 'STUDENT_RECORD_STUDENT_NOT_ACTIVE';
  end if;

  if v_student.qr_token is not null and not p_force_rotate then
    return query select p_student_id, v_student.qr_token;
    return;
  end if;

  v_is_rotation := v_student.qr_token is not null;

  loop
    v_new_token := encode(extensions.gen_random_bytes(24), 'hex');
    exit when not exists (select 1 from public.students st where st.qr_token = v_new_token);
  end loop;

  update public.students
  set qr_token = v_new_token
  where id = p_student_id;

  select m.id into v_membership_id
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id into v_module_id
  from public.modules mo
  where mo.slug = 'records'
    and mo.is_active = true;

  if v_is_rotation then
    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, data
    )
    values (
      p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_module_id,
      'attendance.qr_token_rotated', 'student', p_student_id, 'success', 'server_action',
      jsonb_build_object('student_id', p_student_id)
    );
  end if;

  return query select p_student_id, v_new_token;
end;
$$;

revoke all on function public.issue_or_rotate_student_qr_token(uuid, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.issue_or_rotate_student_qr_token(uuid, text, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- issue_or_rotate_student_qr_tokens_batch - Code review fix. Bulk "ensure
-- issued" for AC3's bulk ID-card printing, replacing what was originally a
-- per-student sequential loop of issue_or_rotate_student_qr_token calls
-- from the Server Action (up to 100 round-trips, no rollback if a later
-- student in the loop failed). Same auth/error-code shape as the
-- single-student RPC, checked once, then every student in p_student_ids is
-- validated and issued inside this ONE function - a single transaction, so
-- a failure on any student (not found, wrong tenant, out of scope,
-- non-active) rolls back the whole batch instead of leaving earlier
-- students with a durably-issued token and no card ever produced.
-- ---------------------------------------------------------------------------

create or replace function public.issue_or_rotate_student_qr_tokens_batch(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_ids uuid[]
)
returns table (student_id uuid, qr_token text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_student public.students%rowtype;
  v_student_id uuid;
  v_new_token text;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STUDENT_RECORD_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_tenant.id is null then
    raise exception 'STUDENT_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'STUDENT_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STUDENT_RECORD_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'records') then
    raise exception 'STUDENT_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.student.manage') then
    raise exception 'STUDENT_RECORD_FORBIDDEN';
  end if;

  -- This batch RPC only ever "ensures issued" (never a forced rotation -
  -- callers needing AC2's explicit regenerate keep using the single-student
  -- issue_or_rotate_student_qr_token with p_force_rotate=true), so - same
  -- as that RPC's own convention - no audit_events row is written here:
  -- first-time issuance is not the security-relevant event AC2 cares
  -- about, only an actual rotation is.
  --
  -- Dedupe the input (Code review: a duplicate id in the caller's array
  -- must not be treated as two students).
  for v_student_id in select distinct s from unnest(p_student_ids) as s loop
    select st.* into v_student
    from public.students st
    where st.id = v_student_id
      and st.tenant_id = p_tenant_id
      and st.deleted_at is null
    for update;

    if not found then
      raise exception 'STUDENT_RECORD_NOT_FOUND';
    end if;

    if not public.has_student_scope(p_tenant_id, v_student.academic_level_id, v_student.department_id) then
      raise exception 'STUDENT_RECORD_SCOPE_DENIED';
    end if;

    if v_student.status <> 'active' then
      raise exception 'STUDENT_RECORD_STUDENT_NOT_ACTIVE';
    end if;

    if v_student.qr_token is not null then
      student_id := v_student.id;
      qr_token := v_student.qr_token;
      return next;
      continue;
    end if;

    loop
      v_new_token := encode(extensions.gen_random_bytes(24), 'hex');
      exit when not exists (select 1 from public.students st where st.qr_token = v_new_token);
    end loop;

    update public.students
    set qr_token = v_new_token
    where id = v_student.id;

    student_id := v_student.id;
    qr_token := v_new_token;
    return next;
  end loop;

  return;
end;
$$;

revoke all on function public.issue_or_rotate_student_qr_tokens_batch(uuid, text, uuid[]) from public, anon, authenticated;
grant execute on function public.issue_or_rotate_student_qr_tokens_batch(uuid, text, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- record_qr_attendance - Task 2, Subtask 2.2. Resolves the scanned token to
-- a student, validates that student against the same roster-eligibility
-- rule record_attendance already uses (Scope Decision 9), resolves-or-
-- creates the session exactly as record_attendance does, then upserts a
-- 'present'/'qr' attendance_records row. Idempotent re-scan (Scope
-- Decision 10): a student already recorded present for this session is
-- reported via already_recorded = true rather than erroring or duplicating.
-- ---------------------------------------------------------------------------

create or replace function public.record_qr_attendance(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_qr_token text,
  p_subject_id uuid,
  p_academic_level_id uuid,
  p_department_id uuid,
  p_session_date date
)
returns table (
  attendance_session_id uuid,
  student_id uuid,
  student_first_name text,
  student_last_name text,
  already_recorded boolean
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_session_id uuid;
  v_student public.students%rowtype;
  v_already_recorded boolean := false;
begin
  select * into v_actor from public.resolve_attendance_actor(p_tenant_id, p_tenant_slug, 'attendance.record.manage');

  if p_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = p_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_INVALID_SUBJECT';
  end if;

  if p_academic_level_id is null or not exists (
    select 1 from public.academic_levels al where al.id = p_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_INVALID_ACADEMIC_LEVEL';
  end if;

  if p_department_id is not null and not exists (
    select 1 from public.departments d where d.id = p_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_INVALID_DEPARTMENT';
  end if;

  if not public.has_attendance_scope(p_tenant_id, p_academic_level_id, p_department_id) then
    raise exception 'ATTENDANCE_FORBIDDEN';
  end if;

  if p_session_date is null then
    raise exception 'ATTENDANCE_SESSION_DATE_REQUIRED';
  end if;

  if p_session_date > current_date then
    raise exception 'ATTENDANCE_SESSION_DATE_IN_FUTURE';
  end if;

  if p_qr_token is null or length(p_qr_token) = 0 then
    raise exception 'ATTENDANCE_QR_TOKEN_INVALID';
  end if;

  select st.* into v_student
  from public.students st
  where st.qr_token = p_qr_token
    and st.tenant_id = p_tenant_id
    and st.deleted_at is null;

  if not found then
    raise exception 'ATTENDANCE_QR_TOKEN_INVALID';
  end if;

  -- Roster validation (Scope Decision 9, same rule record_attendance uses
  -- per manually-marked entry): the scanned student must actually be
  -- expected in this session - active, matching academic_level_id, and
  -- (department_id is null or matching department_id).
  --
  -- Code review fix: "v_student.department_id = p_department_id" alone is
  -- a NULL-propagation bug - when the session IS department-scoped
  -- (p_department_id is not null) but the student has no department set
  -- (v_student.department_id is null), that comparison evaluates to SQL
  -- NULL (not false), and "if not (... and NULL)" silently skips the raise
  -- in PL/pgSQL, letting a department-less student bypass a department-
  -- scoped session's roster check entirely. "is not distinct from" is the
  -- null-safe equality that actually rejects that case.
  if not (
    v_student.status = 'active'
    and v_student.academic_level_id = p_academic_level_id
    and (p_department_id is null or v_student.department_id is not distinct from p_department_id)
  ) then
    raise exception 'ATTENDANCE_QR_STUDENT_NOT_IN_ROSTER';
  end if;

  insert into public.attendance_sessions (
    tenant_id, subject_id, academic_level_id, department_id, session_date, created_by_profile_id
  )
  values (
    p_tenant_id, p_subject_id, p_academic_level_id, p_department_id, p_session_date, v_actor.actor_profile_id
  )
  on conflict (tenant_id, subject_id, academic_level_id, coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid), session_date)
  do update set updated_at = now()
  returning attendance_sessions.id into v_session_id;

  -- Code review fix, two related bugs in one place:
  --
  -- 1. This pre-check SELECT (no lock) raced against a concurrent scan of
  --    the same card: two near-simultaneous scans could both read "not
  --    present yet" and both report already_recorded = false. "for
  --    update" locks an existing row here so a second, truly concurrent
  --    scan blocks until the first commits, then reads the now-current
  --    row - closing that race for the common repeat-scan case.
  -- 2. The old check only counted method = 'qr' as "already recorded", so
  --    a student already marked present via 13.1's MANUAL entry evaluated
  --    already_recorded = false, and the unconditional "method = 'qr'"
  --    below silently overwrote that record's method (and
  --    recorded_by_profile_id) - destroying exactly the manual/qr
  --    distinction this migration's own header comment says method exists
  --    to preserve for 13.5's future cross-method reporting.
  select (ar.status = 'present') into v_already_recorded
  from public.attendance_records ar
  where ar.attendance_session_id = v_session_id
    and ar.student_id = v_student.id
  for update;

  v_already_recorded := coalesce(v_already_recorded, false);

  insert into public.attendance_records (
    tenant_id, attendance_session_id, student_id, status, method, recorded_by_profile_id
  )
  values (
    p_tenant_id, v_session_id, v_student.id, 'present', 'qr', v_actor.actor_profile_id
  )
  on conflict (attendance_session_id, student_id)
  do update set
    status = 'present',
    method = case
      when v_already_recorded then attendance_records.method
      else excluded.method
    end,
    recorded_by_profile_id = case
      when v_already_recorded then attendance_records.recorded_by_profile_id
      else excluded.recorded_by_profile_id
    end,
    updated_at = now();

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'attendance.recorded', 'attendance_session', v_session_id, 'success', 'server_action',
    jsonb_build_object('attendance_session_id', v_session_id, 'student_id', v_student.id, 'method', 'qr')
  );

  return query select v_session_id, v_student.id, v_student.first_name, v_student.last_name, v_already_recorded;
end;
$$;

revoke all on function public.record_qr_attendance(uuid, text, text, uuid, uuid, uuid, date) from public, anon, authenticated;
grant execute on function public.record_qr_attendance(uuid, text, text, uuid, uuid, uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- get_students_for_id_cards - Code review fix. The id-cards Edge Function
-- (Task 4, Subtask 4.3) originally read students via a plain RLS-gated
-- `.from("students").select(...)` on the caller's forwarded JWT, trusting
-- RLS's `records.student.read` policy as its "trust boundary" - but that
-- only requires .read, not the .manage this action actually needs (per
-- Subtask 4.3's own instruction to "forward-and-revalidate
-- records.student.manage the same way Task 3 does for
-- attendance.record.manage"). Since Edge Functions with verify_jwt=true
-- are reachable by any authenticated caller regardless of the Server
-- Action's own gate, a Teacher (records.student.read but not .manage per
-- 000018's seeded grants) could call the function directly and read any
-- in-scope student's live qr_token. This RPC is security definer and does
-- the real .manage + tenant-status check itself, matching every other
-- RPC in this story - the Edge Function now calls this instead of
-- reading the table directly. Also fixes two smaller findings from the
-- same review: dedupes p_student_ids (a duplicate id no longer causes a
-- false "not found in scope" row-count mismatch) and returns rows in the
-- caller's requested order (cards print in the order they were selected).
-- ---------------------------------------------------------------------------

create or replace function public.get_students_for_id_cards(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_ids uuid[]
)
returns table (
  id uuid,
  first_name text,
  last_name text,
  admission_number text,
  qr_token text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STUDENT_RECORD_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'STUDENT_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'STUDENT_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STUDENT_RECORD_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'records') then
    raise exception 'STUDENT_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.student.manage') then
    raise exception 'STUDENT_RECORD_FORBIDDEN';
  end if;

  return query
  with req as (
    select u.student_id, min(u.ord) as ord
    from unnest(p_student_ids) with ordinality as u(student_id, ord)
    group by u.student_id
  )
  select st.id, st.first_name, st.last_name, st.admission_number, st.qr_token
  from req
  join public.students st on st.id = req.student_id
  where st.tenant_id = p_tenant_id
    and st.deleted_at is null
    and public.has_student_scope(p_tenant_id, st.academic_level_id, st.department_id)
  order by req.ord;
end;
$$;

revoke all on function public.get_students_for_id_cards(uuid, text, uuid[]) from public, anon, authenticated;
grant execute on function public.get_students_for_id_cards(uuid, text, uuid[]) to authenticated;
