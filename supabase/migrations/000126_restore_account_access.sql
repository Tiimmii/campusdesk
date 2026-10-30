-- Live feedback: revoke_student_account_access/revoke_guardian_account_access
-- (000073/000121) had no inverse action - the only documented way back was
-- "Remove account" (full delete, gated to optional policy tenants only)
-- followed by creating a brand new account from scratch, which also sends
-- a fresh invitation email rather than simply re-enabling the existing
-- login. Adds restore_student_account_access/restore_guardian_account_access,
-- exact inverses of their revoke counterparts (same actor/tenant/scope
-- checks, flips user_profiles.status back to 'active' and
-- memberships.status back to 'active'), plus a guard rejecting a restore
-- attempt on an account that isn't currently revoked.

create or replace function public.restore_student_account_access(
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
  v_actor_membership record;
  v_tenant public.tenants%rowtype;
  v_student public.students%rowtype;
  v_account public.student_accounts%rowtype;
  v_profile public.user_profiles%rowtype;
  v_module_id uuid;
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

  select *
  into v_profile
  from public.user_profiles up
  where up.id = v_account.user_profile_id
  for update;

  if v_profile.status <> 'disabled' then
    raise exception 'ACCOUNT_MANAGEMENT_NOT_REVOKED';
  end if;

  update public.user_profiles
  set status = 'active'
  where id = v_account.user_profile_id;

  update public.memberships
  set status = 'active'
  where id = v_account.membership_id;

  select m.id
  into v_actor_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_module_id
  from public.tenant_modules tm
  join public.modules mo on mo.id = tm.module_id
  where tm.tenant_id = p_tenant_id
    and mo.slug = 'records'
    and mo.is_active = true
    and tm.status in ('active', 'trial');

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_actor_membership.id, v_module_id,
    'identity.account.access_restored', 'student', p_student_id, 'success', 'server_action',
    jsonb_build_object('status', 'disabled'),
    jsonb_build_object('status', 'active'),
    jsonb_build_object('description', 'Student account access was restored through the identity RPC.')
  );

  return query select v_account.user_profile_id;
end;
$$;

revoke all on function public.restore_student_account_access(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.restore_student_account_access(uuid, text, uuid) to authenticated;

comment on function public.restore_student_account_access(uuid, text, uuid)
is 'Exact inverse of revoke_student_account_access - re-enables a previously revoked student login (user_profiles.status/memberships.status back to active). Rejects the call if the account is not currently revoked.';

create or replace function public.restore_guardian_account_access(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_guardian_id uuid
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
  v_actor_membership record;
  v_tenant public.tenants%rowtype;
  v_guardian public.guardians%rowtype;
  v_account public.guardian_accounts%rowtype;
  v_profile public.user_profiles%rowtype;
  v_module_id uuid;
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

  select *
  into v_guardian
  from public.guardians g
  where g.id = p_guardian_id and g.tenant_id = p_tenant_id;

  if v_guardian.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_GUARDIAN_NOT_FOUND';
  end if;

  if not public.has_guardian_account_management_scope(p_tenant_id, p_guardian_id) then
    raise exception 'ACCOUNT_MANAGEMENT_SCOPE_DENIED';
  end if;

  select *
  into v_account
  from public.guardian_accounts ga
  where ga.guardian_id = p_guardian_id and ga.tenant_id = p_tenant_id
  for update;

  if v_account.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_NO_ACCOUNT';
  end if;

  select *
  into v_profile
  from public.user_profiles up
  where up.id = v_account.user_profile_id
  for update;

  if v_profile.status <> 'disabled' then
    raise exception 'ACCOUNT_MANAGEMENT_NOT_REVOKED';
  end if;

  update public.user_profiles
  set status = 'active'
  where id = v_account.user_profile_id;

  update public.memberships
  set status = 'active'
  where id = v_account.membership_id;

  select m.id
  into v_actor_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_module_id
  from public.tenant_modules tm
  join public.modules mo on mo.id = tm.module_id
  where tm.tenant_id = p_tenant_id
    and mo.slug = 'records'
    and mo.is_active = true
    and tm.status in ('active', 'trial');

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_actor_membership.id, v_module_id,
    'identity.account.access_restored', 'guardian', p_guardian_id, 'success', 'server_action',
    jsonb_build_object('status', 'disabled'),
    jsonb_build_object('status', 'active'),
    jsonb_build_object('description', 'Guardian account access was restored through the identity RPC.')
  );

  return query select v_account.user_profile_id;
end;
$$;

revoke all on function public.restore_guardian_account_access(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.restore_guardian_account_access(uuid, text, uuid) to authenticated;

comment on function public.restore_guardian_account_access(uuid, text, uuid)
is 'Exact inverse of revoke_guardian_account_access - re-enables a previously revoked guardian login. Rejects the call if the account is not currently revoked.';
