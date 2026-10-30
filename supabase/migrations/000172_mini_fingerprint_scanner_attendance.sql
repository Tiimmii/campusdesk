-- S17-4 (Epic 13, Story 13.4): Mini fingerprint scanner enrollment and
-- attendance.
--
-- The "capture-only" hardware category architecture.md SS5.4 explicitly
-- separates from 13.3's self-matching devices: a mini scanner cannot
-- identify anyone by itself - it only captures a print, which is sent
-- here for server-side matching. First Epic 13 story that actually
-- receives biometric data.
--
-- A mini scanner is a peripheral on a logged-in staff member's own
-- computer, not a standalone always-on machine - this reuses
-- attendance-intake's existing JWT-authenticated shape (a new
-- record-fingerprint-scan action, added in a later migration/deploy step
-- to the Edge Function itself, not here), NOT 13.3's device-credential
-- system.
--
-- Templates encrypted at rest via Supabase Vault + pgcrypto
-- (extensions.pgp_sym_encrypt/pgp_sym_decrypt) - confirmed via direct
-- testing during story creation that both extensions are available in
-- this project. One master secret in vault.secrets holds the key; the
-- raw key never leaves Postgres, and a decrypted template never leaves
-- its own RPC's execution.
--
-- Matching is deliberately exact-string comparison against decrypted
-- templates (architecture.md defers the real matching algorithm/library
-- to whichever vendor a school eventually buys - no real hardware exists
-- yet). The agreed simulation plan (project memory) uses a synthetic-
-- but-consistent capture value per student, so exact-match comparison is
-- a real, meaningful matching step for that shape.
--
-- OQ-20 (PRD SS7 - biometric consent flow/retention period) is still
-- open - confirmed with the user directly during story creation: build a
-- consent-timestamp gate + on-demand hard-delete only, no automatic
-- retention/expiry timer. Also confirmed: no new permission code -
-- reuses attendance.record.manage, matching every other Epic 13
-- admin/setup action.

-- ---------------------------------------------------------------------------
-- attendance_records.method widened to accept 'fingerprint' (narrow-then-
-- widen pattern, every prior Epic 13 story has followed it).
-- ---------------------------------------------------------------------------

alter table public.attendance_records drop constraint attendance_records_method_check;
alter table public.attendance_records add constraint attendance_records_method_check
check (method in ('manual', 'qr', 'device', 'fingerprint'));

-- ---------------------------------------------------------------------------
-- One-time Vault secret bootstrap (Scope Decision 4) - idempotent, safe
-- to re-run on every deploy/reset.
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'fingerprint_template_key') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'fingerprint_template_key',
      'Master key for student_fingerprint_enrollments.template_encrypted (pgcrypto pgp_sym_encrypt/decrypt). Never referenced outside a security definer RPC.'
    );
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- student_fingerprint_enrollments - one active encrypted template per
-- student (Scope Decision 11 - a second enrollment while one exists is
-- blocked, not silently replaced).
-- ---------------------------------------------------------------------------

create table public.student_fingerprint_enrollments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  template_encrypted bytea not null,
  consent_captured_at timestamptz not null,
  consent_captured_by_profile_id uuid references public.user_profiles(id) on delete set null,
  enrolled_by_profile_id uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint uidx_student_fingerprint_enrollments_student unique (tenant_id, student_id)
);

create index idx_student_fingerprint_enrollments_tenant on public.student_fingerprint_enrollments (tenant_id);

alter table public.student_fingerprint_enrollments enable row level security;

-- Scope-aware SELECT-only policy, mirrors attendance_devices' own shape
-- (13.3) - template_encrypted stays encrypted regardless of RLS, but no
-- policy here ever needs to decrypt it; only the RPCs below do.
create policy student_fingerprint_enrollments_select_permitted
on public.student_fingerprint_enrollments for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'attendance')
  and public.has_tenant_permission(tenant_id, 'attendance.record.manage')
  and exists (
    select 1 from public.students st
    where st.id = student_fingerprint_enrollments.student_id
      and st.tenant_id = student_fingerprint_enrollments.tenant_id
      and public.has_student_scope(st.tenant_id, st.academic_level_id, st.department_id)
  )
);
revoke all on public.student_fingerprint_enrollments from public, anon, authenticated;
-- Code review fix: a blanket table-level SELECT grant let any client
-- satisfying the RLS policy above run
-- `.from("student_fingerprint_enrollments").select("template_encrypted")`
-- directly and read the raw encrypted biometric ciphertext out of the
-- platform entirely - nothing in this codebase's own client code actually
-- needs that (list_fingerprint_enrollment_candidates, a security-definer
-- RPC, is the only "who is enrolled" read path). Column-level privileges
-- keep every other column readable (matching the RLS policy's own scope
-- check) while never exposing template_encrypted outside the RPC
-- boundary.
grant select (
  id, tenant_id, student_id, consent_captured_at,
  consent_captured_by_profile_id, enrolled_by_profile_id, created_at
) on public.student_fingerprint_enrollments to authenticated;

-- ---------------------------------------------------------------------------
-- enroll_student_fingerprint - Task 2, Subtask 2.1.
-- ---------------------------------------------------------------------------

create or replace function public.enroll_student_fingerprint(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid,
  p_consent_confirmed boolean,
  p_capture text
)
returns table (student_id uuid, enrolled_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_student public.students%rowtype;
  v_template_key text;
  v_enrolled_at timestamptz := now();
  v_existing_enrollment record;
  v_existing_decrypted text;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ATTENDANCE_PROFILE_REQUIRED';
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
    raise exception 'ATTENDANCE_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'ATTENDANCE_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ATTENDANCE_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'attendance') then
    raise exception 'ATTENDANCE_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'attendance.record.manage') then
    raise exception 'ATTENDANCE_FORBIDDEN';
  end if;

  select st.* into v_student
  from public.students st
  where st.id = p_student_id
    and st.tenant_id = p_tenant_id
    and st.deleted_at is null
  for update;

  if not found then
    raise exception 'ATTENDANCE_STUDENT_NOT_FOUND';
  end if;

  if not public.has_student_scope(p_tenant_id, v_student.academic_level_id, v_student.department_id) then
    raise exception 'ATTENDANCE_FORBIDDEN';
  end if;

  -- AC3: enrollment is blocked outright with no consent - no template is
  -- ever written.
  if p_consent_confirmed is not true then
    raise exception 'ATTENDANCE_FINGERPRINT_CONSENT_REQUIRED';
  end if;

  if p_capture is null or length(p_capture) = 0 then
    raise exception 'ATTENDANCE_FINGERPRINT_CAPTURE_REQUIRED';
  end if;

  if exists (
    select 1 from public.student_fingerprint_enrollments sfe
    where sfe.tenant_id = p_tenant_id and sfe.student_id = p_student_id
  ) then
    raise exception 'ATTENDANCE_FINGERPRINT_ALREADY_ENROLLED';
  end if;

  select decrypted_secret into v_template_key
  from vault.decrypted_secrets
  where name = 'fingerprint_template_key';

  if v_template_key is null then
    raise exception 'ATTENDANCE_FINGERPRINT_KEY_NOT_CONFIGURED';
  end if;

  -- Code review fix: nothing previously stopped two different students in
  -- the same tenant from being enrolled with an identical capture - at
  -- match time (record_fingerprint_attendance) the first row the planner
  -- visits would silently win with no ambiguity error, attributing a scan
  -- to the wrong student. Reject a colliding capture up front instead of
  -- allowing an enrollment that can never be reliably matched. The
  -- decrypt-failure handler only wraps the decrypt call itself - the
  -- collision raise below it is a sibling statement, never nested inside
  -- that handler, so it can't be swallowed by "when others".
  for v_existing_enrollment in
    select sfe.template_encrypted
    from public.student_fingerprint_enrollments sfe
    where sfe.tenant_id = p_tenant_id
  loop
    begin
      v_existing_decrypted := extensions.pgp_sym_decrypt(v_existing_enrollment.template_encrypted, v_template_key);
    exception
      when others then
        -- An unrelated existing row failing to decrypt must not block a
        -- new, unrelated enrollment - same per-row isolation as the
        -- matching loop in record_fingerprint_attendance.
        continue;
    end;

    if v_existing_decrypted = p_capture then
      raise exception 'ATTENDANCE_FINGERPRINT_CAPTURE_COLLISION';
    end if;
  end loop;

  insert into public.student_fingerprint_enrollments (
    tenant_id, student_id, template_encrypted, consent_captured_at,
    consent_captured_by_profile_id, enrolled_by_profile_id
  )
  values (
    p_tenant_id, p_student_id, extensions.pgp_sym_encrypt(p_capture, v_template_key),
    v_enrolled_at, v_actor_profile_id, v_actor_profile_id
  );

  select mo.id into v_module_id
  from public.modules mo
  where mo.slug = 'attendance'
    and mo.is_active = true;

  -- The audit data payload never contains p_capture or the encrypted
  -- template - only identifiers.
  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id,
    (select m.id from public.memberships m where m.tenant_id = p_tenant_id and m.user_profile_id = v_actor_profile_id and m.status = 'active' and m.deleted_at is null limit 1),
    v_module_id,
    'attendance.fingerprint_enrolled', 'student', p_student_id, 'success', 'server_action',
    jsonb_build_object('student_id', p_student_id, 'consent_captured_at', v_enrolled_at)
  );

  return query select p_student_id, v_enrolled_at;
end;
$$;

revoke all on function public.enroll_student_fingerprint(uuid, text, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.enroll_student_fingerprint(uuid, text, uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------------
-- revoke_student_fingerprint_enrollment - Task 2, Subtask 2.2. Hard-
-- deletes the row (Scope Decision 9 - "guarantee deletion," not a
-- soft-revoke flag like attendance_devices' own revoke).
-- ---------------------------------------------------------------------------

create or replace function public.revoke_student_fingerprint_enrollment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid
)
returns table (student_id uuid, deleted boolean)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_student public.students%rowtype;
  v_deleted_count integer;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ATTENDANCE_PROFILE_REQUIRED';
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
    raise exception 'ATTENDANCE_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'ATTENDANCE_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ATTENDANCE_TENANT_NOT_ACTIVE';
  end if;

  -- Code review fix: enroll_student_fingerprint gates on this; revoke and
  -- list (below) must use the "same auth gate" - the exact bug class
  -- 13.3's own review already caught once this sprint on
  -- list_attendance_devices/revoke_attendance_device. Without it, a
  -- tenant that disabled the attendance module can still have a
  -- student's biometric enrollment deleted (or the roster browsed,
  -- below) through these RPCs.
  if not public.has_active_tenant_module(p_tenant_id, 'attendance') then
    raise exception 'ATTENDANCE_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'attendance.record.manage') then
    raise exception 'ATTENDANCE_FORBIDDEN';
  end if;

  select st.* into v_student
  from public.students st
  where st.id = p_student_id
    and st.tenant_id = p_tenant_id
    and st.deleted_at is null;

  if not found then
    raise exception 'ATTENDANCE_STUDENT_NOT_FOUND';
  end if;

  if not public.has_student_scope(p_tenant_id, v_student.academic_level_id, v_student.department_id) then
    raise exception 'ATTENDANCE_FORBIDDEN';
  end if;

  delete from public.student_fingerprint_enrollments
  where tenant_id = p_tenant_id and student_id = p_student_id;

  get diagnostics v_deleted_count = row_count;

  -- Code review fix: a retried/duplicate revoke call (network retry,
  -- double form-submit) used to hit the same hard error as a genuinely
  -- never-enrolled student. Scope is already re-verified above, so
  -- treating "nothing to delete" as an idempotent success here doesn't
  -- skip any authorization check - matches revoke_attendance_device's
  -- own review-fixed idempotency (13.3).
  if v_deleted_count = 0 then
    return query select p_student_id, true;
    return;
  end if;

  select mo.id into v_module_id
  from public.modules mo
  where mo.slug = 'attendance'
    and mo.is_active = true;

  -- Contains only the student id - never the template.
  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id,
    (select m.id from public.memberships m where m.tenant_id = p_tenant_id and m.user_profile_id = v_actor_profile_id and m.status = 'active' and m.deleted_at is null limit 1),
    v_module_id,
    'attendance.fingerprint_enrollment_deleted', 'student', p_student_id, 'success', 'server_action',
    jsonb_build_object('student_id', p_student_id)
  );

  return query select p_student_id, true;
end;
$$;

revoke all on function public.revoke_student_fingerprint_enrollment(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.revoke_student_fingerprint_enrollment(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- record_fingerprint_attendance - Task 2, Subtask 2.3. The candidate set
-- is roster-scoped (AC2's own "scoped to students expected in that
-- class/event") - never the whole tenant's enrolled population. A capture
-- matching no candidate returns matched:false rather than raising - a
-- clean, expected outcome (an unenrolled visitor pressing the scanner),
-- not an error.
-- ---------------------------------------------------------------------------

create or replace function public.record_fingerprint_attendance(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_subject_id uuid,
  p_academic_level_id uuid,
  p_department_id uuid,
  p_session_date date,
  p_capture text
)
returns table (
  attendance_session_id uuid,
  student_id uuid,
  student_first_name text,
  student_last_name text,
  already_recorded boolean,
  matched boolean
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_template_key text;
  v_candidate record;
  v_matched_student public.students%rowtype;
  v_session_id uuid;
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

  if p_capture is null or length(p_capture) = 0 then
    raise exception 'ATTENDANCE_FINGERPRINT_CAPTURE_REQUIRED';
  end if;

  select decrypted_secret into v_template_key
  from vault.decrypted_secrets
  where name = 'fingerprint_template_key';

  if v_template_key is null then
    raise exception 'ATTENDANCE_FINGERPRINT_KEY_NOT_CONFIGURED';
  end if;

  -- Candidate set: enrolled AND roster-eligible for this exact slot
  -- (same active/academic_level/department rule every other recording
  -- RPC uses) - never the whole tenant's enrolled population.
  --
  -- Code review fixes, two related issues in this loop:
  -- 1. pgp_sym_decrypt had no exception handler - one corrupted/
  --    incompatible template row aborted the ENTIRE call, breaking
  --    scanning for every other candidate in the roster, not just the
  --    bad row. Caught per-candidate and skipped instead.
  -- 2. The loop used to `exit` on the first match, so response time
  --    varied with how many candidates were checked before a match (or
  --    the full roster size when there was none) - a timing side-channel
  --    analogous to the one 13.3's review fixed on the device-key bcrypt
  --    lookup. Every eligible candidate is now decrypted/compared
  --    unconditionally so the work done - and therefore the timing - no
  --    longer depends on match position or existence.
  for v_candidate in
    select st.*
    from public.students st
    join public.student_fingerprint_enrollments sfe
      on sfe.tenant_id = st.tenant_id and sfe.student_id = st.id
    where st.tenant_id = p_tenant_id
      and st.status = 'active'
      and st.academic_level_id = p_academic_level_id
      and (p_department_id is null or st.department_id is not distinct from p_department_id)
  loop
    declare
      v_template_encrypted bytea;
      v_decrypted text;
    begin
      select sfe.template_encrypted into v_template_encrypted
      from public.student_fingerprint_enrollments sfe
      where sfe.tenant_id = p_tenant_id and sfe.student_id = v_candidate.id;

      begin
        v_decrypted := extensions.pgp_sym_decrypt(v_template_encrypted, v_template_key);
      exception
        when others then
          continue;
      end;

      if v_decrypted = p_capture and v_matched_student.id is null then
        v_matched_student := v_candidate;
      end if;
    end;
  end loop;

  if v_matched_student.id is null then
    -- Code review fix: every other outcome here (enroll, revoke, a
    -- matched scan) writes an audit_events row - a no-match capture used
    -- to return silently with no trace at all, the one outcome worth
    -- seeing for a biometric-adjacent feature (someone probing the
    -- scanner, or a misconfigured device). Never contains the raw
    -- capture, matching every other audit insert in this feature.
    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, data
    )
    values (
      p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
      'attendance.fingerprint_scan_no_match', 'attendance_session', null, 'failure', 'server_action',
      jsonb_build_object(
        'subject_id', p_subject_id, 'academic_level_id', p_academic_level_id, 'department_id', p_department_id
      )
    );
    return query select null::uuid, null::uuid, null::text, null::text, false, false;
    return;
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

  select (ar.status = 'present') into v_already_recorded
  from public.attendance_records ar
  where ar.attendance_session_id = v_session_id
    and ar.student_id = v_matched_student.id
  for update;

  v_already_recorded := coalesce(v_already_recorded, false);

  insert into public.attendance_records (
    tenant_id, attendance_session_id, student_id, status, method, recorded_by_profile_id
  )
  values (
    p_tenant_id, v_session_id, v_matched_student.id, 'present', 'fingerprint', v_actor.actor_profile_id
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
    jsonb_build_object('attendance_session_id', v_session_id, 'student_id', v_matched_student.id, 'method', 'fingerprint')
  );

  return query select v_session_id, v_matched_student.id, v_matched_student.first_name, v_matched_student.last_name, v_already_recorded, true;
end;
$$;

revoke all on function public.record_fingerprint_attendance(uuid, text, uuid, uuid, uuid, date, text) from public, anon, authenticated;
grant execute on function public.record_fingerprint_attendance(uuid, text, uuid, uuid, uuid, date, text) to authenticated;

-- ---------------------------------------------------------------------------
-- list_fingerprint_enrollment_candidates - Task 4 support RPC, discovered
-- as a load-bearing requirement while implementing the enrollment UI (not
-- buildable without a way to pick which student to enroll). Gated on
-- attendance.record.manage (not a Records permission - Subtask 4.1's own
-- placement decision), mirroring examinations' own
-- list_assessment_access_code_candidates search shape.
-- ---------------------------------------------------------------------------

create or replace function public.list_fingerprint_enrollment_candidates(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_search text
)
returns table (
  student_id uuid,
  first_name text,
  last_name text,
  admission_number text,
  already_enrolled boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_search text := nullif(trim(coalesce(p_search, '')), '');
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ATTENDANCE_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ATTENDANCE_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'ATTENDANCE_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ATTENDANCE_TENANT_NOT_ACTIVE';
  end if;

  -- Code review fix: same "same auth gate as enroll" gap as
  -- revoke_student_fingerprint_enrollment above.
  if not public.has_active_tenant_module(p_tenant_id, 'attendance') then
    raise exception 'ATTENDANCE_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'attendance.record.manage') then
    raise exception 'ATTENDANCE_FORBIDDEN';
  end if;

  -- Code review fix: a literal '%'/'_'/'\' in the search term used to be
  -- interpreted as an ILIKE wildcard instead of a literal character (e.g.
  -- searching for a name containing "_" matched any single character
  -- there instead). Escape pattern metacharacters before building the
  -- wildcard pattern.
  if v_search is not null then
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  end if;

  return query
  select
    st.id, st.first_name, st.last_name, st.admission_number,
    (sfe.id is not null)
  from public.students st
  left join public.student_fingerprint_enrollments sfe
    on sfe.tenant_id = st.tenant_id and sfe.student_id = st.id
  where st.tenant_id = p_tenant_id
    and st.status = 'active'
    and public.has_student_scope(p_tenant_id, st.academic_level_id, st.department_id)
    and (
      v_search is null
      or st.first_name ilike '%' || v_search || '%' escape '\'
      or st.last_name ilike '%' || v_search || '%' escape '\'
      or st.admission_number ilike '%' || v_search || '%' escape '\'
    )
  order by st.last_name, st.first_name
  limit 25;
end;
$$;

revoke all on function public.list_fingerprint_enrollment_candidates(uuid, text, text) from public, anon, authenticated;
grant execute on function public.list_fingerprint_enrollment_candidates(uuid, text, text) to authenticated;
