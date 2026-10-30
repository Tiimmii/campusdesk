-- S17-6 (Epic 13, Story 13.6): Attendance notifications.
--
-- Routes through the EXISTING Notification Engine (Epic 10, Story 10.4) -
-- notifications/create_notification/list_pending_notification_ids_for_
-- entity/the Inngest email job are all already built. 'attendance' has
-- been a valid notifications.category value since 000139's original table
-- definition - reserved, never inserted until this story.
--
-- Real simplifying discovery, confirmed by directly reading all four
-- attendance-recording RPCs: only record_attendance (manual entry) can
-- ever write status='absent' - record_qr_attendance/record_device_
-- attendance/record_fingerprint_attendance all hardcode the literal
-- 'present' in their own upsert (a scan/match IS the presence signal).
-- The absence-notification hook touches exactly one RPC.
--
-- Both record_attendance and create_notification are redefined here via
-- `create or replace function` with their EXACT EXISTING signatures
-- unchanged (Postgres function-overload gotcha: a changed arg list creates
-- a new overload, not a replacement) - grants on a function survive
-- `create or replace function` when the signature is unchanged, so no
-- re-grant is needed for either.

-- ---------------------------------------------------------------------------
-- attendance_notification_settings - one row per tenant, mirrors
-- payment_commission_settings' own single-row-per-tenant shape (000145).
-- No row for a tenant = use the hardcoded defaults (3 absences / 30 days)
-- via coalesce in the read path - no backfill/seed needed.
-- ---------------------------------------------------------------------------

create table public.attendance_notification_settings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null unique references public.tenants(id) on delete cascade,
  absence_threshold_count integer not null default 3 check (absence_threshold_count > 0),
  absence_threshold_window_days integer not null default 30 check (absence_threshold_window_days > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger attendance_notification_settings_set_updated_at
before update on public.attendance_notification_settings
for each row execute function public.set_updated_at();

alter table public.attendance_notification_settings enable row level security;
create policy attendance_notification_settings_select_permitted
on public.attendance_notification_settings for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'attendance')
  and public.has_tenant_permission(tenant_id, 'attendance.record.manage')
);
revoke all on public.attendance_notification_settings from public, anon, authenticated;
grant select on public.attendance_notification_settings to authenticated;

comment on table public.attendance_notification_settings is 'Story 13.6 - one row per tenant, configuring the absence-count/day-window that triggers a threshold-crossed notification (AC2). No row = use the hardcoded 3/30 default (get_attendance_notification_settings). Writes only via set_attendance_notification_settings.';

-- ---------------------------------------------------------------------------
-- get_attendance_notification_settings
-- ---------------------------------------------------------------------------

create or replace function public.get_attendance_notification_settings(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  absence_threshold_count integer,
  absence_threshold_window_days integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
begin
  select * into v_actor from public.resolve_attendance_actor(p_tenant_id, p_tenant_slug, 'attendance.record.manage');

  return query
  select
    coalesce(s.absence_threshold_count, 3),
    coalesce(s.absence_threshold_window_days, 30)
  from (select 1) as d
  left join public.attendance_notification_settings s on s.tenant_id = p_tenant_id;
end;
$$;

revoke all on function public.get_attendance_notification_settings(uuid, text) from public, anon, authenticated;
grant execute on function public.get_attendance_notification_settings(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- set_attendance_notification_settings
-- ---------------------------------------------------------------------------

create or replace function public.set_attendance_notification_settings(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_absence_threshold_count integer,
  p_absence_threshold_window_days integer
)
returns table (
  absence_threshold_count integer,
  absence_threshold_window_days integer
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
begin
  select * into v_actor from public.resolve_attendance_actor(p_tenant_id, p_tenant_slug, 'attendance.record.manage');

  if p_absence_threshold_count is null or p_absence_threshold_count <= 0 then
    raise exception 'ATTENDANCE_NOTIFICATION_INVALID_THRESHOLD';
  end if;

  if p_absence_threshold_window_days is null or p_absence_threshold_window_days <= 0 then
    raise exception 'ATTENDANCE_NOTIFICATION_INVALID_WINDOW';
  end if;

  insert into public.attendance_notification_settings (
    tenant_id, absence_threshold_count, absence_threshold_window_days
  )
  values (
    p_tenant_id, p_absence_threshold_count, p_absence_threshold_window_days
  )
  on conflict (tenant_id) do update set
    absence_threshold_count = excluded.absence_threshold_count,
    absence_threshold_window_days = excluded.absence_threshold_window_days,
    updated_at = now();

  return query
  select attendance_notification_settings.absence_threshold_count, attendance_notification_settings.absence_threshold_window_days
  from public.attendance_notification_settings
  where tenant_id = p_tenant_id;
end;
$$;

revoke all on function public.set_attendance_notification_settings(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.set_attendance_notification_settings(uuid, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Extend create_notification's module-gating case statement (Scope
-- Decision 4) - latest body copied forward from 000161 (NOT 000139 -
-- confirmed via grep this is the current definition), adding exactly one
-- line.
-- ---------------------------------------------------------------------------

create or replace function public.create_notification(
  p_tenant_id uuid,
  p_recipient_profile_id uuid,
  p_category text,
  p_title text,
  p_body text,
  p_action_url text,
  p_related_entity_type text,
  p_related_entity_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_module_slug text;
  v_id uuid;
begin
  v_module_slug := case p_category
    when 'examination' then 'examinations'
    when 'payment' then 'finance'
    when 'admissions' then 'admissions'
    when 'role_approval' then 'custom_role_templates'
    when 'attendance' then 'attendance'
    else null
  end;

  if v_module_slug is null or not public.has_active_tenant_module(p_tenant_id, v_module_slug) then
    return null;
  end if;

  insert into public.notifications (
    tenant_id, recipient_profile_id, category, title, body, action_url, related_entity_type, related_entity_id
  )
  values (
    p_tenant_id, p_recipient_profile_id, p_category, p_title, p_body, p_action_url, p_related_entity_type, p_related_entity_id
  )
  returning id into v_id;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- notify_attendance_absence - internal helper, not callable directly
-- (mirrors attendance_report_base's own "internal helper" precedent,
-- Story 13.5). Resolves the union recipient set (Scope Decision 8),
-- creates the "marked absent" notification for each, then evaluates the
-- threshold and creates a second notification type if just crossed.
-- ---------------------------------------------------------------------------

create or replace function public.notify_attendance_absence(
  p_tenant_id uuid,
  p_student_id uuid,
  p_session_id uuid,
  p_academic_level_id uuid,
  p_department_id uuid,
  p_session_date date,
  p_actor_profile_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student public.students%rowtype;
  v_recipient record;
  v_threshold_count integer;
  v_window_days integer;
  v_absence_count integer;
  v_threshold_crossed boolean;
begin
  select * into v_student from public.students where id = p_student_id and tenant_id = p_tenant_id;

  -- Threshold check (AC2, Scope Decision 7) computed ONCE, before the
  -- recipient loop - "has this absence pushed the trailing-window count to
  -- EXACTLY the configured threshold" is independent of which recipient is
  -- being notified, so it's a plain boolean decided up front rather than
  -- re-evaluated per recipient. Settings read directly from the table (not
  -- via get_attendance_notification_settings) - that RPC re-runs
  -- resolve_attendance_actor's own permission/tenant checks for an actor
  -- already fully resolved by record_attendance above; an internal helper
  -- reads the table, it doesn't re-authorize an already-authorized call.
  select coalesce(s.absence_threshold_count, 3), coalesce(s.absence_threshold_window_days, 30)
  into v_threshold_count, v_window_days
  from (select 1) as d
  left join public.attendance_notification_settings s on s.tenant_id = p_tenant_id;

  -- Counts absence RECORDS, not distinct days (Scope Decision 7's own
  -- "total 'absent' records" wording) - a student absent from more than
  -- one subject/session on the same calendar day counts once per record,
  -- not once per day. A deliberate, simple interpretation consistent with
  -- Story 13.5's own attendance-rate calculations (also record-based),
  -- not a distinct-day count.
  select count(*)
  into v_absence_count
  from public.attendance_records ar
  join public.attendance_sessions s on s.id = ar.attendance_session_id
  where ar.tenant_id = p_tenant_id
    and ar.student_id = p_student_id
    and ar.status = 'absent'
    and s.session_date between (p_session_date - (v_window_days - 1)) and p_session_date;

  -- Known, deliberately deferred limitation (raised independently by two
  -- review layers, logged to deferred-work.md): exact equality means that
  -- if an admin LOWERS the threshold after a student's running count has
  -- already passed the new, lower value, the count will keep growing
  -- past it without ever equaling it again, and the alert never fires for
  -- that student under the new setting. A `>= threshold now, < threshold
  -- one call ago` boundary check was considered and rejected - under a
  -- CONSTANT threshold with single-absence increments per call (the only
  -- way this helper ever runs), `v_absence_count - 1` is mathematically
  -- just `v_absence_count - 1` using the CURRENT setting, not a true
  -- historical snapshot of what the threshold was at an earlier count -
  -- so that check is exactly equivalent to plain equality and would not
  -- have actually fixed this scenario, only added complexity. A real fix
  -- needs persistent per-student state (e.g. "last threshold level this
  -- student was notified at"), which is schema work beyond this story's
  -- own scope - not attempted here.
  v_threshold_crossed := (v_absence_count = v_threshold_count);

  -- Scope Decision 8: the UNION of (a) every guardian linked to this
  -- student with an activated account (mirrors record_payment's own
  -- exact precedent query) and (b) every active staff member whose OWN
  -- membership scope covers this session's level/department (a new
  -- per-row inversion of has_attendance_scope's conditions, scoped by
  -- m.scope rather than auth.uid()), unioned with every active
  -- school_administrator/hod tenant-wide regardless of scope (mirrors
  -- submit_assessment_for_review's own role-slug-loop precedent, 000165).
  -- Resolved once, written once - both notification types (this loop's
  -- own "marked absent" and the conditional "threshold crossed" below)
  -- share the identical recipient set, per Scope Decision 8's own text.
  for v_recipient in
    -- Code review fix: self-exclusion was previously only applied to the
    -- staff/admin branch below - a staff member who is ALSO a linked
    -- guardian of this same student (a realistic case: a Teacher whose
    -- own child attends the same school) would still have been notified
    -- through this guardian branch about an absence they just recorded
    -- themselves. Excluded here too, for the same reason.
    select ga.user_profile_id
    from public.student_guardians sg
    join public.guardian_accounts ga on ga.guardian_id = sg.guardian_id and ga.tenant_id = p_tenant_id
    where sg.tenant_id = p_tenant_id
      and sg.student_id = p_student_id
      and ga.user_profile_id is distinct from p_actor_profile_id

    union

    select up.id as user_profile_id
    from public.memberships m
    join public.role_templates rt on rt.id = m.role_template_id
    join public.user_profiles up on up.id = m.user_profile_id
    where m.tenant_id = p_tenant_id
      and m.status = 'active'
      and m.deleted_at is null
      and up.status = 'active'
      and up.deleted_at is null
      -- Mirrors submit_assessment_for_review's own established precedent
      -- (000165): never notify the staff member who just performed the
      -- action themselves.
      and up.id is distinct from p_actor_profile_id
      and (
        rt.slug in ('school_administrator', 'hod')
        or m.scope = '"*"'::jsonb
        or m.scope -> 'academicLevelIds' = 'true'::jsonb
        or m.scope -> 'departmentIds' = 'true'::jsonb
        or m.scope ->> 'academicLevelIds' = '*'
        or m.scope ->> 'departmentIds' = '*'
        or (
          m.scope -> 'academicLevelIds' is null
          and m.scope -> 'departmentIds' is null
          and exists (
            select 1
            from public.role_template_permissions rtp
            join public.permissions p on p.id = rtp.permission_id
            where rtp.role_template_id = rt.id
              and p.code = 'attendance.record.manage'
              and rtp.granted = true
          )
        )
        or (
          p_academic_level_id is not null
          and m.scope -> 'academicLevelIds' ? p_academic_level_id::text
        )
        or (
          p_department_id is not null
          and m.scope -> 'departmentIds' ? p_department_id::text
        )
      )
  loop
    perform public.create_notification(
      p_tenant_id,
      v_recipient.user_profile_id,
      'attendance',
      'Student marked absent',
      v_student.first_name || ' ' || v_student.last_name || ' was marked absent on ' || to_char(p_session_date, 'FMMonth FMDD, YYYY') || '.',
      null,
      'attendance_session',
      p_session_id
    );

    if v_threshold_crossed then
      perform public.create_notification(
        p_tenant_id,
        v_recipient.user_profile_id,
        'attendance',
        'Attendance pattern alert',
        v_student.first_name || ' ' || v_student.last_name || ' has reached ' || v_threshold_count || ' absences in the last ' || v_window_days || ' days.',
        null,
        'attendance_session',
        p_session_id
      );
    end if;
  end loop;
end;
$$;

revoke all on function public.notify_attendance_absence(uuid, uuid, uuid, uuid, uuid, date, uuid) from public, anon, authenticated;

comment on function public.notify_attendance_absence is 'Internal helper (Story 13.6): resolves the guardian+scoped-staff+admin/hod recipient union (excluding the acting staff member themselves, mirroring submit_assessment_for_review''s own precedent), creates a "marked absent" notification for each, and a "threshold crossed" notification too if this absence pushed the student''s trailing-window count to exactly the configured threshold. Not callable directly - security definer, no grant to authenticated. Called only from record_attendance.';

-- ---------------------------------------------------------------------------
-- Extend record_attendance (Scope Decision 2/3/5) - SAME signature,
-- copied forward from 000168 (the only prior definition), adding
-- pre-write-status capture + the notify_attendance_absence call on a
-- genuine transition into 'absent'.
-- ---------------------------------------------------------------------------

create or replace function public.record_attendance(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_subject_id uuid,
  p_academic_level_id uuid,
  p_department_id uuid,
  p_session_date date,
  p_entries jsonb
)
returns table (attendance_session_id uuid, recorded_count integer)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_session_id uuid;
  v_entry jsonb;
  v_student_id uuid;
  v_status text;
  v_previous_status text;
  v_recorded_count integer := 0;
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

  if p_entries is null or jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) = 0 then
    raise exception 'ATTENDANCE_ENTRIES_REQUIRED';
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

  for v_entry in
    select distinct on (elem->>'studentId') elem
    from jsonb_array_elements(p_entries) with ordinality as t(elem, ord)
    order by elem->>'studentId', ord desc
  loop
    v_student_id := nullif(v_entry->>'studentId', '')::uuid;
    v_status := v_entry->>'status';

    if v_student_id is null then
      raise exception 'ATTENDANCE_INVALID_ENTRY_STUDENT';
    end if;

    if v_status is null or v_status not in ('present', 'absent', 'late') then
      raise exception 'ATTENDANCE_INVALID_ENTRY_STATUS';
    end if;

    if not exists (
      select 1
      from public.students st
      where st.id = v_student_id
        and st.tenant_id = p_tenant_id
        and st.status = 'active'
        and st.academic_level_id = p_academic_level_id
        and (p_department_id is null or st.department_id = p_department_id)
    ) then
      raise exception 'ATTENDANCE_STUDENT_NOT_IN_ROSTER';
    end if;

    -- S17-6: capture the pre-write status to detect a genuine transition
    -- INTO 'absent' (Scope Decision 5) - a re-save of an already-'absent'
    -- row must not re-notify.
    select ar.status into v_previous_status
    from public.attendance_records ar
    where ar.attendance_session_id = v_session_id and ar.student_id = v_student_id;

    insert into public.attendance_records (
      tenant_id, attendance_session_id, student_id, status, method, recorded_by_profile_id
    )
    values (
      p_tenant_id, v_session_id, v_student_id, v_status, 'manual', v_actor.actor_profile_id
    )
    on conflict (attendance_session_id, student_id)
    do update set
      status = excluded.status,
      recorded_by_profile_id = excluded.recorded_by_profile_id,
      updated_at = now();

    if v_status = 'absent' and v_previous_status is distinct from 'absent' then
      perform public.notify_attendance_absence(
        p_tenant_id, v_student_id, v_session_id, p_academic_level_id, p_department_id, p_session_date, v_actor.actor_profile_id
      );
    end if;

    v_recorded_count := v_recorded_count + 1;
  end loop;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'attendance.recorded', 'attendance_session', v_session_id, 'success', 'server_action',
    jsonb_build_object('attendance_session_id', v_session_id, 'entry_count', v_recorded_count)
  );

  return query select v_session_id, v_recorded_count;
end;
$$;
