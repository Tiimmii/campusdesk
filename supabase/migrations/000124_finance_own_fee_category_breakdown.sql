-- Live feedback: student/parent dashboards should show WHICH fee category
-- (Tuition, Transport, etc.) makes up their balance, not just one lump
-- number. This is a genuinely new capability - confirmed via a live
-- schema read that no fee-category breakdown exists anywhere in this
-- codebase today, for any user, staff included.
--
-- Important constraint this migration works within: public.payments has
-- no fee_category_id/fee_structure_id column at all (only
-- payment_category_id, which is the PAYMENT METHOD - cash/bank transfer -
-- a completely different concept already surfaced by
-- get_finance_dashboard_summary's categorySummary). There is no ground
-- truth recording which category a given payment was applied toward, and
-- no per-student "assigned fee" join table either - a student's fee
-- structures are computed live by matching fee_structures.academic_level_
-- id/department_id against the student's own placement (same pattern
-- finance_student_balances_base already uses for the aggregate).
--
-- Given that, this migration honestly breaks down only the DUE side by
-- category (real, computed from fee_structures - the same source of
-- truth finance_student_balances_base already sums). It deliberately does
-- NOT invent a paid-per-category split via some allocation algorithm
-- (FIFO, proportional, etc.) - that would display a number with no
-- backing payment record, which is the wrong tradeoff for financial data
-- a family might rely on. The paid/balance totals stay aggregate-only
-- (read from the existing finance_student_balances_base), same as today.
-- A true per-category paid breakdown needs payments to record which
-- category/structure they were applied to - a schema change and a
-- product decision on how to migrate/backfill existing payment rows,
-- deliberately out of scope here (see deferred-work.md).

-- ---------------------------------------------------------------------------
-- finance_student_balances_by_category_base - internal helper, mirrors
-- finance_student_balances_base's own lateral-join style, grouped by
-- fee_category instead of summed into one total. Never granted directly -
-- only the two self-service RPCs below read from it.
-- ---------------------------------------------------------------------------
create or replace function public.finance_student_balances_by_category_base(
  p_tenant_id uuid
)
returns table (
  student_id uuid,
  fee_category_id uuid,
  fee_category_name text,
  amount_due numeric
)
language sql
security definer
set search_path = public
stable
as $$
  select
    s.id as student_id,
    fc.id as fee_category_id,
    fc.name as fee_category_name,
    sum(f.amount) as amount_due
  from public.students s
  join public.fee_structures f
    on f.tenant_id = p_tenant_id
    and f.status = 'active'
    and (f.academic_level_id is null or f.academic_level_id = s.academic_level_id)
    and (f.department_id is null or f.department_id = s.department_id)
  join public.fee_categories fc
    on fc.id = f.fee_category_id and fc.tenant_id = p_tenant_id
  where s.tenant_id = p_tenant_id
    and s.deleted_at is null
  group by s.id, fc.id, fc.name;
$$;

revoke all on function public.finance_student_balances_by_category_base(uuid) from public, anon, authenticated;

comment on function public.finance_student_balances_by_category_base(uuid)
is 'Internal helper (mirrors finance_student_balances_base): one row per (student, fee_category) with the DUE amount only - see this migration header for why the paid side has no per-category ground truth. Never granted directly; only the self-service RPCs below read it.';

-- ---------------------------------------------------------------------------
-- get_own_student_fee_category_breakdown - student self-service, mirrors
-- get_own_student_fee_summary's exact auth chain (000109/000110).
-- ---------------------------------------------------------------------------
create or replace function public.get_own_student_fee_category_breakdown(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  fee_category_id uuid,
  fee_category_name text,
  amount_due numeric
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
    raise exception 'STUDENT_FEE_CATEGORY_AUTH_REQUIRED';
  end if;

  select up.id
  into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'STUDENT_FEE_CATEGORY_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'STUDENT_FEE_CATEGORY_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STUDENT_FEE_CATEGORY_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'finance') then
    raise exception 'STUDENT_FEE_CATEGORY_MODULE_DISABLED';
  end if;

  select sa.*
  into v_student_account
  from public.student_accounts sa
  where sa.user_profile_id = v_profile_id
    and sa.tenant_id = p_tenant_id;

  if v_student_account.id is null then
    raise exception 'STUDENT_FEE_CATEGORY_NO_STUDENT_ACCOUNT';
  end if;

  select *
  into v_student
  from public.students s
  where s.id = v_student_account.student_id
    and s.tenant_id = p_tenant_id
    and s.status = 'active';

  if v_student.id is null then
    raise exception 'STUDENT_FEE_CATEGORY_STUDENT_NOT_FOUND';
  end if;

  return query
    select b.fee_category_id, b.fee_category_name, b.amount_due
    from public.finance_student_balances_by_category_base(p_tenant_id) b
    where b.student_id = v_student_account.student_id
    order by b.fee_category_name;
end;
$$;

revoke all on function public.get_own_student_fee_category_breakdown(uuid, text) from public, anon, authenticated;
grant execute on function public.get_own_student_fee_category_breakdown(uuid, text) to authenticated;

comment on function public.get_own_student_fee_category_breakdown(uuid, text)
is 'Self-service (auth.uid()) fee-category due breakdown for the caller''s own linked student record - mirrors get_own_student_fee_summary''s exact self-auth chain, reading from finance_student_balances_by_category_base instead of the aggregate base.';

-- ---------------------------------------------------------------------------
-- get_own_linked_students_fee_category_breakdown - guardian self-service,
-- mirrors get_own_linked_students_fee_summary's exact one-hop-deeper chain
-- (000122).
-- ---------------------------------------------------------------------------
create or replace function public.get_own_linked_students_fee_category_breakdown(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  student_id uuid,
  fee_category_id uuid,
  fee_category_name text,
  amount_due numeric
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
begin
  if v_auth_user_id is null then
    raise exception 'GUARDIAN_DASHBOARD_AUTH_REQUIRED';
  end if;

  select up.id
  into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'GUARDIAN_DASHBOARD_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'GUARDIAN_DASHBOARD_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'GUARDIAN_DASHBOARD_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'finance') then
    raise exception 'GUARDIAN_DASHBOARD_MODULE_DISABLED';
  end if;

  select ga.*
  into v_guardian_account
  from public.guardian_accounts ga
  where ga.user_profile_id = v_profile_id
    and ga.tenant_id = p_tenant_id;

  if v_guardian_account.id is null then
    raise exception 'GUARDIAN_DASHBOARD_NO_GUARDIAN_ACCOUNT';
  end if;

  return query
    select b.student_id, b.fee_category_id, b.fee_category_name, b.amount_due
    from public.finance_student_balances_by_category_base(p_tenant_id) b
    where b.student_id in (
      select sg.student_id
      from public.student_guardians sg
      join public.students s on s.id = sg.student_id
      where sg.guardian_id = v_guardian_account.guardian_id
        and sg.tenant_id = p_tenant_id
        and s.status = 'active'
    )
    order by b.student_id, b.fee_category_name;
end;
$$;

revoke all on function public.get_own_linked_students_fee_category_breakdown(uuid, text) from public, anon, authenticated;
grant execute on function public.get_own_linked_students_fee_category_breakdown(uuid, text) to authenticated;

comment on function public.get_own_linked_students_fee_category_breakdown(uuid, text)
is 'Self-service (auth.uid()) fee-category due breakdown for every active student linked to the caller''s own guardian account - mirrors get_own_linked_students_fee_summary''s exact one-hop-deeper chain.';
