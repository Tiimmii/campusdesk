-- Epic 13, Story s13-5b: parent/guardian self-service dashboard data.
--
-- Mirrors get_own_student_fee_summary / list_published_assessment_results
-- (000109/000110/000063) exactly, but one resolution hop deeper: a guardian
-- is linked to MULTIPLE students via student_guardians (unlike a student's
-- 1:1 self-relationship), so every RPC here resolves auth.uid() ->
-- user_profiles -> guardian_accounts -> ALL student_guardians rows for that
-- guardian -> each linked students row (filtered status = 'active', same
-- standard the student self-service RPCs already apply to themselves).
--
-- No new table, no new permission - purely additive self-service reads,
-- gated the same way the student equivalents are (auth.uid() resolution
-- only, no permission code - see 000109's own header for why that's
-- established and correct for this class of RPC).

create or replace function public.get_own_linked_students(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  student_id uuid,
  first_name text,
  last_name text,
  academic_level_name text,
  department_name text,
  status text,
  relationship_label text,
  is_primary_contact boolean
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

  select ga.*
  into v_guardian_account
  from public.guardian_accounts ga
  where ga.user_profile_id = v_profile_id
    and ga.tenant_id = p_tenant_id;

  if v_guardian_account.id is null then
    raise exception 'GUARDIAN_DASHBOARD_NO_GUARDIAN_ACCOUNT';
  end if;

  return query
    select
      s.id,
      s.first_name,
      s.last_name,
      al.name,
      d.name,
      s.status,
      sg.relationship_label,
      sg.is_primary_contact
    from public.student_guardians sg
    join public.students s on s.id = sg.student_id
    left join public.academic_levels al on al.id = s.academic_level_id
    left join public.departments d on d.id = s.department_id
    where sg.guardian_id = v_guardian_account.guardian_id
      and sg.tenant_id = p_tenant_id
      and s.status = 'active'
    order by s.last_name, s.first_name;
end;
$$;

revoke all on function public.get_own_linked_students(uuid, text) from public, anon, authenticated;
grant execute on function public.get_own_linked_students(uuid, text) to authenticated;

comment on function public.get_own_linked_students(uuid, text)
is 'Self-service (auth.uid()) list of every active student linked to the caller''s own guardian account, via guardian_accounts -> student_guardians -> students. Not gated by any permission code, matching the student self-service RPC precedent.';

create or replace function public.get_own_linked_students_fee_summary(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  student_id uuid,
  amount_due numeric,
  amount_paid numeric,
  balance_due numeric,
  balance_status text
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
    select b.student_id, b.amount_due, b.amount_paid, b.balance_due, b.balance_status
    from public.finance_student_balances_base(p_tenant_id) b
    where b.student_id in (
      select sg.student_id
      from public.student_guardians sg
      join public.students s on s.id = sg.student_id
      where sg.guardian_id = v_guardian_account.guardian_id
        and sg.tenant_id = p_tenant_id
        and s.status = 'active'
    );
end;
$$;

revoke all on function public.get_own_linked_students_fee_summary(uuid, text) from public, anon, authenticated;
grant execute on function public.get_own_linked_students_fee_summary(uuid, text) to authenticated;

comment on function public.get_own_linked_students_fee_summary(uuid, text)
is 'Self-service (auth.uid()) fee-balance summary for every active student linked to the caller''s own guardian account. Reads finance_student_balances_base per linked student, never recomputes balance logic independently - mirrors get_own_student_fee_summary one resolution hop deeper.';

create or replace function public.list_own_linked_students_published_results(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  student_id uuid,
  student_name text,
  assessment_id uuid,
  assessment_title text,
  total_score numeric,
  max_possible_score numeric,
  passing_score numeric,
  submitted_at timestamptz,
  results_published_at timestamptz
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

  if not public.has_active_tenant_module(p_tenant_id, 'examinations') then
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
    select
      s.id,
      s.first_name || ' ' || s.last_name,
      a.id,
      a.title,
      ases.total_score,
      coalesce((
        select sum(coalesce(aq.points_override, q.points))
        from public.assessment_questions aq
        join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
        where aq.assessment_id = a.id and aq.tenant_id = p_tenant_id
      ), 0),
      a.passing_score,
      ases.submitted_at,
      a.results_published_at
    from public.student_guardians sg
    join public.students s on s.id = sg.student_id
    join public.assessment_sessions ases
      on ases.student_id = s.id and ases.tenant_id = p_tenant_id
    join public.assessments a
      on a.id = ases.assessment_id and a.tenant_id = p_tenant_id
    where sg.guardian_id = v_guardian_account.guardian_id
      and sg.tenant_id = p_tenant_id
      and s.status = 'active'
      and ases.status = 'submitted'
      and ases.grading_status = 'graded'
      and a.results_published_at is not null
    order by a.results_published_at desc;
end;
$$;

revoke all on function public.list_own_linked_students_published_results(uuid, text) from public, anon, authenticated;
grant execute on function public.list_own_linked_students_published_results(uuid, text) to authenticated;

comment on function public.list_own_linked_students_published_results(uuid, text)
is 'Self-service (auth.uid()) list of published assessment results across every active student linked to the caller''s own guardian account - mirrors list_published_assessment_results one resolution hop deeper, computing max_possible_score the same way get_published_assessment_result does rather than duplicating a stored total.';
