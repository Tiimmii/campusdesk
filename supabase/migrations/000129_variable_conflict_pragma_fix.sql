-- Forward-fix: 000128 redefined revoke_student_account_access and
-- revoke_staff_account_access (to stop touching the shared
-- user_profiles.status - see 000128's header) but dropped the
-- #variable_conflict use_column pragma that 000082 had added to both
-- ("ambiguous column sweep fix" - without it, `set status = 'revoked'`
-- inside a PL/pgSQL function silently resolves the bare column name
-- against a same-named PL/pgSQL variable instead of the table column,
-- exactly the bug class 000082 fixed). Same-signature, body-only,
-- otherwise byte-for-byte identical to 000128's versions.

create or replace function public.revoke_student_account_access(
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

  if v_account.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  -- memberships.status = 'revoked' alone is enough - has_tenant_permission
  -- (000008/000112) independently requires BOTH up.status = 'active' and
  -- m.tenant_id = target_tenant_id and m.status = 'active', so this tenant's
  -- access is fully blocked without touching the shared profile, and every
  -- other tenant's membership evaluation is untouched (it never looks at
  -- this tenant's membership row). Deliberately NOT deleted_at either, for
  -- the same reason as before - the row must stay visible in
  -- fetchStudentList.
  update public.memberships
  set status = 'revoked'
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
    'identity.account.access_revoked', 'student', p_student_id, 'success', 'server_action',
    jsonb_build_object('status', 'active'),
    jsonb_build_object('status', 'revoked'),
    jsonb_build_object('description', 'Student account access was revoked through the identity RPC. Only this tenant''s membership is affected - the shared login (if used at other tenants) is untouched.')
  );

  return query select v_account.user_profile_id;
end;
$$;

create or replace function public.revoke_staff_account_access(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_membership_id uuid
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
  v_target public.memberships%rowtype;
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
  into v_target
  from public.memberships m
  where m.id = p_membership_id
    and m.tenant_id = p_tenant_id
    and m.deleted_at is null
  for update;

  if v_target.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_MEMBERSHIP_NOT_FOUND';
  end if;

  if v_target.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  update public.memberships
  set status = 'revoked'
  where id = p_membership_id;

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
    'identity.account.access_revoked', 'membership', p_membership_id, 'success', 'server_action',
    jsonb_build_object('status', v_target.status),
    jsonb_build_object('status', 'revoked'),
    jsonb_build_object('description', 'Staff account access was revoked through the identity RPC. Only this tenant''s membership is affected - the shared login (if used at other tenants) is untouched.')
  );

  return query select v_target.user_profile_id;
end;
$$;
