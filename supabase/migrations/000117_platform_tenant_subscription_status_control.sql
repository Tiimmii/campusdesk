-- User-reported gap: tenants.subscription_status ('trial'/'active'/
-- 'past_due'/'suspended'/'cancelled', 000001) is only ever written once,
-- at provisioning time (000003_access_request_provisioning.sql) - no RPC
-- anywhere lets Platform change it afterward, despite the Platform tenant detail
-- page displaying it as if it were live governance data. Mirrors
-- update_tenant_status's (000006) exact shape: same actor-resolution
-- pattern (needs the real platform membership row id for the audit trail's
-- membership_id column, so has_platform_role() alone isn't enough here
-- either), same tenant_status.manage permission (this is the same
-- "Platform governance action on a tenant" bucket update_tenant_status
-- already uses - not a new permission), same audit-event-in-transaction
-- discipline. Unlike tenant.status (a restricted state machine - suspend/
-- reactivate only), subscription_status has no such workflow requested;
-- any of the 5 valid values to any other is a legitimate manual
-- correction/upgrade/downgrade an Platform operator might need to make.
create or replace function public.update_tenant_subscription_status(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_next_subscription_status text,
  p_reason text
)
returns table (
  tenant_id uuid,
  tenant_slug text,
  previous_subscription_status text,
  new_subscription_status text,
  reason text,
  changed_at timestamptz,
  audit_event_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_profile_id uuid;
  v_actor_auth_user_id uuid := auth.uid();
  v_platform_membership_id uuid;
  v_target_tenant public.tenants%rowtype;
  v_platform_module_id uuid;
  v_previous_subscription_status text;
  v_changed_at timestamptz := now();
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_audit_event_id uuid;
begin
  if p_next_subscription_status not in ('trial', 'active', 'past_due', 'suspended', 'cancelled') then
    raise exception 'TENANT_SUBSCRIPTION_STATUS_UPDATE_INVALID_VALUE';
  end if;

  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = auth.uid()
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'TENANT_SUBSCRIPTION_STATUS_UPDATE_PROFILE_REQUIRED';
  end if;

  select m.id
  into v_platform_membership_id
  from public.memberships m
  join public.role_templates rt on rt.id = m.role_template_id
  join public.tenants t on t.id = m.tenant_id
  where m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
    and rt.slug = 'platform_super_admin'
    and t.tenant_type = 'platform'
    and t.status = 'active'
    and t.deleted_at is null
  limit 1;

  if v_platform_membership_id is null then
    raise exception 'TENANT_SUBSCRIPTION_STATUS_UPDATE_FORBIDDEN';
  end if;

  select *
  into v_target_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_target_tenant.id is null then
    raise exception 'TENANT_SUBSCRIPTION_STATUS_UPDATE_TENANT_NOT_FOUND';
  end if;

  v_previous_subscription_status := v_target_tenant.subscription_status;

  if v_previous_subscription_status = p_next_subscription_status then
    raise exception 'TENANT_SUBSCRIPTION_STATUS_UPDATE_NOOP';
  end if;

  select m.id
  into v_platform_module_id
  from public.modules m
  where m.slug = 'platform'
    and m.is_active = true;

  if v_platform_module_id is null then
    raise exception 'TENANT_SUBSCRIPTION_STATUS_UPDATE_AUDIT_MODULE_NOT_FOUND';
  end if;

  update public.tenants
  set subscription_status = p_next_subscription_status,
      updated_at = v_changed_at
  where id = p_tenant_id;

  insert into public.audit_events (
    tenant_id,
    actor_profile_id,
    actor_auth_user_id,
    membership_id,
    module_id,
    action,
    entity_type,
    entity_id,
    outcome,
    source,
    previous_values,
    new_values,
    data
  )
  values (
    p_tenant_id,
    v_actor_profile_id,
    v_actor_auth_user_id,
    v_platform_membership_id,
    v_platform_module_id,
    'tenant_subscription_status.updated',
    'tenant',
    p_tenant_id,
    'success',
    'server_action',
    jsonb_build_object('subscriptionStatus', v_previous_subscription_status),
    jsonb_build_object('subscriptionStatus', p_next_subscription_status),
    jsonb_build_object(
      'reason', coalesce(v_reason, 'Updated by Platform.'),
      'description', 'Tenant subscription status was updated by Platform.'
    )
  )
  returning id into v_audit_event_id;

  return query
  select
    p_tenant_id,
    p_tenant_slug,
    v_previous_subscription_status,
    p_next_subscription_status,
    v_reason,
    v_changed_at,
    v_audit_event_id;
end;
$$;

revoke all on function public.update_tenant_subscription_status(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.update_tenant_subscription_status(uuid, text, text, text) to authenticated;

comment on function public.update_tenant_subscription_status(uuid, text, text, text)
is 'Platform-only: manually correct/upgrade/downgrade a school tenant''s subscription_status (trial/active/past_due/suspended/cancelled) - previously only ever set once at provisioning time, with no way to change it afterward. Gated on tenant_status.manage (the same permission update_tenant_status already uses), mirrors that function''s exact actor-resolution and in-transaction-audit pattern.';
