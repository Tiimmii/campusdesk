-- S17-7 (Epic 13, Story 13.7): Parent attendance visibility.
--
-- Net-new scope added after Epic 13's original 6 stories shipped, at the
-- user's own explicit request during manual testing (Scope Decision 1).
--
-- Numbering note: the story's own Project Structure Notes suggested
-- 000175, written before this same session's live Records-avatars
-- follow-up claimed 000175/000176 - this is the real next-available
-- number, confirmed via `npx supabase migration list` before writing
-- anything (the established project habit after this exact class of
-- mistake recurred earlier).
--
-- Two independent pieces, bundled in one migration matching 000174's own
-- precedent (settings table + RPCs + consuming-RPC changes together):
--
-- 1. attendance_parent_visibility_settings (Scope Decision 2) - one row
--    per tenant, mirrors attendance_notification_settings' (000174) own
--    shape exactly. A SEPARATE table, not a bolted-on column - distinct
--    access-control concern from notification thresholds.
--
-- 2. Two new self-service RPCs (Scope Decision 3) mirroring
--    get_own_linked_students' (000122) exact auth.uid()-based actor-
--    resolution shape - NOT resolve_attendance_actor, since a parent
--    holds no attendance.* permission code at all. Gated instead by (a)
--    being a resolvable guardian with a linked student and (b) the new
--    settings row's enabled flag. No has_attendance_scope concept applies
--    (Scope Decision 4) - a parent's access is already fully scoped by
--    the guardian/student relationship itself.

-- ---------------------------------------------------------------------------
-- attendance_parent_visibility_settings
-- ---------------------------------------------------------------------------

create table public.attendance_parent_visibility_settings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null unique references public.tenants(id) on delete cascade,
  enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger attendance_parent_visibility_settings_set_updated_at
before update on public.attendance_parent_visibility_settings
for each row execute function public.set_updated_at();

alter table public.attendance_parent_visibility_settings enable row level security;
create policy attendance_parent_visibility_settings_select_permitted
on public.attendance_parent_visibility_settings for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'attendance')
  and public.has_tenant_permission(tenant_id, 'attendance.record.manage')
);
revoke all on public.attendance_parent_visibility_settings from public, anon, authenticated;
grant select on public.attendance_parent_visibility_settings to authenticated;

comment on table public.attendance_parent_visibility_settings is 'Story 13.7 - one row per tenant, controlling whether parents/guardians can view their linked children''s attendance (AC3). No row = disabled (get_attendance_parent_visibility_setting). Writes only via set_attendance_parent_visibility_setting. Separate from attendance_notification_settings (000174) - a distinct access-control concern, not a notification threshold.';

-- ---------------------------------------------------------------------------
-- get_attendance_parent_visibility_setting / set_attendance_parent_visibility_setting
-- Admin-facing, gated on attendance.record.manage via resolve_attendance_actor
-- - mirrors get/set_attendance_notification_settings (000174) exactly.
-- ---------------------------------------------------------------------------

create or replace function public.get_attendance_parent_visibility_setting(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (enabled boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
begin
  select * into v_actor from public.resolve_attendance_actor(p_tenant_id, p_tenant_slug, 'attendance.record.manage');

  return query
  select coalesce(pvs.enabled, false)
  from (select 1) as d
  left join public.attendance_parent_visibility_settings pvs on pvs.tenant_id = p_tenant_id;
end;
$$;

revoke all on function public.get_attendance_parent_visibility_setting(uuid, text) from public, anon, authenticated;
grant execute on function public.get_attendance_parent_visibility_setting(uuid, text) to authenticated;

create or replace function public.set_attendance_parent_visibility_setting(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_enabled boolean
)
returns table (enabled boolean)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
begin
  select * into v_actor from public.resolve_attendance_actor(p_tenant_id, p_tenant_slug, 'attendance.record.manage');

  if p_enabled is null then
    raise exception 'ATTENDANCE_VISIBILITY_INVALID_ENABLED';
  end if;

  insert into public.attendance_parent_visibility_settings (tenant_id, enabled)
  values (p_tenant_id, p_enabled)
  on conflict (tenant_id) do update set
    enabled = excluded.enabled,
    updated_at = now();

  return query
  select attendance_parent_visibility_settings.enabled
  from public.attendance_parent_visibility_settings
  where tenant_id = p_tenant_id;
end;
$$;

revoke all on function public.set_attendance_parent_visibility_setting(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.set_attendance_parent_visibility_setting(uuid, text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- get_own_linked_students_attendance_summary - Task 2, Subtask 2.1.
-- Actor resolution copied from get_own_linked_students (000122), not
-- resolve_attendance_actor - a parent holds no attendance.* permission.
-- Students-first with a LEFT JOIN LATERAL aggregate, mirroring
-- list_student_attendance_summary's (000173) own fix: a linked child with
-- zero recorded entries in range must still appear with
-- attendance_rate: null, not be omitted. No has_attendance_scope anywhere
-- (Scope Decision 4) and no student-status filter beyond 'active' (Scope
-- Decision 10 - this is a browsing view, not a historical report).
-- ---------------------------------------------------------------------------

create or replace function public.get_own_linked_students_attendance_summary(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_from_date date,
  p_to_date date
)
returns table (
  student_id uuid,
  first_name text,
  last_name text,
  present_count integer,
  absent_count integer,
  late_count integer,
  total_recorded integer,
  attendance_rate numeric
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_user_id uuid := auth.uid();
  v_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_guardian_account public.guardian_accounts%rowtype;
  v_visibility_enabled boolean;
begin
  if v_auth_user_id is null then
    raise exception 'ATTENDANCE_VISIBILITY_AUTH_REQUIRED';
  end if;

  select up.id
  into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'ATTENDANCE_VISIBILITY_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ATTENDANCE_VISIBILITY_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ATTENDANCE_VISIBILITY_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'attendance') then
    raise exception 'ATTENDANCE_VISIBILITY_MODULE_DISABLED';
  end if;

  select ga.*
  into v_guardian_account
  from public.guardian_accounts ga
  where ga.user_profile_id = v_profile_id
    and ga.tenant_id = p_tenant_id;

  if v_guardian_account.id is null then
    raise exception 'ATTENDANCE_VISIBILITY_NO_GUARDIAN_ACCOUNT';
  end if;

  select coalesce(pvs.enabled, false)
  into v_visibility_enabled
  from (select 1) as d
  left join public.attendance_parent_visibility_settings pvs on pvs.tenant_id = p_tenant_id;

  if not v_visibility_enabled then
    raise exception 'ATTENDANCE_VISIBILITY_DISABLED';
  end if;

  if p_from_date is null or p_to_date is null or p_from_date > p_to_date then
    raise exception 'ATTENDANCE_VISIBILITY_INVALID_DATE_RANGE';
  end if;

  return query
  select
    st.id,
    st.first_name,
    st.last_name,
    coalesce(agg.present_count, 0)::integer,
    coalesce(agg.absent_count, 0)::integer,
    coalesce(agg.late_count, 0)::integer,
    coalesce(agg.total_recorded, 0)::integer,
    case when coalesce(agg.total_recorded, 0) = 0 then null
      else agg.present_count::numeric / agg.total_recorded
    end
  from public.student_guardians sg
  join public.students st on st.id = sg.student_id
  left join lateral (
    select
      count(*) filter (where ar.status = 'present') as present_count,
      count(*) filter (where ar.status = 'absent') as absent_count,
      count(*) filter (where ar.status = 'late') as late_count,
      count(*) as total_recorded
    from public.attendance_records ar
    join public.attendance_sessions ases on ases.id = ar.attendance_session_id
    where ar.tenant_id = p_tenant_id
      and ar.student_id = st.id
      and ases.session_date between p_from_date and p_to_date
  ) agg on true
  where sg.guardian_id = v_guardian_account.guardian_id
    and sg.tenant_id = p_tenant_id
    and st.status = 'active'
  order by st.last_name, st.first_name;
end;
$$;

revoke all on function public.get_own_linked_students_attendance_summary(uuid, text, date, date) from public, anon, authenticated;
grant execute on function public.get_own_linked_students_attendance_summary(uuid, text, date, date) to authenticated;

comment on function public.get_own_linked_students_attendance_summary is 'Self-service (auth.uid()) attendance summary (present/absent/late/rate) for every active student linked to the caller''s own guardian account, over [p_from_date, p_to_date] - raises ATTENDANCE_VISIBILITY_DISABLED unless the tenant has opted in via attendance_parent_visibility_settings. Students-first LEFT JOIN LATERAL so a zero-record child still appears with attendance_rate: null, mirroring list_student_attendance_summary''s own fix (Story 13.5). No has_attendance_scope concept - a parent''s access is already fully scoped by student_guardians.';

-- ---------------------------------------------------------------------------
-- get_own_linked_student_attendance_log - Task 2, Subtask 2.2. Same
-- actor/visibility-toggle resolution as above, PLUS verifies p_student_id
-- is actually one of the caller's own linked active students (Scope
-- Decision 6 - never trust a client-supplied student id without this
-- check).
-- ---------------------------------------------------------------------------

create or replace function public.get_own_linked_student_attendance_log(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid,
  p_from_date date,
  p_to_date date
)
returns table (
  session_date date,
  subject_name text,
  status text,
  method text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_user_id uuid := auth.uid();
  v_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_guardian_account public.guardian_accounts%rowtype;
  v_visibility_enabled boolean;
begin
  if v_auth_user_id is null then
    raise exception 'ATTENDANCE_VISIBILITY_AUTH_REQUIRED';
  end if;

  select up.id
  into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'ATTENDANCE_VISIBILITY_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ATTENDANCE_VISIBILITY_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ATTENDANCE_VISIBILITY_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'attendance') then
    raise exception 'ATTENDANCE_VISIBILITY_MODULE_DISABLED';
  end if;

  select ga.*
  into v_guardian_account
  from public.guardian_accounts ga
  where ga.user_profile_id = v_profile_id
    and ga.tenant_id = p_tenant_id;

  if v_guardian_account.id is null then
    raise exception 'ATTENDANCE_VISIBILITY_NO_GUARDIAN_ACCOUNT';
  end if;

  select coalesce(pvs.enabled, false)
  into v_visibility_enabled
  from (select 1) as d
  left join public.attendance_parent_visibility_settings pvs on pvs.tenant_id = p_tenant_id;

  if not v_visibility_enabled then
    raise exception 'ATTENDANCE_VISIBILITY_DISABLED';
  end if;

  if p_from_date is null or p_to_date is null or p_from_date > p_to_date then
    raise exception 'ATTENDANCE_VISIBILITY_INVALID_DATE_RANGE';
  end if;

  if p_student_id is null or not exists (
    select 1
    from public.student_guardians sg
    join public.students st on st.id = sg.student_id
    where sg.guardian_id = v_guardian_account.guardian_id
      and sg.tenant_id = p_tenant_id
      and sg.student_id = p_student_id
      and st.status = 'active'
  ) then
    raise exception 'ATTENDANCE_VISIBILITY_STUDENT_NOT_LINKED';
  end if;

  return query
  select
    ases.session_date,
    subj.name,
    ar.status,
    ar.method
  from public.attendance_records ar
  join public.attendance_sessions ases on ases.id = ar.attendance_session_id
  join public.subjects subj on subj.id = ases.subject_id
  where ar.tenant_id = p_tenant_id
    and ar.student_id = p_student_id
    and ases.session_date between p_from_date and p_to_date
  order by ases.session_date desc, ar.created_at desc;
end;
$$;

revoke all on function public.get_own_linked_student_attendance_log(uuid, text, uuid, date, date) from public, anon, authenticated;
grant execute on function public.get_own_linked_student_attendance_log(uuid, text, uuid, date, date) to authenticated;

comment on function public.get_own_linked_student_attendance_log is 'Self-service (auth.uid()) day-by-day attendance log for ONE student linked to the caller''s own guardian account, over [p_from_date, p_to_date], newest first. Verifies p_student_id is actually linked (ATTENDANCE_VISIBILITY_STUDENT_NOT_LINKED otherwise) before returning anything - never trusts a client-supplied student id. Method-agnostic (manual/qr/device/fingerprint all included), matching list_student_attendance_summary''s own precedent (Story 13.5).';
