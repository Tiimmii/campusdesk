-- Story 9.6 (Resolved Decision 6): closes the open ask logged in project
-- memory project_platform_tenant_visibility_and_billing_metrics - user's exact
-- wording: "newly added users (filterable by student/staff/parents/
-- prospects) per dates and per academic periods... Platform platform should
-- see enough data about any tenant... I should even have a graph of this...
-- where I can filter by date." This is record-creation growth WITHIN
-- schools (students/staff/guardians/prospects), drillable per-tenant or
-- aggregated across all tenants - not tenant-signup/membership growth.
--
-- Mirrors get_platform_tenant_record_counts' (000106) exact
-- has_platform_role('platform_super_admin') bypass-RLS pattern, extended with
-- a date dimension. Union-all over the four tables (each tagged with its
-- own record_type) rather than dynamic SQL per p_record_type - simpler,
-- and the planner can push the date_trunc/group-by down per branch either
-- way.
--
-- "Per academic periods" (part of the original ask) is deliberately NOT
-- built as literal admission-period joins here - students/staff/guardians/
-- prospects have no admission_period_id lineage for direct-create/bulk-
-- import records (a separate, already-identified schema gap; see Story
-- 9.4's own Resolved Decision 11). p_bucket (week/month) substitutes a
-- coarser date-granularity control for the same underlying need
-- ("group my counts into meaningful chunks of time"), consistent with the
-- memory's own note that this growth-chart ask "is broader than just that
-- billing case and can likely ship first."
create or replace function public.get_platform_record_growth_series(
  p_tenant_id uuid,
  p_record_type text,
  p_date_from date,
  p_date_to date,
  p_bucket text
)
returns table (
  bucket_date date,
  record_type text,
  record_count integer
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_platform_role('platform_super_admin') then
    raise exception 'PLATFORM_RECORD_GROWTH_FORBIDDEN';
  end if;

  if p_bucket not in ('week', 'month') then
    raise exception 'PLATFORM_RECORD_GROWTH_INVALID_BUCKET';
  end if;

  if p_record_type is not null and p_record_type not in ('student', 'staff', 'guardian', 'prospect') then
    raise exception 'PLATFORM_RECORD_GROWTH_INVALID_RECORD_TYPE';
  end if;

  return query
  select
    date_trunc(p_bucket, t.created_at)::date as bucket_date,
    t.record_type,
    count(*)::integer as record_count
  from (
    select s.created_at, 'student'::text as record_type
    from public.students s
    where s.deleted_at is null
      and (p_tenant_id is null or s.tenant_id = p_tenant_id)
      and (p_record_type is null or p_record_type = 'student')
      and s.created_at >= p_date_from
      and s.created_at < p_date_to + interval '1 day'
    union all
    select st.created_at, 'staff'::text as record_type
    from public.staff st
    where st.deleted_at is null
      and (p_tenant_id is null or st.tenant_id = p_tenant_id)
      and (p_record_type is null or p_record_type = 'staff')
      and st.created_at >= p_date_from
      and st.created_at < p_date_to + interval '1 day'
    union all
    select g.created_at, 'guardian'::text as record_type
    from public.guardians g
    where g.deleted_at is null
      and (p_tenant_id is null or g.tenant_id = p_tenant_id)
      and (p_record_type is null or p_record_type = 'guardian')
      and g.created_at >= p_date_from
      and g.created_at < p_date_to + interval '1 day'
    union all
    select p.created_at, 'prospect'::text as record_type
    from public.prospects p
    where p.deleted_at is null
      and (p_tenant_id is null or p.tenant_id = p_tenant_id)
      and (p_record_type is null or p_record_type = 'prospect')
      and p.created_at >= p_date_from
      and p.created_at < p_date_to + interval '1 day'
  ) t
  group by 1, 2
  order by 1, 2;
end;
$$;

revoke all on function public.get_platform_record_growth_series(uuid, text, date, date, text) from public, anon, authenticated;
grant execute on function public.get_platform_record_growth_series(uuid, text, date, date, text) to authenticated;

comment on function public.get_platform_record_growth_series(uuid, text, date, date, text)
is 'Platform-only cross-tenant record-creation growth series (students/staff/guardians/prospects, tagged per row), bucketed by week or month - security definer so it can bypass each table''s own tenant-membership-scoped RLS, gated on has_platform_role(''platform_super_admin'') instead. p_tenant_id null aggregates across all tenants; a value drills into one tenant. p_record_type null returns all four types together for a multi-series chart.';
