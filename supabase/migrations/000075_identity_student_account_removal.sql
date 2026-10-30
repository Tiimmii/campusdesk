-- Student account removal: lets an ICT/School Admin permanently delete a
-- student's login (not just revoke access - 000073's
-- revoke_student_account_access deliberately keeps the student_accounts
-- link and user_profiles row so the person stays visible/queryable). This
-- closes the other direction of "switch a student between having an
-- account or not" - creating one for an account-less student already
-- works today via the existing student edit form's conditional account
-- fields (updateStudent -> resolveStudentAccountDecision), so only
-- removal is new.
--
-- Gated to tenants whose student_account_requirement is 'optional' -
-- 'required' tenants must not be able to leave a student with no account
-- at all, and 'disabled' tenants can't have one to remove in the first
-- place.
--
-- Full hard delete, not a soft unlink: student_accounts row, then
-- user_profiles row (cascades memberships - memberships.user_profile_id
-- is `on delete cascade`), then auth.users via the Admin API from the
-- TypeScript layer. Confirmed safe via a live FK audit before writing
-- this: nothing else in the schema references student_accounts.id at
-- all, and every OTHER table that references user_profiles.id either
-- cascades or SET NULLs (audit_events.actor_profile_id,
-- memberships.invited_by_profile_id, etc.) - the only RESTRICT
-- constraints pointing at user_profiles/memberships are student_accounts'
-- own two FKs, which is exactly why student_accounts must be deleted
-- first. The `students` row itself, and all academic/exam history
-- (assessment_sessions etc., keyed by student_id, never by account), are
-- completely untouched - this only ever removes the login.
--
-- Same two-phase pattern as 000073's email change (a real external
-- Admin API call - auth.admin.deleteUser - can't happen inside a SQL
-- transaction): resolve_student_account_for_removal validates and
-- returns auth_user_id (nullable - an invite that never finished
-- attaching an auth user has nothing to delete there, which is not an
-- error, unlike resolve_student_account_for_management's
-- ACCOUNT_MANAGEMENT_AUTH_USER_MISSING); the TypeScript service layer
-- then calls the Admin API; finalize_student_account_removal re-validates
-- and deletes the DB rows. Neither RPC audits itself - the Server Action
-- records identity.account.removed after the real outcome is known,
-- matching confirm_student_account_email_change's own precedent exactly.

create function public.resolve_student_account_for_removal(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid
)
returns table (auth_user_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_student public.students%rowtype;
  v_account public.student_accounts%rowtype;
  v_profile public.user_profiles%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ACCOUNT_MANAGEMENT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status = 'suspended' then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_SUSPENDED';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'identity.account.manage') then
    raise exception 'ACCOUNT_MANAGEMENT_FORBIDDEN';
  end if;

  if v_tenant.student_account_requirement <> 'optional' then
    raise exception 'ACCOUNT_REMOVAL_NOT_OPTIONAL';
  end if;

  select *
  into v_student
  from public.students s
  where s.id = p_student_id and s.tenant_id = p_tenant_id;

  if v_student.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_STUDENT_NOT_FOUND';
  end if;

  if not public.has_account_management_scope(p_tenant_id, v_student.academic_level_id, v_student.department_id) then
    raise exception 'ACCOUNT_MANAGEMENT_SCOPE_DENIED';
  end if;

  select *
  into v_account
  from public.student_accounts sa
  where sa.student_id = p_student_id and sa.tenant_id = p_tenant_id;

  if v_account.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_NO_ACCOUNT';
  end if;

  if v_account.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  select *
  into v_profile
  from public.user_profiles up
  where up.id = v_account.user_profile_id;

  return query select v_profile.auth_user_id;
end;
$$;

create function public.finalize_student_account_removal(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_student public.students%rowtype;
  v_account public.student_accounts%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ACCOUNT_MANAGEMENT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status = 'suspended' then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_SUSPENDED';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'identity.account.manage') then
    raise exception 'ACCOUNT_MANAGEMENT_FORBIDDEN';
  end if;

  if v_tenant.student_account_requirement <> 'optional' then
    raise exception 'ACCOUNT_REMOVAL_NOT_OPTIONAL';
  end if;

  select *
  into v_student
  from public.students s
  where s.id = p_student_id and s.tenant_id = p_tenant_id;

  if v_student.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_STUDENT_NOT_FOUND';
  end if;

  if not public.has_account_management_scope(p_tenant_id, v_student.academic_level_id, v_student.department_id) then
    raise exception 'ACCOUNT_MANAGEMENT_SCOPE_DENIED';
  end if;

  select *
  into v_account
  from public.student_accounts sa
  where sa.student_id = p_student_id and sa.tenant_id = p_tenant_id
  for update;

  if v_account.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_NO_ACCOUNT';
  end if;

  if v_account.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  -- student_accounts first (RESTRICT on both its user_profile_id and
  -- membership_id FKs), then user_profiles (cascades memberships). The
  -- `students` row and every table keyed off student_id are untouched.
  delete from public.student_accounts where id = v_account.id;
  delete from public.user_profiles where id = v_account.user_profile_id;

  return query select p_student_id;
end;
$$;

revoke all on function public.resolve_student_account_for_removal(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.resolve_student_account_for_removal(uuid, text, uuid) to authenticated;

revoke all on function public.finalize_student_account_removal(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.finalize_student_account_removal(uuid, text, uuid) to authenticated;
