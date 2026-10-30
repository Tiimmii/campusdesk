-- S16-2 (Epic 12, Story 12.2): Approve or reject a pending role change.
--
-- Task 1: role_templates.slug is uniquely constrained GLOBALLY today
-- (uidx_role_templates_slug, 000001_platform_foundation.sql line 178), which
-- was never a problem while every row was a hand-picked, globally-unique
-- system template. This story materializes the FIRST tenant-owned rows with
-- slugs derived from a School Administrator's free-text role name - two
-- different schools both naming a role "Exam Coordinator" would collide on
-- that same global index. Split into two partial unique indexes: system
-- templates (tenant_id is null) keep global uniqueness unchanged; custom
-- roles (tenant_id is not null) get per-tenant uniqueness instead.

drop index public.uidx_role_templates_slug;

create unique index uidx_role_templates_slug_system on public.role_templates (slug) where tenant_id is null;
create unique index uidx_role_templates_tenant_slug on public.role_templates (tenant_id, slug) where tenant_id is not null;

-- Any future migration/seed inserting a SYSTEM role_templates row (every
-- existing one does, e.g. 000137/000138/000161's own "self-sufficient
-- migration" role-catalog copies) must use
-- `on conflict (slug) where tenant_id is null do update ...`, not a bare
-- `on conflict (slug)` - a partial unique index only resolves as an ON
-- CONFLICT arbiter when the clause's own WHERE matches the index predicate
-- exactly. supabase/seeds/001_platform_catalog.sql was updated to match in
-- this same story; migrations before this one (000137/000138/000161) did
-- not need changing since they ran earlier in the sequence, before this
-- index swap existed at the time they executed.

-- ---------------------------------------------------------------------------
-- resolve_role_template_change
--
-- Task 2: the generic resolution RPC. Handles 'create'/'edit'/'delete' per
-- architecture.md SS5.2's own resolution shape, even though only 'create'
-- proposals can exist today (Stories 12.3/12.4, which add edit/delete
-- proposal UI, haven't shipped). Self-approval is blocked server-side
-- (resolved_by != proposed_by) - the real, non-bypassable boundary; the UI
-- also hides the buttons on the proposer's own row as a first line.
-- ---------------------------------------------------------------------------

create or replace function public.resolve_role_template_change(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_approval_request_id uuid,
  p_decision text,
  p_idempotency_key uuid
)
returns table (approval_request_id uuid, status text, role_template_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_request public.approval_requests%rowtype;
  v_role_template_id uuid;
  v_base_slug text;
  v_slug text;
  v_suffix integer;
  v_permission_code text;
  v_target_exists boolean;
begin
  if p_decision not in ('approve', 'reject') then
    raise exception 'CUSTOM_ROLE_INVALID_DECISION';
  end if;

  select * into v_actor from public.resolve_custom_role_actor(p_tenant_id, p_tenant_slug);

  -- Look up the target request. Locked, tenant-scoped, entity-type-scoped
  -- (defense-in-depth - approval_requests is a generic table by design,
  -- this RPC only ever handles its own domain even though nothing else
  -- writes to it yet). Status is checked separately below, not here, so an
  -- already-resolved request can still be found for the idempotency-replay
  -- check that comes next.
  select * into v_request
  from public.approval_requests ar
  where ar.id = p_approval_request_id
    and ar.tenant_id = p_tenant_id
    and ar.entity_type = 'role_template'
  for update;

  if v_request.id is null then
    raise exception 'CUSTOM_ROLE_APPROVAL_NOT_FOUND';
  end if;

  -- Exact-key replay of an ALREADY-RESOLVED request: return the prior
  -- outcome as a safe no-op rather than re-resolving. Code review fix: also
  -- verifies the replayed p_decision matches the RECORDED outcome - without
  -- this, replaying a 'reject' against a key that actually resolved to
  -- 'approved' (or vice versa) would silently return the stale approved
  -- outcome, and the Server Action's toast (driven by the client's
  -- requested decision, not this row) would misreport what happened.
  if v_request.status <> 'pending' and v_request.idempotency_resolution_key = p_idempotency_key then
    if (p_decision = 'approve' and v_request.status <> 'approved')
      or (p_decision = 'reject' and v_request.status <> 'rejected') then
      raise exception 'CUSTOM_ROLE_IDEMPOTENCY_KEY_REUSED';
    end if;
    return query select v_request.id, v_request.status, v_request.entity_id;
    return;
  end if;

  if v_request.status <> 'pending' then
    raise exception 'CUSTOM_ROLE_APPROVAL_NOT_PENDING';
  end if;

  -- Self-approval is blocked server-side (architecture.md SS5.2) - checked
  -- before branching on decision, applies to both approve and reject.
  if v_request.proposed_by = v_actor.actor_profile_id then
    raise exception 'CUSTOM_ROLE_SELF_APPROVAL_BLOCKED';
  end if;

  if p_decision = 'reject' then
    update public.approval_requests
    set status = 'rejected',
        resolved_by = v_actor.actor_profile_id,
        resolved_at = now(),
        idempotency_resolution_key = p_idempotency_key
    where id = v_request.id;

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, new_values, data
    )
    values (
      p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
      'role_template.change_rejected', 'approval_request', v_request.id, 'success', 'server_action',
      jsonb_build_object('status', 'rejected'),
      jsonb_build_object(
        'description', 'A proposed role template change was rejected.',
        'resolved_by', v_actor.actor_profile_id,
        'proposed_by', v_request.proposed_by
      )
    );

    perform public.create_notification(
      p_tenant_id,
      v_request.proposed_by,
      'role_approval',
      'Your custom role proposal was rejected',
      coalesce(v_request.proposed_state->>'name', 'Your proposal') || ' was reviewed and rejected by another School Administrator.',
      '/' || p_tenant_slug || '/permissions',
      'approval_request',
      v_request.id
    );

    return query select v_request.id, 'rejected'::text, null::uuid;
    return;
  end if;

  -- p_decision = 'approve' from here on.
  if v_request.action = 'create' then
    v_base_slug := lower(regexp_replace(trim(v_request.proposed_state->>'name'), '[^a-z0-9]+', '_', 'gi'));
    v_base_slug := regexp_replace(v_base_slug, '^_+|_+$', '', 'g');
    if v_base_slug = '' or v_base_slug is null then
      v_base_slug := 'custom_role';
    end if;

    -- Code review fix: the previous "check exists, then insert" shape had a
    -- TOCTOU race - two same-tenant proposals normalizing to the same slug,
    -- approved concurrently, could both pass the exists check before either
    -- committed, and the loser's insert would hit
    -- uidx_role_templates_tenant_slug with a raw, unhandled error instead of
    -- the graceful suffixing Scope Decision #4 promises. Insert-and-catch is
    -- race-safe: the unique index itself is the source of truth, not a
    -- separate pre-check.
    v_slug := v_base_slug;
    v_suffix := 1;
    loop
      begin
        insert into public.role_templates (
          tenant_id, slug, display_name, template_scope, is_system_template, is_assignable, display_order
        ) values (
          p_tenant_id, v_slug, v_request.proposed_state->>'name', 'tenant', false, true, 1000
        )
        returning id into v_role_template_id;
        exit;
      exception
        when unique_violation then
          v_suffix := v_suffix + 1;
          v_slug := v_base_slug || '_' || v_suffix;
          if v_suffix > 100 then
            raise;
          end if;
      end;
    end loop;

    -- Code review fix: `select distinct` guards against a duplicate code
    -- within the same proposed permissionCodes array (propose_role_template_
    -- change only validates each code EXISTS, not that the array is
    -- duplicate-free) - without it, a repeated code raised a raw
    -- unique_violation on role_template_permissions' own pair index.
    for v_permission_code in
      select distinct code
      from jsonb_array_elements_text(v_request.proposed_state->'permissionCodes') as elems(code)
    loop
      insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
      select v_role_template_id, p.id, true, false
      from public.permissions p
      where p.code = v_permission_code;
    end loop;
  elsif v_request.action = 'edit' then
    -- Unreachable today (Story 12.3 not yet shipped) - applies the proposed
    -- permission set atomically to the live role per architecture.md SS5.2.
    -- No name/slug change support - proposed_state's edit shape is Story
    -- 12.3's own design choice to make, this is a structural placeholder.
    --
    -- Code review fix: re-resolves the target row scoped to THIS tenant and
    -- excludes system templates (tenant_id is null) before mutating it -
    -- without this, a future propose-side validation bug (Stories 12.3/12.4
    -- own job) could let this shared RPC edit another tenant's role or a
    -- platform-wide system role like school_administrator. Also closes the
    -- "silently affects 0 rows" gap a bare UPDATE by id had.
    select exists (
      select 1 from public.role_templates rt
      where rt.id = v_request.entity_id and rt.tenant_id = p_tenant_id
    ) into v_target_exists;

    if not v_target_exists then
      raise exception 'CUSTOM_ROLE_APPROVAL_TARGET_NOT_FOUND';
    end if;

    -- Qualified explicitly: RETURNS TABLE's own `role_template_id` output
    -- column shadows a bare reference here, same class of bug this
    -- migration's Dev Notes already flagged from Story 12.1's own
    -- jsonb_array_elements_text incident - caught this time via the pgTAP
    -- suite's own "ambiguous column reference" error, not a silent no-op.
    delete from public.role_template_permissions rtp
    where rtp.role_template_id = v_request.entity_id;

    for v_permission_code in
      select distinct code
      from jsonb_array_elements_text(v_request.proposed_state->'permissionCodes') as elems(code)
    loop
      insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
      select v_request.entity_id, p.id, true, false
      from public.permissions p
      where p.code = v_permission_code;
    end loop;

    v_role_template_id := v_request.entity_id;
  elsif v_request.action = 'delete' then
    -- Unreachable today (Story 12.4 not yet shipped, no assignment guard -
    -- explicitly that story's own job per architecture.md SS5.2).
    --
    -- Code review fix: same tenant/system-template scoping as the 'edit'
    -- branch above, for the same reason.
    update public.role_templates
    set is_assignable = false
    where id = v_request.entity_id
      and tenant_id = p_tenant_id;

    if not found then
      raise exception 'CUSTOM_ROLE_APPROVAL_TARGET_NOT_FOUND';
    end if;

    v_role_template_id := v_request.entity_id;
  end if;

  -- Code review fix: entity_id was never backfilled with the newly-
  -- materialized role's id on a 'create' approval - an exact-idempotency-key
  -- replay (above) reads entity_id back off this row, so it previously
  -- returned role_template_id: null for a role that really was created.
  update public.approval_requests
  set status = 'approved',
      resolved_by = v_actor.actor_profile_id,
      resolved_at = now(),
      idempotency_resolution_key = p_idempotency_key,
      entity_id = v_role_template_id
  where id = v_request.id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'role_template.change_approved', 'approval_request', v_request.id, 'success', 'server_action',
    jsonb_build_object('status', 'approved', 'role_template_id', v_role_template_id),
    jsonb_build_object(
      'description', 'A proposed role template change was approved.',
      'resolved_by', v_actor.actor_profile_id,
      'proposed_by', v_request.proposed_by
    )
  );

  perform public.create_notification(
    p_tenant_id,
    v_request.proposed_by,
    'role_approval',
    'Your custom role proposal was approved',
    coalesce(v_request.proposed_state->>'name', 'Your proposal') || ' was reviewed and approved by another School Administrator.',
    '/' || p_tenant_slug || '/permissions',
    'approval_request',
    v_request.id
  );

  return query select v_request.id, 'approved'::text, v_role_template_id;
end;
$$;

revoke all on function public.resolve_role_template_change(uuid, text, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.resolve_role_template_change(uuid, text, uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- approval_requests.idempotency_resolution_key
--
-- The propose-side idempotency_key column already exists (000161) and is
-- scoped to the initial insert. Resolution is a separate mutation on the
-- same row - a second idempotency key column (nullable, only set once
-- resolved) lets a resolution replay be recognized without reusing or
-- conflicting with the propose-side key.
-- ---------------------------------------------------------------------------

alter table public.approval_requests
  add column idempotency_resolution_key uuid;

-- Code review fix: propose_role_template_change's own idempotency_key is
-- backed by a real unique index (000161) - this resolution-side key had no
-- equivalent enforcement, so the same key could silently be reused across
-- multiple DIFFERENT requests with no rejection. Matches the propose-side
-- rigor now.
create unique index uidx_approval_requests_tenant_resolution_key
  on public.approval_requests (tenant_id, idempotency_resolution_key)
  where idempotency_resolution_key is not null;

-- ---------------------------------------------------------------------------
-- list_pending_role_approval_requests: return proposed_by too (Task 3).
--
-- Additive change to an existing RPC's return shape. Correction to this
-- story's own Scope Decision #10, caught live while writing this migration:
-- `create or replace function` CANNOT change a function's return row type at
-- all (SQLSTATE 42P13, "cannot change return type of existing function"),
-- even with an unchanged argument list - that gotcha only covers the
-- argument list creating a new overload, not the return shape. The fix is a
-- plain `drop function` + fresh `create function`, safe here since this
-- migration hasn't been pushed yet (verified via mcp__supabase__list_migrations,
-- remote still at 000160).
-- ---------------------------------------------------------------------------

drop function public.list_pending_role_approval_requests(uuid, text);

create function public.list_pending_role_approval_requests(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  id uuid,
  action text,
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
  select ar.id, ar.action, ar.proposed_state, ar.proposed_by, up.display_name, ar.status, ar.created_at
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

-- ---------------------------------------------------------------------------
-- Audit constants (Task 3): role_template.change_approved/rejected written
-- above - src/lib/audit/events.ts needs matching AUDIT_ACTIONS entries so
-- the Audit Log UI renders them legibly (TypeScript-side, not this file).
-- ---------------------------------------------------------------------------
