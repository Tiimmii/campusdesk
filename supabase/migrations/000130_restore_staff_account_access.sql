-- Live feedback: revoke_staff_account_access (000073, fixed for shared-login
-- isolation in 000128/000129) has had no inverse - the only documented way
-- back was "Remove account" (full membership removal) followed by a brand
-- new invite. Student and guardian both already got this exact fix in
-- 000126/000128 - staff was the one entity type still missing it. Exact
-- mirror of restore_student_account_access/restore_guardian_account_access's
-- CURRENT (000128) shape: checks memberships.status, never the shared
-- user_profiles.status (the same login can be active at another tenant).
-- No scope helper and no self-forbidden check, matching every other staff
-- RPC's existing convention (staff/membership isn't scope-restricted
-- anywhere in this codebase, and a revoked staff member's own
-- has_tenant_permission check for this tenant already fails before any
-- self-check would even be reached).

create or replace function public.restore_staff_account_access(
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

  if v_target.status <> 'revoked' then
    raise exception 'ACCOUNT_MANAGEMENT_NOT_REVOKED';
  end if;

  update public.memberships
  set status = 'active'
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
    'identity.account.access_restored', 'membership', p_membership_id, 'success', 'server_action',
    jsonb_build_object('status', 'revoked'),
    jsonb_build_object('status', 'active'),
    jsonb_build_object('description', 'Staff account access was restored through the identity RPC.')
  );

  return query select v_target.user_profile_id;
end;
$$;

revoke all on function public.restore_staff_account_access(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.restore_staff_account_access(uuid, text, uuid) to authenticated;

comment on function public.restore_staff_account_access(uuid, text, uuid)
is 'Exact inverse of revoke_staff_account_access - re-enables a previously revoked staff login by flipping memberships.status back to active (never touches the shared user_profiles.status). Rejects the call if the membership is not currently revoked.';
