-- Remove a staff membership that was never given an employment record.
--
-- Reported live: a staff member can be invited (creating a membership) via
-- the "Invite a staff member" flow without ever getting a staff employment
-- record attached (the "Add the first employment record" flow is separate
-- and optional). If that invite was a mistake, there was previously no way
-- to undo it - "Mark terminated" and "Delete" both require staff.id, which
-- doesn't exist for an unattached membership, so both actions are hidden
-- for that row with no alternative offered.
--
-- This is deliberately narrower than a general "remove any membership"
-- capability: it only allows removal when NO staff record has ever been
-- attached (no employment/domain data exists to lose or orphan). A
-- membership that already has a staff record must go through the existing
-- archive-then-delete staff flow first, same as every other domain.
--
-- Memberships already support soft delete (status + deleted_at, per
-- 000001) and update_membership_assignment (000020) already treats
-- membership.manage as platform-tier/module-independent - this mirrors
-- both patterns rather than introducing a hard DELETE. listStaff already
-- filters memberships on deleted_at is null, so this makes the row
-- disappear from the Staff table exactly like every other soft-delete in
-- this codebase.
create or replace function public.remove_unattached_staff_membership(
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
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_target public.memberships%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STAFF_MEMBERSHIP_REMOVAL_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_tenant.id is null then
    raise exception 'STAFF_MEMBERSHIP_REMOVAL_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'STAFF_MEMBERSHIP_REMOVAL_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STAFF_MEMBERSHIP_REMOVAL_TENANT_NOT_ACTIVE';
  end if;

  -- Deliberately NOT module-gated: membership.manage is platform-tier
  -- authorization (mirrors update_membership_assignment in 000020) and
  -- must keep working regardless of which domain modules are active.
  if not public.has_tenant_permission(p_tenant_id, 'membership.manage') then
    raise exception 'STAFF_MEMBERSHIP_REMOVAL_FORBIDDEN';
  end if;

  select *
  into v_target
  from public.memberships
  where id = p_membership_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if v_target.id is null then
    raise exception 'STAFF_MEMBERSHIP_REMOVAL_NOT_FOUND';
  end if;

  if v_target.user_profile_id = v_actor_profile_id then
    raise exception 'STAFF_MEMBERSHIP_REMOVAL_SELF_FORBIDDEN';
  end if;

  if exists (
    select 1
    from public.staff s
    where s.membership_id = p_membership_id
      and s.deleted_at is null
  ) then
    raise exception 'STAFF_MEMBERSHIP_REMOVAL_HAS_EMPLOYMENT_RECORD';
  end if;

  select m.id, m.scope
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

  update public.memberships
  set status = 'revoked',
      deleted_at = now(),
      updated_at = now()
  where id = p_membership_id
    and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_actor_membership.id, v_module_id,
    'membership.removed', 'membership', p_membership_id, 'success', 'server_action',
    jsonb_build_object(
      'status', v_target.status,
      'role_template_id', v_target.role_template_id
    ),
    jsonb_build_object('status', 'revoked'),
    jsonb_build_object(
      'description', 'A staff membership with no attached employment record was removed.',
      'auditContract', 'Row soft-delete and audit insert run inside one database function transaction.'
    )
  );

  return query select p_membership_id;
end;
$$;

grant execute on function public.remove_unattached_staff_membership(uuid, text, uuid) to authenticated;
revoke execute on function public.remove_unattached_staff_membership(uuid, text, uuid)
  from public, anon;
