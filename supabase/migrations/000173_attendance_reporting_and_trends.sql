-- S17-5 (Epic 13, Story 13.5): Attendance reporting and trends.
--
-- Purely additive read-only reporting over 13.1-13.4's existing schema
-- (attendance_sessions/attendance_records, resolve_attendance_actor,
-- has_attendance_scope) - no new table, no new attendance_records.method
-- value, no new column.
--
-- Two new RPCs, mirroring two established precedents rather than
-- inventing a third shape:
--   - get_attendance_dashboard_summary: one jsonb-returning RPC bundling
--     institution/class/department/trend breakdowns, mirroring
--     get_finance_dashboard_summary's own jsonb_build_object-of-
--     jsonb_agg shape (000153).
--   - list_student_attendance_summary: a searchable per-student table,
--     mirroring list_fingerprint_enrollment_candidates/
--     list_assessment_access_code_candidates's own search-driven-list
--     shape (000172) rather than one giant blob.
--
-- Security-critical difference from get_finance_dashboard_summary (which
-- is deliberately unrestricted - any caller with finance.balances.read
-- sees the whole tenant): Attendance already has real per-academic-level/
-- department scoping enforced on every existing RPC/RLS policy in this
-- epic, so both RPCs here (and the shared base helper below) filter by
-- has_attendance_scope(tenant_id, academic_level_id, department_id) for
-- every row - a security definer RPC that skipped this would let a
-- scoped Teacher see institution-wide trends through the report screen
-- even though they cannot see another class's roster anywhere else in
-- the app.
--
-- Central correctness property (the AC's own wording - "accurate
-- summaries... regardless of which method recorded each entry"): every
-- attendance_records row is counted exactly once by its status,
-- irrespective of method. Neither RPC groups by method anywhere.
--
-- No "expected/scheduled session" concept exists (Epic 17, Timetable
-- Generation Engine, isn't built) - attendance_rate is always
-- present_count / (present_count + absent_count + late_count), never an
-- inferred "how many sessions should have happened" figure.

-- ---------------------------------------------------------------------------
-- attendance_report_base - internal helper mirroring
-- finance_student_balances_base's own shape (000058): one row per
-- attendance_records entry, joined and scope-filtered once, shared by
-- both RPCs below so their numbers can never independently drift. Not
-- callable directly - security definer, no grant to authenticated. Scope
-- filtering happens HERE (not left to callers) since both RPCs need it
-- identically and a future caller forgetting it would be a real
-- privilege-escalation bug.
-- ---------------------------------------------------------------------------

create or replace function public.attendance_report_base(
  p_tenant_id uuid,
  p_from_date date,
  p_to_date date
)
returns table (
  student_id uuid,
  first_name text,
  last_name text,
  admission_number text,
  academic_level_id uuid,
  academic_level_name text,
  department_id uuid,
  department_name text,
  session_date date,
  status text
)
language sql
security definer
set search_path = public
stable
as $$
  select
    ar.student_id,
    st.first_name,
    st.last_name,
    st.admission_number,
    s.academic_level_id,
    al.name as academic_level_name,
    s.department_id,
    d.name as department_name,
    s.session_date,
    ar.status
  from public.attendance_records ar
  join public.attendance_sessions s on s.id = ar.attendance_session_id
  join public.students st on st.id = ar.student_id
  left join public.academic_levels al on al.id = s.academic_level_id
  left join public.departments d on d.id = s.department_id
  where ar.tenant_id = p_tenant_id
    and s.session_date between p_from_date and p_to_date
    and public.has_attendance_scope(p_tenant_id, s.academic_level_id, s.department_id)
$$;

revoke all on function public.attendance_report_base(uuid, date, date) from public, anon, authenticated;

comment on function public.attendance_report_base is 'Internal helper: one row per scope-filtered attendance_records entry in [p_from_date, p_to_date] for a tenant. Shared by get_attendance_dashboard_summary and list_student_attendance_summary so their numbers can never independently drift (Story 13.5). Not callable directly - security definer, no grant to authenticated. Scope filtering (has_attendance_scope) happens here, not left to callers.';

-- ---------------------------------------------------------------------------
-- get_attendance_dashboard_summary - Task 1, Subtask 1.2.
-- ---------------------------------------------------------------------------

create or replace function public.get_attendance_dashboard_summary(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_from_date date,
  p_to_date date,
  p_academic_level_id uuid,
  p_department_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_institution_summary jsonb;
  v_academic_level_summary jsonb;
  v_department_summary jsonb;
  v_trend_summary jsonb;
begin
  select * into v_actor from public.resolve_attendance_actor(p_tenant_id, p_tenant_slug, 'attendance.record.read');

  if p_from_date is null or p_to_date is null or p_from_date > p_to_date then
    raise exception 'ATTENDANCE_REPORT_INVALID_DATE_RANGE';
  end if;

  if p_academic_level_id is not null and not exists (
    select 1 from public.academic_levels al where al.id = p_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_REPORT_INVALID_ACADEMIC_LEVEL';
  end if;

  if p_department_id is not null and not exists (
    select 1 from public.departments d where d.id = p_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_REPORT_INVALID_DEPARTMENT';
  end if;

  -- count(*) over an aggregate with no GROUP BY always collapses to
  -- exactly one row (0s when nothing matches, matching
  -- get_finance_dashboard_summary's own documented reasoning for its
  -- "Online Payments" branch) - a single jsonb_build_object from that one
  -- row directly, not a jsonb_agg needing an array-index hack.
  select jsonb_build_object(
    'presentCount', t.present_count,
    'absentCount', t.absent_count,
    'lateCount', t.late_count,
    'totalRecorded', t.total_recorded,
    'attendanceRate', t.attendance_rate
  )
  into v_institution_summary
  from (
    select
      count(*) filter (where b.status = 'present') as present_count,
      count(*) filter (where b.status = 'absent') as absent_count,
      count(*) filter (where b.status = 'late') as late_count,
      count(*) as total_recorded,
      case when count(*) = 0 then null
        else count(*) filter (where b.status = 'present')::numeric / count(*)
      end as attendance_rate
    from public.attendance_report_base(p_tenant_id, p_from_date, p_to_date) b
    where (p_academic_level_id is null or b.academic_level_id = p_academic_level_id)
      and (p_department_id is null or b.department_id = p_department_id)
  ) t;

  select coalesce(jsonb_agg(jsonb_build_object(
    'academicLevelId', t.academic_level_id,
    'academicLevelName', t.academic_level_name,
    'presentCount', t.present_count,
    'absentCount', t.absent_count,
    'lateCount', t.late_count,
    'totalRecorded', t.total_recorded,
    'attendanceRate', t.attendance_rate
  ) order by t.academic_level_name), '[]'::jsonb)
  into v_academic_level_summary
  from (
    select
      b.academic_level_id,
      b.academic_level_name,
      count(*) filter (where b.status = 'present') as present_count,
      count(*) filter (where b.status = 'absent') as absent_count,
      count(*) filter (where b.status = 'late') as late_count,
      count(*) as total_recorded,
      case when count(*) = 0 then null
        else count(*) filter (where b.status = 'present')::numeric / count(*)
      end as attendance_rate
    from public.attendance_report_base(p_tenant_id, p_from_date, p_to_date) b
    where (p_academic_level_id is null or b.academic_level_id = p_academic_level_id)
      and (p_department_id is null or b.department_id = p_department_id)
    group by b.academic_level_id, b.academic_level_name
  ) t;

  select coalesce(jsonb_agg(jsonb_build_object(
    'departmentId', t.department_id,
    'departmentName', t.department_name,
    'presentCount', t.present_count,
    'absentCount', t.absent_count,
    'lateCount', t.late_count,
    'totalRecorded', t.total_recorded,
    'attendanceRate', t.attendance_rate
  ) order by t.department_name nulls last), '[]'::jsonb)
  into v_department_summary
  from (
    select
      b.department_id,
      b.department_name,
      count(*) filter (where b.status = 'present') as present_count,
      count(*) filter (where b.status = 'absent') as absent_count,
      count(*) filter (where b.status = 'late') as late_count,
      count(*) as total_recorded,
      case when count(*) = 0 then null
        else count(*) filter (where b.status = 'present')::numeric / count(*)
      end as attendance_rate
    from public.attendance_report_base(p_tenant_id, p_from_date, p_to_date) b
    where (p_academic_level_id is null or b.academic_level_id = p_academic_level_id)
      and (p_department_id is null or b.department_id = p_department_id)
    group by b.department_id, b.department_name
  ) t;

  select coalesce(jsonb_agg(jsonb_build_object(
    'sessionDate', t.session_date,
    'presentCount', t.present_count,
    'absentCount', t.absent_count,
    'lateCount', t.late_count
  ) order by t.session_date), '[]'::jsonb)
  into v_trend_summary
  from (
    select
      b.session_date,
      count(*) filter (where b.status = 'present') as present_count,
      count(*) filter (where b.status = 'absent') as absent_count,
      count(*) filter (where b.status = 'late') as late_count
    from public.attendance_report_base(p_tenant_id, p_from_date, p_to_date) b
    where (p_academic_level_id is null or b.academic_level_id = p_academic_level_id)
      and (p_department_id is null or b.department_id = p_department_id)
    group by b.session_date
  ) t;

  return jsonb_build_object(
    'institutionSummary', v_institution_summary,
    'academicLevelSummary', v_academic_level_summary,
    'departmentSummary', v_department_summary,
    'trendSummary', v_trend_summary
  );
end;
$$;

revoke all on function public.get_attendance_dashboard_summary(uuid, text, date, date, uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_attendance_dashboard_summary(uuid, text, date, date, uuid, uuid) to authenticated;

comment on function public.get_attendance_dashboard_summary is 'Staff-facing attendance dashboard aggregate (Story 13.5), scoped via has_attendance_scope per row (attendance_report_base) - unlike get_finance_dashboard_summary, deliberately NOT unrestricted, since Attendance has real per-academic-level/department scoping every other RPC in this epic already enforces.';

-- ---------------------------------------------------------------------------
-- list_student_attendance_summary - Task 1, Subtask 1.3.
-- ---------------------------------------------------------------------------

create or replace function public.list_student_attendance_summary(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_from_date date,
  p_to_date date,
  p_academic_level_id uuid,
  p_department_id uuid,
  p_search text
)
returns table (
  student_id uuid,
  first_name text,
  last_name text,
  admission_number text,
  academic_level_name text,
  department_name text,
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
#variable_conflict use_column
declare
  v_actor record;
  v_search text := nullif(trim(coalesce(p_search, '')), '');
begin
  select * into v_actor from public.resolve_attendance_actor(p_tenant_id, p_tenant_slug, 'attendance.record.read');

  if p_from_date is null or p_to_date is null or p_from_date > p_to_date then
    raise exception 'ATTENDANCE_REPORT_INVALID_DATE_RANGE';
  end if;

  if p_academic_level_id is not null and not exists (
    select 1 from public.academic_levels al where al.id = p_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_REPORT_INVALID_ACADEMIC_LEVEL';
  end if;

  if p_department_id is not null and not exists (
    select 1 from public.departments d where d.id = p_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_REPORT_INVALID_DEPARTMENT';
  end if;

  -- Same ILIKE-metacharacter-escaping fix list_fingerprint_enrollment_
  -- candidates' own code review already established (000172) - applied
  -- here from the start rather than repeating that bug.
  if v_search is not null then
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  end if;

  -- Deliberately students-first with a LEFT JOIN LATERAL aggregate, NOT
  -- built on top of attendance_report_base (which inner-joins from
  -- attendance_records and therefore can never produce a row for a
  -- student with zero recorded entries in range). A search must be able
  -- to find any active, in-scope student and show them with
  -- attendance_rate: null, not silently omit them.
  return query
  select
    st.id,
    st.first_name,
    st.last_name,
    st.admission_number,
    al.name,
    d.name,
    coalesce(agg.present_count, 0)::integer,
    coalesce(agg.absent_count, 0)::integer,
    coalesce(agg.late_count, 0)::integer,
    coalesce(agg.total_recorded, 0)::integer,
    case when coalesce(agg.total_recorded, 0) = 0 then null
      else agg.present_count::numeric / agg.total_recorded
    end
  from public.students st
  left join public.academic_levels al on al.id = st.academic_level_id
  left join public.departments d on d.id = st.department_id
  -- Code review fix: this lateral aggregate used to scope ONLY by the
  -- student's own CURRENT academic_level_id/department_id (the outer
  -- WHERE below), never by each individual SESSION's own level/
  -- department - if a student's level/department ever changed, a scoped
  -- actor whose current scope matches the student's CURRENT assignment
  -- would see present/absent/late totals silently including records from
  -- sessions under a DIFFERENT level/department they were never scoped
  -- to see. Scope Decision 3 requires has_attendance_scope applied "for
  -- every aggregate", matching attendance_report_base's own session-level
  -- scoping above - added here too. The outer check below still decides
  -- whether this STUDENT is visible at all (their current assignment);
  -- this inner check decides which of their records actually count.
  left join lateral (
    select
      count(*) filter (where ar.status = 'present') as present_count,
      count(*) filter (where ar.status = 'absent') as absent_count,
      count(*) filter (where ar.status = 'late') as late_count,
      count(*) as total_recorded
    from public.attendance_records ar
    join public.attendance_sessions s on s.id = ar.attendance_session_id
    where ar.tenant_id = p_tenant_id
      and ar.student_id = st.id
      and s.session_date between p_from_date and p_to_date
      and public.has_attendance_scope(p_tenant_id, s.academic_level_id, s.department_id)
  ) agg on true
  where st.tenant_id = p_tenant_id
    and st.status = 'active'
    and public.has_attendance_scope(p_tenant_id, st.academic_level_id, st.department_id)
    and (p_academic_level_id is null or st.academic_level_id = p_academic_level_id)
    and (p_department_id is null or st.department_id = p_department_id)
    and (
      v_search is null
      or st.first_name ilike '%' || v_search || '%' escape '\'
      or st.last_name ilike '%' || v_search || '%' escape '\'
      or st.admission_number ilike '%' || v_search || '%' escape '\'
    )
  order by st.last_name, st.first_name
  limit 50;
end;
$$;

revoke all on function public.list_student_attendance_summary(uuid, text, date, date, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.list_student_attendance_summary(uuid, text, date, date, uuid, uuid, text) to authenticated;

comment on function public.list_student_attendance_summary is 'Searchable per-student attendance summary (Story 13.5) - present/absent/late counts and a computed rate over a date range. Students-first (not built on attendance_report_base) so a student with zero recorded entries in range still appears, with attendance_rate: null rather than being silently omitted.';
