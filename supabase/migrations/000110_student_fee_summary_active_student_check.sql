-- Story 9.5 code review fix: get_own_student_fee_summary (000109) claims to
-- mirror get_published_assessment_result's (000063) exact self-auth chain
-- (auth.uid() -> user_profiles -> student_accounts -> students) but omitted
-- the final "students.status = 'active'" check that function has (000063
-- lines ~462-471). Without it, a student whose students.status has moved to
-- withdrawn/graduated/suspended - but whose account hasn't been separately
-- revoked (revoke_student_account_access disables user_profiles.status,
-- which the function already checks upstream - that path was never broken)
-- - still gets a live fee balance from a dashboard that should have nothing
-- to show them. This restores the missing check so both self-service RPCs
-- apply the identical standard.
create or replace function public.get_own_student_fee_summary(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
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
  v_student_account public.student_accounts%rowtype;
  v_student public.students%rowtype;
begin
  if v_auth_user_id is null then
    raise exception 'STUDENT_FEE_SUMMARY_AUTH_REQUIRED';
  end if;

  select up.id
  into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'STUDENT_FEE_SUMMARY_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'STUDENT_FEE_SUMMARY_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STUDENT_FEE_SUMMARY_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'finance') then
    raise exception 'STUDENT_FEE_SUMMARY_MODULE_DISABLED';
  end if;

  select sa.*
  into v_student_account
  from public.student_accounts sa
  where sa.user_profile_id = v_profile_id
    and sa.tenant_id = p_tenant_id;

  if v_student_account.id is null then
    raise exception 'STUDENT_FEE_SUMMARY_NO_STUDENT_ACCOUNT';
  end if;

  select *
  into v_student
  from public.students s
  where s.id = v_student_account.student_id
    and s.tenant_id = p_tenant_id
    and s.status = 'active';

  if v_student.id is null then
    raise exception 'STUDENT_FEE_SUMMARY_STUDENT_NOT_FOUND';
  end if;

  return query
    select b.amount_due, b.amount_paid, b.balance_due, b.balance_status
    from public.finance_student_balances_base(p_tenant_id) b
    where b.student_id = v_student_account.student_id;
end;
$$;

comment on function public.get_own_student_fee_summary(uuid, text)
is 'Self-service (auth.uid()) fee-balance summary for the caller''s own linked student record - not gated by any permission code, matching this codebase''s established student-self-service pattern (get_published_assessment_result), including that function''s students.status = ''active'' check. Reads one row from finance_student_balances_base, never recomputes balance logic independently.';
