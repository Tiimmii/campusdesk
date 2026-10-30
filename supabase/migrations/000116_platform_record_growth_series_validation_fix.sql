-- Code review fix (Edge Case Hunter + Blind Hunter, s13-6): two real
-- validation gaps in get_platform_record_growth_series (000115).
--
-- 1. `if p_bucket not in ('week', 'month') then raise` had no `is null`
-- guard, unlike the p_record_type check two lines below it in the same
-- function. `null not in (...)` evaluates to SQL null, and plpgsql's
-- `if null then` is false, not true - so a null p_bucket silently skipped
-- the guard entirely and fell through to `date_trunc(null, ...)`, which
-- returns null for every row, collapsing the entire date range into one
-- row per record_type instead of raising PLATFORM_RECORD_GROWTH_INVALID_BUCKET.
-- The shipped UI never sends null (the bucket toggle only offers the two
-- valid values), but the function is `grant execute ... to authenticated`,
-- so any authenticated caller invoking the RPC directly got silently
-- wrong/collapsed data instead of a clean rejection.
--
-- 2. No validation that p_date_from <= p_date_to, and no explicit null
-- check on either - both silently degrade to an empty result (the boolean
-- comparison against null is null, excluded by the where clause) rather
-- than raising, inconsistent with every other guard in this function.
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

  if p_bucket is null or p_bucket not in ('week', 'month') then
    raise exception 'PLATFORM_RECORD_GROWTH_INVALID_BUCKET';
  end if;

  if p_record_type is not null and p_record_type not in ('student', 'staff', 'guardian', 'prospect') then
    raise exception 'PLATFORM_RECORD_GROWTH_INVALID_RECORD_TYPE';
  end if;

  if p_date_from is null or p_date_to is null then
    raise exception 'PLATFORM_RECORD_GROWTH_DATE_RANGE_REQUIRED';
  end if;

  if p_date_from > p_date_to then
    raise exception 'PLATFORM_RECORD_GROWTH_INVALID_DATE_RANGE';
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

comment on function public.get_platform_record_growth_series(uuid, text, date, date, text)
is 'Platform-only cross-tenant record-creation growth series (students/staff/guardians/prospects, tagged per row), bucketed by week or month - security definer so it can bypass each table''s own tenant-membership-scoped RLS, gated on has_platform_role(''platform_super_admin'') instead. p_tenant_id null aggregates across all tenants; a value drills into one tenant. p_record_type null returns all four types together for a multi-series chart. p_date_from/p_date_to and p_bucket are all required and validated explicitly (code review fix, 000116).';
