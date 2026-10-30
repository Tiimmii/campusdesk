-- S17-1 (Epic 13, Story 13.1): Manual attendance recording.
--
-- Foundational story for the whole Attendance epic - no `attendance` module,
-- `attendance_sessions`/`attendance_records` tables, or "class/event" concept
-- exist anywhere yet. Every later Attendance story (13.2 QR, 13.3/13.4
-- hardware, 13.5 reporting, 13.6 notifications) is written assuming this
-- foundation already exists.
--
-- "Class/event" = a lightweight attendance_sessions row (subject +
-- academic_level + optional department + date), NOT a full timetable -
-- Epic 17 (Timetable Generation Engine) doesn't exist yet. Roster
-- resolution and the scope helper both mirror examinations' own
-- has_assessment_scope/eligible-student pattern exactly (000060), rather
-- than inventing a new shape.
--
-- Deliberately does NOT build the shared vendor-agnostic attendance intake
-- Edge Function (architecture.md SS5.4) - a Teacher recording attendance is
-- already fully authenticated inside the app, so this is a normal Server
-- Action + security definer RPC. The intake Edge Function becomes 13.2's
-- job (QR), the first story that actually needs an unauthenticated/
-- device-facing entry point.
--
-- Self-sufficiency: on a from-scratch `supabase db reset`, migrations run
-- BEFORE supabase/seeds/001_platform_catalog.sql, so this migration
-- inserts its own copy of the module row AND the specific role_templates
-- rows its role_template_permissions mapping depends on (exact values from
-- the seed file), matching 000137_broadcast_credit_ledger.sql's own
-- documented fix for this exact class of bug - skipping this reproduces
-- the "permissions never actually attached to any role on a fresh reset"
-- failure mode.

-- ---------------------------------------------------------------------------
-- Module
-- ---------------------------------------------------------------------------

with module_rows(slug, display_name, description, category, is_future_domain) as (
  values
    ('attendance', 'Attendance', 'Manual, QR-code, and hardware-based student attendance recording, reporting, and notifications.', 'domain', false)
)
insert into public.modules (slug, display_name, description, category, is_future_domain)
select slug, display_name, description, category, is_future_domain
from module_rows
on conflict (slug) do update
set display_name = excluded.display_name,
    description = excluded.description,
    category = excluded.category,
    is_future_domain = excluded.is_future_domain,
    updated_at = now();

-- ---------------------------------------------------------------------------
-- Role templates this migration's own role_template_permissions mapping
-- depends on (see header comment) - exact canonical values from
-- supabase/seeds/001_platform_catalog.sql.
-- ---------------------------------------------------------------------------

-- role_templates.slug is no longer globally unique as of 000162 (Story
-- 12.2 split it into two partial indexes: uidx_role_templates_slug_system
-- for system templates, uidx_role_templates_tenant_slug for tenant-owned
-- ones) - `on conflict (slug)` alone (000137's own original shape, written
-- before that change) no longer matches any single constraint and raises
-- SQLSTATE 42P10. These are system templates (tenant_id is null), so the
-- conflict target must repeat that partial index's own WHERE clause.
-- Code review fix: hod/teacher previously used made-up display_name/
-- description text instead of the actual canonical seed values - on a
-- database that already has the real seed applied (production), this
-- on-conflict-do-update would have silently overwritten the live HOD
-- role's display_name and both roles' descriptions with the wrong text,
-- with nothing to revert it afterward. A local `db reset` masked this
-- because the seed file runs AFTER migrations and re-corrects it. Values
-- below are copied verbatim from supabase/seeds/001_platform_catalog.sql.
with role_rows(slug, display_name, description, template_scope, display_order) as (
  values
    ('school_administrator', 'School Administrator', 'Primary school administrator for tenant setup and operations.', 'tenant', 20),
    ('ict_administrator', 'ICT Administrator', 'School technical administrator for users, access, and configuration support.', 'tenant', 30),
    ('hod', 'HOD', 'Head of department with academic oversight within assigned scope.', 'tenant', 40),
    ('teacher', 'Teacher', 'Teacher with academic responsibilities within assigned scope.', 'tenant', 50)
)
insert into public.role_templates (slug, display_name, description, template_scope, is_system_template, is_assignable, display_order)
select slug, display_name, description, template_scope, true, true, display_order
from role_rows
on conflict (slug) where tenant_id is null do update
set display_name = excluded.display_name,
    description = excluded.description,
    template_scope = excluded.template_scope,
    is_system_template = true,
    is_assignable = true,
    display_order = excluded.display_order,
    updated_at = now();

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('attendance.record.read', 'attendance', 'record', 'read', 'Read tenant attendance records within assigned scope.', 'sensitive'),
    ('attendance.record.manage', 'attendance', 'record', 'manage', 'Record and correct tenant attendance within assigned scope.', 'sensitive')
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

-- Both codes granted to every one of the four roles above (Scope Decision
-- 7 - a .manage-only teacher would be unable to even SELECT the roster/
-- records they just wrote, since the RLS policies below check .read).
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'attendance.record.read', true),
    ('school_administrator', 'attendance.record.manage', true),
    ('ict_administrator', 'attendance.record.read', true),
    ('ict_administrator', 'attendance.record.manage', true),
    ('hod', 'attendance.record.read', true),
    ('hod', 'attendance.record.manage', true),
    ('teacher', 'attendance.record.read', true),
    ('teacher', 'attendance.record.manage', true)
)
-- Code review fix: `rt.tenant_id is null` is required here, not optional -
-- Custom Role Templates (Epic 12) now lets a tenant create its own role
-- whose slug happens to collide with a system template's (e.g. naming one
-- "Teacher"); without this filter the join could match BOTH the system
-- role and a colliding tenant-owned one, silently granting that tenant's
-- custom role attendance.record.* permissions it was never meant to have.
insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select rt.id, p.id, true, mr.locked
from mapping_rows mr
join public.role_templates rt on rt.slug = mr.role_slug and rt.tenant_id is null
join public.permissions p on p.code = mr.permission_code
on conflict (role_template_id, permission_id) do update
set granted = excluded.granted,
    locked = excluded.locked,
    updated_at = now();

-- ---------------------------------------------------------------------------
-- resolve_attendance_actor - byte-for-byte mirror of resolve_examination_
-- actor (000059), substituting the module slug and error-code prefix.
-- ---------------------------------------------------------------------------

create or replace function public.resolve_attendance_actor(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_permission_code text
)
returns table (
  actor_profile_id uuid,
  actor_auth_user_id uuid,
  membership_id uuid,
  module_id uuid
)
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

  if not public.has_tenant_permission(p_tenant_id, p_permission_code) then
    raise exception 'ATTENDANCE_FORBIDDEN';
  end if;

  select m.id
  into v_membership_id
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_module_id
  from public.modules mo
  where mo.slug = 'attendance'
    and mo.is_active = true;

  if v_module_id is null then
    raise exception 'ATTENDANCE_AUDIT_MODULE_NOT_FOUND';
  end if;

  return query select v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_module_id;
end;
$$;

revoke all on function public.resolve_attendance_actor(uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- has_attendance_scope - byte-for-byte mirror of has_assessment_scope
-- (000060), substituting the unrestricted-check permission to
-- attendance.record.manage.
-- ---------------------------------------------------------------------------

create or replace function public.has_attendance_scope(
  target_tenant_id uuid,
  target_academic_level_id uuid,
  target_department_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.memberships m
    join public.user_profiles up on up.id = m.user_profile_id
    join public.role_templates rt on rt.id = m.role_template_id
    where m.tenant_id = target_tenant_id
      and up.auth_user_id = auth.uid()
      and up.status = 'active'
      and up.deleted_at is null
      and m.status = 'active'
      and m.deleted_at is null
      and (
        m.scope = '"*"'::jsonb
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
          target_academic_level_id is not null
          and m.scope -> 'academicLevelIds' ? target_academic_level_id::text
        )
        or (
          target_department_id is not null
          and m.scope -> 'departmentIds' ? target_department_id::text
        )
        or (
          target_academic_level_id is null
          and target_department_id is null
          and exists (
            select 1
            from public.role_template_permissions rtp
            join public.permissions p on p.id = rtp.permission_id
            where rtp.role_template_id = rt.id
              and p.code = 'attendance.record.manage'
              and rtp.granted = true
          )
        )
      )
  )
$$;

comment on function public.has_attendance_scope(uuid, uuid, uuid)
is 'Stable RLS helper: true if the authenticated actor''s membership scope for target_tenant_id is unrestricted (no academicLevelIds/departmentIds populated, requires attendance.record.manage) or explicitly includes the target session''s academic_level_id or department_id. Byte-for-byte mirror of has_assessment_scope (000060).';

-- ---------------------------------------------------------------------------
-- attendance_sessions - "class/event", Scope Decision 2. Uniqueness on
-- (tenant, subject, academic_level, department, date) enforces AC2's
-- "revisits it" behavior at the database level - coalesce() needed because
-- Postgres unique indexes treat every null as distinct, so two "no
-- department" sessions for the same subject/level/date would otherwise
-- both succeed.
-- ---------------------------------------------------------------------------

create table public.attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete restrict,
  academic_level_id uuid not null references public.academic_levels(id) on delete restrict,
  department_id uuid references public.departments(id) on delete set null,
  session_date date not null,
  created_by_profile_id uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index idx_attendance_sessions_unique_slot on public.attendance_sessions (
  tenant_id, subject_id, academic_level_id,
  coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid),
  session_date
);
create index idx_attendance_sessions_tenant_date on public.attendance_sessions (tenant_id, session_date);

create trigger attendance_sessions_set_updated_at
before update on public.attendance_sessions
for each row execute function public.set_updated_at();

alter table public.attendance_sessions enable row level security;
create policy attendance_sessions_select_permitted
on public.attendance_sessions for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'attendance')
  and public.has_tenant_permission(tenant_id, 'attendance.record.read')
  and public.has_attendance_scope(tenant_id, academic_level_id, department_id)
);
revoke all on public.attendance_sessions from public, anon, authenticated;
grant select on public.attendance_sessions to authenticated;

-- ---------------------------------------------------------------------------
-- attendance_records - Scope Decision 4 (status: present/absent/late only)
-- and Scope Decision 5 (method column from day one, constrained to
-- 'manual' here - 13.2/13.3/13.4 each widen this check constraint when
-- they add their own method, matching notifications_category_check's own
-- established narrow-then-widened precedent, 000139/000161).
-- ---------------------------------------------------------------------------

create table public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  attendance_session_id uuid not null references public.attendance_sessions(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  status text not null check (status in ('present', 'absent', 'late')),
  method text not null check (method in ('manual')),
  recorded_by_profile_id uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint attendance_records_session_student_key unique (attendance_session_id, student_id)
);

create index idx_attendance_records_tenant_session on public.attendance_records (tenant_id, attendance_session_id);
create index idx_attendance_records_tenant_student on public.attendance_records (tenant_id, student_id);

create trigger attendance_records_set_updated_at
before update on public.attendance_records
for each row execute function public.set_updated_at();

alter table public.attendance_records enable row level security;
create policy attendance_records_select_permitted
on public.attendance_records for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'attendance')
  and public.has_tenant_permission(tenant_id, 'attendance.record.read')
  and exists (
    select 1
    from public.attendance_sessions s
    where s.id = attendance_records.attendance_session_id
      and public.has_attendance_scope(tenant_id, s.academic_level_id, s.department_id)
  )
);
revoke all on public.attendance_records from public, anon, authenticated;
grant select on public.attendance_records to authenticated;

-- ---------------------------------------------------------------------------
-- record_attendance - Task 2, Subtask 2.2. Resolves or creates the session
-- (the unique index above makes this a safe insert-on-conflict), then
-- upserts one attendance_records row per entry, validated against the
-- session's own expected roster (Scope Decision 3) - a studentId outside
-- that roster is rejected, not silently recorded. One audit_events row
-- per call (not per student), matching this codebase's "one audit event
-- per RPC invocation" convention.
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

  -- Code review fix: attendance can't be taken for a class that hasn't
  -- happened yet. Deliberately no lower bound (backfilling an old class
  -- is a legitimate, unbounded use case with no stated policy to enforce
  -- here) - only rejecting the nonsensical "future" case.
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

  -- Code review fix: dedupe by studentId before looping - the RPC is
  -- directly callable by any authenticated client, not only through this
  -- feature's own UI (whose object-keyed `marks` state naturally can't
  -- contain a duplicate studentId), so a caller listing the same student
  -- twice would otherwise inflate recorded_count beyond the real number
  -- of distinct students actually written. `ordinality desc` keeps the
  -- LAST occurrence per student, matching the same "last value wins"
  -- semantics the upsert below already has.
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

    -- Roster validation (Scope Decision 3): the student must actually be
    -- expected in this session - active, matching academic_level_id, and
    -- (department_id is null or matching department_id).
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

revoke all on function public.record_attendance(uuid, text, uuid, uuid, uuid, date, jsonb) from public, anon, authenticated;
grant execute on function public.record_attendance(uuid, text, uuid, uuid, uuid, date, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- list_attendance_session - Task 2, Subtask 2.3. Returns the full expected
-- roster (Scope Decision 3) for the given subject/level/department/date,
-- each row carrying its existing attendance_records status if the session
-- already exists and that student was already recorded, null otherwise -
-- so a Teacher can distinguish "not yet recorded" from "recorded present"
-- (AC2).
-- ---------------------------------------------------------------------------

create or replace function public.list_attendance_session(
  p_tenant_id uuid,
  p_tenant_slug text,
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
  status text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_session_id uuid;
begin
  select * into v_actor from public.resolve_attendance_actor(p_tenant_id, p_tenant_slug, 'attendance.record.read');

  -- Code review fix: record_attendance validates subject/level/department
  -- belong to this tenant before proceeding; this read path was silently
  -- skipping the same check and just degrading to an empty roster for a
  -- mismatched id instead of a clear rejection.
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

  select s.id into v_session_id
  from public.attendance_sessions s
  where s.tenant_id = p_tenant_id
    and s.subject_id = p_subject_id
    and s.academic_level_id = p_academic_level_id
    and (
      (p_department_id is null and s.department_id is null)
      or s.department_id = p_department_id
    )
    and s.session_date = p_session_date;

  return query
  select
    v_session_id,
    st.id,
    st.first_name,
    st.last_name,
    ar.status
  from public.students st
  left join public.attendance_records ar
    on ar.attendance_session_id = v_session_id
    and ar.student_id = st.id
  where st.tenant_id = p_tenant_id
    and st.status = 'active'
    and st.academic_level_id = p_academic_level_id
    and (p_department_id is null or st.department_id = p_department_id)
  order by st.last_name, st.first_name;
end;
$$;

revoke all on function public.list_attendance_session(uuid, text, uuid, uuid, uuid, date) from public, anon, authenticated;
grant execute on function public.list_attendance_session(uuid, text, uuid, uuid, uuid, date) to authenticated;
