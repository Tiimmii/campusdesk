-- S16-3 (Epic 12, Story 12.3): Edit a custom role's permissions with dual
-- sign-off.
--
-- Task 1: propose_role_template_change never validated that p_entity_id
-- (for 'edit'/'delete') actually refers to an existing, tenant-owned,
-- non-system role_templates row. resolve_role_template_change's own
-- tenant-scoping check (000162, Story 12.2's own review fix) would
-- eventually catch a bad entity_id - but only at RESOLUTION time, after a
-- second admin already reviewed and signed off on a proposal that was
-- broken from the start. Fail fast at propose time instead.

create or replace function public.propose_role_template_change(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_action text,
  p_entity_id uuid,
  p_proposed_state jsonb,
  p_idempotency_key uuid
)
returns table (approval_request_id uuid, status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.approval_requests%rowtype;
  v_admin_count integer;
  v_id uuid;
  v_status text;
  v_recipient record;
begin
  if p_action not in ('create', 'edit', 'delete') then
    raise exception 'CUSTOM_ROLE_INVALID_ACTION';
  end if;

  if p_action = 'create' and p_entity_id is not null then
    raise exception 'CUSTOM_ROLE_INVALID_ACTION';
  end if;

  if p_action in ('edit', 'delete') and p_entity_id is null then
    raise exception 'CUSTOM_ROLE_INVALID_ACTION';
  end if;

  select * into v_actor from public.resolve_custom_role_actor(p_tenant_id, p_tenant_slug);

  -- Code review fix: idempotency replay must short-circuit BEFORE any
  -- check that depends on current mutable state (the target-exists check
  -- below, proposed_state validation) - otherwise a legitimate retry of an
  -- already-succeeded proposal can be rejected because the world moved on
  -- since the original call (e.g. the target role was since soft-deleted).
  -- Mirrors resolve_role_template_change's own ordering (000162): its
  -- idempotency-replay check runs immediately after locating the row,
  -- before any of its state-dependent validation.
  select * into v_existing
  from public.approval_requests ar
  where ar.tenant_id = p_tenant_id and ar.idempotency_key = p_idempotency_key
  for update;

  if v_existing.id is not null then
    if v_existing.action is distinct from p_action
      or v_existing.entity_id is distinct from p_entity_id
      or v_existing.proposed_state is distinct from p_proposed_state then
      raise exception 'CUSTOM_ROLE_IDEMPOTENCY_KEY_REUSED';
    end if;

    return query select v_existing.id, v_existing.status;
    return;
  end if;

  -- Story 12.3's own fix: for edit/delete, the target must be a real,
  -- tenant-owned, non-system, still-live role_templates row - not a system
  -- template, not another tenant's role, not a nonexistent id, and not a
  -- role already soft-deleted by a prior approved 'delete' proposal.
  if p_action in ('edit', 'delete') then
    if not exists (
      select 1
      from public.role_templates rt
      where rt.id = p_entity_id
        and rt.tenant_id = p_tenant_id
        and rt.is_system_template = false
        and rt.is_assignable = true
    ) then
      raise exception 'CUSTOM_ROLE_TARGET_NOT_FOUND';
    end if;
  end if;

  -- Code review fix (Story 12.1): proposed_state was previously stored as
  -- fully opaque jsonb with zero validation - a fabricated or garbage
  -- payload would sail through to a live pending row two admins could sign
  -- off on. Validates adaptively (only the keys actually present), so
  -- future actions with a different proposed_state shape aren't forced
  -- into 'create''s own shape.
  if p_proposed_state ? 'name' then
    if coalesce(nullif(trim(p_proposed_state->>'name'), ''), '') = '' then
      raise exception 'CUSTOM_ROLE_INVALID_NAME';
    end if;
  end if;

  if p_proposed_state ? 'permissionCodes' then
    if exists (
      select 1
      from jsonb_array_elements_text(p_proposed_state->'permissionCodes') as elems(code)
      where not exists (select 1 from public.permissions p where p.code = elems.code)
    ) then
      raise exception 'CUSTOM_ROLE_UNKNOWN_PERMISSION_CODE';
    end if;
  end if;

  select count(*) into v_admin_count
  from public.memberships m
  join public.role_templates rt on rt.id = m.role_template_id
  join public.user_profiles up on up.id = m.user_profile_id
  where m.tenant_id = p_tenant_id
    and m.status = 'active'
    and m.deleted_at is null
    and rt.slug = 'school_administrator'
    and up.status = 'active'
    and up.deleted_at is null;

  if v_admin_count < 2 then
    raise exception 'CUSTOM_ROLE_INSUFFICIENT_ADMINS';
  end if;

  insert into public.approval_requests (
    tenant_id, entity_type, entity_id, action, proposed_state, proposed_by, idempotency_key
  ) values (
    p_tenant_id, 'role_template', p_entity_id, p_action, p_proposed_state, v_actor.actor_profile_id, p_idempotency_key
  )
  returning approval_requests.id, approval_requests.status into v_id, v_status;

  -- AC4 (Story 12.1): every OTHER active School Administrator on the
  -- tenant is notified, never the proposer themselves, via the
  -- already-shipped Notification Engine (000139) - not a second delivery
  -- mechanism.
  for v_recipient in
    select up.id as profile_id
    from public.memberships m
    join public.role_templates rt on rt.id = m.role_template_id
    join public.user_profiles up on up.id = m.user_profile_id
    where m.tenant_id = p_tenant_id
      and m.status = 'active'
      and m.deleted_at is null
      and rt.slug = 'school_administrator'
      and up.id is distinct from v_actor.actor_profile_id
      and up.status = 'active'
      and up.deleted_at is null
  loop
    perform public.create_notification(
      p_tenant_id,
      v_recipient.profile_id,
      'role_approval',
      'A custom role proposal needs your review',
      'A School Administrator proposed a role template change that requires your sign-off before it can go live.',
      '/' || p_tenant_slug || '/permissions',
      'approval_request',
      v_id
    );
  end loop;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'role_template.change_proposed', 'approval_request', v_id, 'success', 'server_action',
    jsonb_build_object('action', p_action, 'entity_id', p_entity_id, 'proposed_state', p_proposed_state),
    jsonb_build_object('description', 'A role template change was proposed and is pending a second School Administrator''s approval.')
  );

  return query select v_id, v_status;
exception
  when unique_violation then
    -- Genuine concurrent double-submit racing on the table's own
    -- unique(tenant_id, idempotency_key) constraint - mirrors
    -- initiate_payment_subaccount's/record_payment's own unique_violation
    -- handler: return the winning row rather than raising.
    select ar.id, ar.status into v_id, v_status
    from public.approval_requests ar
    where ar.tenant_id = p_tenant_id and ar.idempotency_key = p_idempotency_key;
    return query select v_id, v_status;
end;
$$;

revoke all on function public.propose_role_template_change(uuid, text, text, uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.propose_role_template_change(uuid, text, text, uuid, jsonb, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- list_pending_role_approval_requests: return entity_id too (Task 4).
--
-- An 'edit' proposal's own proposed_state has no 'name' (Scope Decision #4 -
-- permissions-only) - the pending list needs entity_id to look the role's
-- current display name up from the tenant's own already-fetched custom
-- roles list, instead of showing "Untitled role" for every edit proposal.
-- Same drop+create-not-replace shape as 000162's own identical fix -
-- CREATE OR REPLACE cannot change a function's return row type.
-- ---------------------------------------------------------------------------

drop function public.list_pending_role_approval_requests(uuid, text);

create function public.list_pending_role_approval_requests(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  id uuid,
  action text,
  entity_id uuid,
  proposed_state jsonb,
  proposed_by uuid,
  proposed_by_name text,
  status text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
begin
  select * into v_actor from public.resolve_custom_role_actor(p_tenant_id, p_tenant_slug);

  return query
  select ar.id, ar.action, ar.entity_id, ar.proposed_state, ar.proposed_by, up.display_name, ar.status, ar.created_at
  from public.approval_requests ar
  join public.user_profiles up on up.id = ar.proposed_by
  where ar.tenant_id = p_tenant_id
    and ar.entity_type = 'role_template'
    and ar.status = 'pending'
  order by ar.created_at desc;
end;
$$;

revoke all on function public.list_pending_role_approval_requests(uuid, text) from public, anon, authenticated;
grant execute on function public.list_pending_role_approval_requests(uuid, text) to authenticated;
