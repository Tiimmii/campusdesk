-- S17-3 (Epic 13, Story 13.3): Self-matching hardware device attendance.
--
-- A self-matching device (a larger dedicated attendance machine) resolves
-- identity locally and sends an already-resolved event straight to a
-- device-facing intake door - no biometric data reaches this platform in
-- this path at all (architecture.md SS5.4). The "resolved identity" a
-- device sends IS the student's existing qr_token (000169/000170) - no
-- new identity concept, no new column. An RFID card (or a biometric
-- machine's own local enrollment) can carry that exact same opaque token,
-- so rotating a student's QR code also correctly invalidates their
-- RFID/device credential, for free.
--
-- Device authentication cannot reuse attendance-intake's JWT-forwarding
-- shape (000169) - a standalone device has no Supabase session at all.
-- Mirrors paystack-webhook's own precedent: a separate, verify_jwt=false
-- Edge Function (attendance-device-intake, this story's own Task 3),
-- authenticated by a per-device credential instead. Device credential
-- shape: a two-part key ({publicId}.{secret}) so the very first lookup is
-- O(1) by public_id, not an O(devices-across-every-tenant) hash-compare
-- scan; the secret half is bcrypt-hashed via extensions.crypt/gen_salt('bf'),
-- matching assessment_access_codes.pin_hash's own precedent (000076/000077)
-- - schema-qualified from day one, since 000077 exists specifically because
-- an earlier migration got that wrong.
--
-- A registered device is bound to a fixed subject/academic_level/
-- department slot at registration time (an Admin action) rather than a
-- live per-scan pick - there's no teacher present at a standalone device,
-- and Epic 17 (Timetable Generation Engine) doesn't exist yet to
-- auto-resolve "what class is scheduled here right now".
--
-- No new module/permission rows needed - 000168 already seeded
-- attendance.record.manage and every role grant this story's RPCs check.

-- ---------------------------------------------------------------------------
-- attendance_records.method widened to accept 'device' (narrow-then-widen
-- pattern, 13.1 Scope Decision 5 / 13.2's own follow of it).
-- ---------------------------------------------------------------------------

alter table public.attendance_records drop constraint attendance_records_method_check;
alter table public.attendance_records add constraint attendance_records_method_check
check (method in ('manual', 'qr', 'device'));

-- ---------------------------------------------------------------------------
-- attendance_devices - a registered self-matching hardware device, bound
-- to a fixed subject/academic_level/department slot at registration time.
-- ---------------------------------------------------------------------------

create table public.attendance_devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  label text not null,
  subject_id uuid not null references public.subjects(id) on delete restrict,
  academic_level_id uuid not null references public.academic_levels(id) on delete restrict,
  department_id uuid references public.departments(id) on delete set null,
  public_id text not null,
  secret_hash text not null,
  status text not null default 'active' check (status in ('active', 'revoked')),
  created_by_profile_id uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create unique index idx_attendance_devices_public_id on public.attendance_devices (public_id);
create index idx_attendance_devices_tenant on public.attendance_devices (tenant_id);

alter table public.attendance_devices enable row level security;

-- Device management is inherently a .manage-level action (no separate
-- .read distinction needed here, unlike attendance recording itself).
create policy attendance_devices_select_permitted
on public.attendance_devices for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'attendance')
  and public.has_tenant_permission(tenant_id, 'attendance.record.manage')
  and public.has_attendance_scope(tenant_id, academic_level_id, department_id)
);
revoke all on public.attendance_devices from public, anon, authenticated;
grant select on public.attendance_devices to authenticated;

-- ---------------------------------------------------------------------------
-- Code review fix: attendance_devices.department_id is on delete set
-- null, matching attendance_sessions.department_id's own shape - but for
-- a device, department_id is an AUTHORIZATION boundary (a null
-- department means "unrestricted," per record_device_attendance's own
-- roster check), not just descriptive metadata like a session's. Without
-- this trigger, deleting a department a device was deliberately scoped
-- to would silently WIDEN that device's access to every department at
-- the same academic level, with no revocation, warning, or audit trail.
-- Resolved decision: auto-revoke instead (fail safe, matching this
-- story's own "revoke, don't silently expand" posture for lost/stolen
-- devices) rather than leaving this as a silent widening or blocking the
-- department delete outright.
-- ---------------------------------------------------------------------------

create or replace function public.revoke_attendance_devices_on_department_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.attendance_devices
  set status = 'revoked', revoked_at = now()
  where department_id = old.id
    and status = 'active';
  return old;
end;
$$;

create trigger revoke_attendance_devices_before_department_delete
before delete on public.departments
for each row execute function public.revoke_attendance_devices_on_department_delete();

-- ---------------------------------------------------------------------------
-- register_attendance_device - Task 2, Subtask 2.1. Generates the device's
-- one-time key ({publicId}.{secret}) - only its bcrypt hash is ever stored,
-- the raw secret is never recoverable after this call returns.
-- ---------------------------------------------------------------------------

create or replace function public.register_attendance_device(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_label text,
  p_subject_id uuid,
  p_academic_level_id uuid,
  p_department_id uuid
)
returns table (device_id uuid, device_key text)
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
  v_label text := nullif(trim(coalesce(p_label, '')), '');
  v_public_id text;
  v_secret text;
  v_device_id uuid;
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

  if v_label is null then
    raise exception 'ATTENDANCE_DEVICE_LABEL_REQUIRED';
  end if;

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

  loop
    v_public_id := encode(extensions.gen_random_bytes(8), 'hex');
    exit when not exists (select 1 from public.attendance_devices ad where ad.public_id = v_public_id);
  end loop;

  v_secret := encode(extensions.gen_random_bytes(32), 'hex');

  insert into public.attendance_devices (
    tenant_id, label, subject_id, academic_level_id, department_id,
    public_id, secret_hash, created_by_profile_id
  )
  values (
    p_tenant_id, v_label, p_subject_id, p_academic_level_id, p_department_id,
    v_public_id, extensions.crypt(v_secret, extensions.gen_salt('bf')), v_actor_profile_id
  )
  returning id into v_device_id;

  select m.id into v_membership_id
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id into v_module_id
  from public.modules mo
  where mo.slug = 'attendance'
    and mo.is_active = true;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_module_id,
    'attendance.device_registered', 'attendance_device', v_device_id, 'success', 'server_action',
    jsonb_build_object('device_id', v_device_id, 'label', v_label)
  );

  return query select v_device_id, v_public_id || '.' || v_secret;
end;
$$;

revoke all on function public.register_attendance_device(uuid, text, text, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.register_attendance_device(uuid, text, text, uuid, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- revoke_attendance_device - Task 2, Subtask 2.2.
-- ---------------------------------------------------------------------------

create or replace function public.revoke_attendance_device(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_device_id uuid
)
returns table (device_id uuid, status text)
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
  v_device public.attendance_devices%rowtype;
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

  -- Code review fix: register_attendance_device gates on this; revoke and
  -- list must use the "same auth gate" per this story's own Subtask 2.2 -
  -- without it, a tenant that disabled the attendance module can still
  -- have its devices listed/revoked through these RPCs (they're security
  -- definer, so RLS's own has_active_tenant_module check on
  -- attendance_devices_select_permitted doesn't apply here either).
  if not public.has_active_tenant_module(p_tenant_id, 'attendance') then
    raise exception 'ATTENDANCE_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'attendance.record.manage') then
    raise exception 'ATTENDANCE_FORBIDDEN';
  end if;

  select * into v_device
  from public.attendance_devices ad
  where ad.id = p_device_id
    and ad.tenant_id = p_tenant_id
  for update;

  if not found then
    raise exception 'ATTENDANCE_DEVICE_NOT_FOUND';
  end if;

  if not public.has_attendance_scope(p_tenant_id, v_device.academic_level_id, v_device.department_id) then
    raise exception 'ATTENDANCE_FORBIDDEN';
  end if;

  if v_device.status <> 'active' then
    -- Code review fix: revoking an already-revoked device used to
    -- silently re-run (overwriting revoked_at with a later timestamp and
    -- inserting a second device_revoked audit event for the same device).
    -- Scope is already re-verified above, so this idempotent return
    -- doesn't skip any authorization check.
    return query select p_device_id, 'revoked'::text;
    return;
  end if;

  update public.attendance_devices
  set status = 'revoked', revoked_at = now()
  where id = p_device_id;

  select m.id into v_membership_id
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id into v_module_id
  from public.modules mo
  where mo.slug = 'attendance'
    and mo.is_active = true;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_module_id,
    'attendance.device_revoked', 'attendance_device', p_device_id, 'success', 'server_action',
    jsonb_build_object('device_id', p_device_id)
  );

  return query select p_device_id, 'revoked'::text;
end;
$$;

revoke all on function public.revoke_attendance_device(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.revoke_attendance_device(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- list_attendance_devices - Task 2, Subtask 2.3. Never returns any device
-- secret - only label/slot/status/timestamps.
-- ---------------------------------------------------------------------------

create or replace function public.list_attendance_devices(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  device_id uuid,
  label text,
  subject_id uuid,
  subject_name text,
  academic_level_id uuid,
  academic_level_name text,
  department_id uuid,
  department_name text,
  status text,
  created_at timestamptz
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

  -- Code review fix: same "same auth gate as register" gap as
  -- revoke_attendance_device above - security definer bypasses RLS, so
  -- this must check module-active itself rather than relying on
  -- attendance_devices_select_permitted's own has_active_tenant_module
  -- check, which this RPC never goes through.
  if not public.has_active_tenant_module(p_tenant_id, 'attendance') then
    raise exception 'ATTENDANCE_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'attendance.record.manage') then
    raise exception 'ATTENDANCE_FORBIDDEN';
  end if;

  return query
  select
    ad.id, ad.label, ad.subject_id, s.name, ad.academic_level_id, al.name,
    ad.department_id, d.name, ad.status, ad.created_at
  from public.attendance_devices ad
  join public.subjects s on s.id = ad.subject_id
  join public.academic_levels al on al.id = ad.academic_level_id
  left join public.departments d on d.id = ad.department_id
  where ad.tenant_id = p_tenant_id
    and public.has_attendance_scope(p_tenant_id, ad.academic_level_id, ad.department_id)
  order by ad.created_at desc;
end;
$$;

revoke all on function public.list_attendance_devices(uuid, text) from public, anon, authenticated;
grant execute on function public.list_attendance_devices(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- record_device_attendance - Task 2, Subtask 2.4. No auth.uid()/actor
-- resolution at all - there is no user session for a standalone device.
-- Called only via the service-role client from attendance-device-intake
-- (grant is to service_role, not authenticated - Subtask 2.5).
-- ---------------------------------------------------------------------------

create or replace function public.record_device_attendance(
  p_device_key text,
  p_qr_token text,
  p_event_timestamp timestamptz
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
  v_dot_pos integer;
  v_public_id text;
  v_secret text;
  v_device public.attendance_devices%rowtype;
  v_student public.students%rowtype;
  v_session_id uuid;
  v_already_recorded boolean := false;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  -- Code review fix: a fixed, public bcrypt test-vector hash (no matching
  -- plaintext secret) - comparing against this on a "device not found"
  -- exercises the same cost-factor bcrypt computation as a real match, so
  -- an unauthenticated caller can't use response timing to enumerate
  -- which public_id values correspond to real devices.
  v_dummy_hash constant text := '$2a$06$DCq7YPn5Rq63x1Lad4cll.TV4S6ytwfsfvkgY8jIutJcO8CE0LDCe';
begin
  if p_device_key is null or p_device_key = '' then
    raise exception 'ATTENDANCE_DEVICE_KEY_INVALID';
  end if;

  v_dot_pos := position('.' in p_device_key);
  if v_dot_pos = 0 then
    raise exception 'ATTENDANCE_DEVICE_KEY_INVALID';
  end if;

  v_public_id := substring(p_device_key from 1 for v_dot_pos - 1);
  v_secret := substring(p_device_key from v_dot_pos + 1);

  select * into v_device
  from public.attendance_devices ad
  where ad.public_id = v_public_id;

  if not found then
    perform extensions.crypt(v_secret, v_dummy_hash);
    raise exception 'ATTENDANCE_DEVICE_KEY_INVALID';
  end if;

  if extensions.crypt(v_secret, v_device.secret_hash) <> v_device.secret_hash then
    raise exception 'ATTENDANCE_DEVICE_KEY_INVALID';
  end if;

  if v_device.status <> 'active' then
    raise exception 'ATTENDANCE_DEVICE_REVOKED';
  end if;

  -- Code review fix: register_attendance_device/revoke_attendance_device/
  -- list_attendance_devices all reject a suspended/non-active tenant or a
  -- disabled attendance module - this RPC (the actual hot path a live
  -- device hits on every scan) had neither check, so a device tied to a
  -- since-suspended tenant (or a tenant that disabled Attendance) could
  -- keep recording attendance indefinitely.
  select * into v_tenant
  from public.tenants t
  where t.id = v_device.tenant_id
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

  if not public.has_active_tenant_module(v_device.tenant_id, 'attendance') then
    raise exception 'ATTENDANCE_MODULE_DISABLED';
  end if;

  if p_event_timestamp is null then
    raise exception 'ATTENDANCE_SESSION_DATE_REQUIRED';
  end if;

  if p_event_timestamp > now() then
    raise exception 'ATTENDANCE_SESSION_DATE_IN_FUTURE';
  end if;

  if p_qr_token is null or length(p_qr_token) = 0 then
    raise exception 'ATTENDANCE_QR_TOKEN_INVALID';
  end if;

  select st.* into v_student
  from public.students st
  where st.qr_token = p_qr_token
    and st.tenant_id = v_device.tenant_id
    and st.deleted_at is null;

  if not found then
    raise exception 'ATTENDANCE_QR_TOKEN_INVALID';
  end if;

  -- Roster validation, same null-safe rule record_qr_attendance's own
  -- review fix established (13.2) - device.department_id can be null
  -- (unrestricted) or set (department-scoped), and a department-less
  -- student must not silently bypass a department-scoped device.
  if not (
    v_student.status = 'active'
    and v_student.academic_level_id = v_device.academic_level_id
    and (v_device.department_id is null or v_student.department_id is not distinct from v_device.department_id)
  ) then
    raise exception 'ATTENDANCE_QR_STUDENT_NOT_IN_ROSTER';
  end if;

  insert into public.attendance_sessions (
    tenant_id, subject_id, academic_level_id, department_id, session_date, created_by_profile_id
  )
  values (
    v_device.tenant_id, v_device.subject_id, v_device.academic_level_id, v_device.department_id,
    date(p_event_timestamp), null
  )
  on conflict (tenant_id, subject_id, academic_level_id, coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid), session_date)
  do update set updated_at = now()
  returning attendance_sessions.id into v_session_id;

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
    v_device.tenant_id, v_session_id, v_student.id, 'present', 'device', null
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

  select mo.id into v_module_id
  from public.modules mo
  where mo.slug = 'attendance'
    and mo.is_active = true;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    v_device.tenant_id, null, null, null, v_module_id,
    'attendance.recorded', 'attendance_session', v_session_id, 'success', 'device',
    jsonb_build_object('attendance_session_id', v_session_id, 'student_id', v_student.id, 'method', 'device', 'device_id', v_device.id)
  );

  return query select v_session_id, v_student.id, v_student.first_name, v_student.last_name, v_already_recorded;
end;
$$;

revoke all on function public.record_device_attendance(text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.record_device_attendance(text, text, timestamptz) to service_role;
