-- S15-2 (Epic 11, Story 11.2): Configure commission and service fee.
--
-- Resolves OQ-10/OQ-11 for this story's scope: one row per tenant in
-- `payment_commission_settings`, including a dedicated row for the
-- singleton platform tenant representing the platform-wide default. A
-- school with no override falls back to that default via
-- get_effective_payment_commission_settings - there is no separate
-- defaults table and no nullable tenant_id.

-- ---------------------------------------------------------------------------
-- Ensure the platform tenant singleton exists
--
-- Confirmed by reading scripts/bootstrap-platform-admin.mjs directly: the
-- singleton tenant_type = 'platform' row is created ONLY by that manual,
-- credential-gated bootstrap script - never by any migration or by
-- supabase/seeds/001_platform_catalog.sql (which runs on every db reset).
-- On a fresh local db reset/CI run the bootstrap script has never run, so
-- without this step the default-row seed below would silently insert
-- nothing and get_effective_payment_commission_settings would have no
-- fallback to resolve to. Mirrors the bootstrap script's own upsert shape
-- exactly (same slug/display_name/legal_name/status) - a no-op in any real
-- environment where the bootstrap script already ran.
-- ---------------------------------------------------------------------------

insert into public.tenants (slug, display_name, legal_name, tenant_type, status, subscription_status)
values ('platform', 'Platform', 'Platform', 'platform', 'active', 'active')
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('finance.commission.manage', 'finance', 'commission', 'manage', 'Configure the platform commission and payer service fee, platform-wide default or per school.', 'critical')
)
insert into public.permissions (code, module_id, area, action, description, sensitivity)
select pr.code, m.id, pr.area, pr.action, pr.description, pr.sensitivity
from permission_rows pr
join public.modules m on m.slug = pr.module_slug
on conflict (code) do update
set module_id = excluded.module_id,
    area = excluded.area,
    action = excluded.action,
    description = excluded.description,
    sensitivity = excluded.sensitivity,
    updated_at = now();

-- platform_super_admin only - this is CampusDesk's own revenue lever, not a
-- school-configurable setting. A school never sees or manages its own
-- commission.
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('platform_super_admin', 'finance.commission.manage', true)
)
insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select rt.id, p.id, true, mr.locked
from mapping_rows mr
join public.role_templates rt on rt.slug = mr.role_slug
join public.permissions p on p.code = mr.permission_code
on conflict (role_template_id, permission_id) do update
set granted = excluded.granted,
    locked = excluded.locked,
    updated_at = now();

-- ---------------------------------------------------------------------------
-- payment_commission_settings
-- ---------------------------------------------------------------------------

create table public.payment_commission_settings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null unique references public.tenants(id) on delete cascade,
  commission_percentage numeric not null check (commission_percentage >= 0 and commission_percentage <= 100),
  service_fee_percentage numeric not null check (service_fee_percentage >= 0 and service_fee_percentage <= 100),
  service_fee_cap_amount numeric not null check (service_fee_cap_amount >= 0),
  -- Nullable: the migration-seeded platform-default row below has no
  -- client-submitted key. Every row written through
  -- set_payment_commission_settings gets a real one, compared directly
  -- against the RPC's own p_idempotency_key argument - tenant_id is already
  -- unique on its own, so (unlike an earlier draft of this migration) there
  -- is deliberately no redundant unique(tenant_id, idempotency_key)
  -- composite constraint here.
  idempotency_key uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger payment_commission_settings_set_updated_at
before update on public.payment_commission_settings
for each row execute function public.set_updated_at();

-- No table access for `authenticated` at all - this is platform-
-- configuration data, read only through the RPCs below. Unlike
-- payment_subaccounts (Story 11.1), there is no legitimate "a school reads
-- its own raw row" use case here - the tenant-facing read path
-- (get_effective_payment_commission_settings) already returns everything a
-- school ever needs, resolved.
alter table public.payment_commission_settings enable row level security;
revoke all on public.payment_commission_settings from public, anon, authenticated;

comment on table public.payment_commission_settings is 'Platform commission + payer service fee, one row per tenant - the platform tenant''s own row is the default a school falls back to until Platform sets an override. Not directly readable by any tenant actor; see get_effective_payment_commission_settings / set_payment_commission_settings.';

-- Seed the platform tenant's own default row - guaranteed to match exactly
-- one row thanks to the ensure-step above. 0/0/0 is a deliberately inert
-- placeholder, not a real business decision - Platform must configure real
-- values through this story's own UI before commission/service-fee revenue
-- actually accrues.
insert into public.payment_commission_settings (tenant_id, commission_percentage, service_fee_percentage, service_fee_cap_amount)
select t.id, 0, 0, 0
from public.tenants t
where t.tenant_type = 'platform'
on conflict (tenant_id) do nothing;

-- ---------------------------------------------------------------------------
-- get_effective_payment_commission_settings
--
-- Tenant-facing read: resolves the tenant's own override if one exists,
-- otherwise falls back to the platform tenant's row. is_platform_default
-- tells the caller which case it got. Story 11.3 calls this at charge-time;
-- do not read the base table directly or reimplement this fallback
-- elsewhere.
--
-- Permission: an authenticated profile with an active membership on
-- p_tenant_id (exactly matching get_payment_subaccount_status's real check
-- from Story 11.1), OR an Platform platform actor - the latter is required so
-- the Platform tenant detail control (Task 2) can prefill a school's effective
-- values despite Platform holding no membership at that school. Commission/
-- service-fee percentages are commercially sensitive per-school data (a
-- competing school should not be able to read another school's negotiated
-- rate by passing its tenant_id) - this is not a broad-read RPC.
--
-- No DB constraint enforces "exactly one platform tenant" - convention
-- only, relied on here via `limit 1` on the fallback branch.
-- ---------------------------------------------------------------------------

create or replace function public.get_effective_payment_commission_settings(
  p_tenant_id uuid
)
returns table (
  commission_percentage numeric,
  service_fee_percentage numeric,
  service_fee_cap_amount numeric,
  is_platform_default boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_profile_id uuid;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = auth.uid()
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'PAYMENT_COMMISSION_PROFILE_REQUIRED';
  end if;

  -- Code review fix: an Platform caller bypasses the membership check below
  -- entirely, so without this, a nonexistent/garbage p_tenant_id would
  -- silently fall through to the platform-default branch instead of a
  -- clear not-found error - masking a real bug in the calling code as a
  -- successful lookup.
  if not exists (select 1 from public.tenants where id = p_tenant_id and deleted_at is null) then
    raise exception 'PAYMENT_COMMISSION_TENANT_NOT_FOUND';
  end if;

  if not exists (
    select 1
    from public.memberships m
    where m.tenant_id = p_tenant_id
      and m.user_profile_id = v_actor_profile_id
      and m.status = 'active'
      and m.deleted_at is null
  ) and not public.has_platform_role('platform_super_admin') then
    raise exception 'PAYMENT_COMMISSION_FORBIDDEN';
  end if;

  return query
  select
    pcs.commission_percentage,
    pcs.service_fee_percentage,
    pcs.service_fee_cap_amount,
    -- Code review fix: previously hardcoded false, mislabeling the
    -- platform tenant's own row as a school override whenever a caller
    -- (e.g. a future platform-settings page) queries it directly.
    t.tenant_type = 'platform'
  from public.payment_commission_settings pcs
  join public.tenants t on t.id = pcs.tenant_id
  where pcs.tenant_id = p_tenant_id

  union all

  select pcs.commission_percentage, pcs.service_fee_percentage, pcs.service_fee_cap_amount, true
  from public.payment_commission_settings pcs
  join public.tenants t on t.id = pcs.tenant_id
  where t.tenant_type = 'platform'
    and not exists (
      select 1 from public.payment_commission_settings where tenant_id = p_tenant_id
    )
  limit 1;
end;
$$;

revoke all on function public.get_effective_payment_commission_settings(uuid) from public, anon, authenticated;
grant execute on function public.get_effective_payment_commission_settings(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- set_payment_commission_settings
--
-- Platform-only. Mirrors grant_broadcast_credits's exact actor-resolution
-- shape (000137_broadcast_credit_ledger.sql): has_platform_role check
-- first, then actor profile resolution, then explicit platform-membership
-- re-verification for the audit event. Target tenant may be 'school' or
-- 'platform' (unlike grant_broadcast_credits's 'school'-only filter) -
-- Platform must also be able to update the platform tenant's own default row
-- through this same RPC.
-- ---------------------------------------------------------------------------

create or replace function public.set_payment_commission_settings(
  p_tenant_id uuid,
  p_idempotency_key uuid,
  p_commission_percentage numeric,
  p_service_fee_percentage numeric,
  p_service_fee_cap_amount numeric
)
returns table (settings_id uuid, audit_event_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_profile_id uuid;
  v_actor_auth_user_id uuid := auth.uid();
  v_platform_membership_id uuid;
  v_target_tenant public.tenants%rowtype;
  v_finance_module_id uuid;
  v_existing public.payment_commission_settings%rowtype;
  v_settings_id uuid;
  v_audit_event_id uuid;
begin
  if not public.has_platform_role('platform_super_admin') then
    raise exception 'PAYMENT_COMMISSION_SET_FORBIDDEN';
  end if;

  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'PAYMENT_COMMISSION_SET_PROFILE_REQUIRED';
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
    raise exception 'PAYMENT_COMMISSION_SET_FORBIDDEN';
  end if;

  select mo.id
  into v_finance_module_id
  from public.modules mo
  where mo.slug = 'finance'
    and mo.is_active = true;

  if v_finance_module_id is null then
    raise exception 'PAYMENT_COMMISSION_SET_AUDIT_MODULE_NOT_FOUND';
  end if;

  -- Code review fix: the platform tenant's own status conventions are not
  -- the same as a school's - reusing grant_broadcast_credits's shared
  -- status in ('setup','active','suspended') list for both types was only
  -- coincidentally safe (the platform tenant's status is always 'active',
  -- itself a member of that list). Validated per type explicitly instead.
  select *
  into v_target_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.deleted_at is null
    and (
      (t.tenant_type = 'school' and t.status in ('setup', 'active', 'suspended'))
      or (t.tenant_type = 'platform' and t.status = 'active')
    );

  if v_target_tenant.id is null then
    raise exception 'PAYMENT_COMMISSION_SET_TENANT_NOT_FOUND';
  end if;

  if p_commission_percentage is null or p_commission_percentage < 0 or p_commission_percentage > 100 then
    raise exception 'PAYMENT_COMMISSION_SET_INVALID_COMMISSION';
  end if;
  if p_service_fee_percentage is null or p_service_fee_percentage < 0 or p_service_fee_percentage > 100 then
    raise exception 'PAYMENT_COMMISSION_SET_INVALID_SERVICE_FEE';
  end if;
  if p_service_fee_cap_amount is null or p_service_fee_cap_amount < 0 then
    raise exception 'PAYMENT_COMMISSION_SET_INVALID_SERVICE_FEE_CAP';
  end if;

  select *
  into v_existing
  from public.payment_commission_settings pcs
  where pcs.tenant_id = p_tenant_id
  for update;

  -- Idempotency-key-first, mirroring record_payment/grant_broadcast_credits
  -- exactly: a resubmission with the same key is only a safe no-op replay
  -- if the payload still matches what's actually stored - otherwise it's a
  -- stale key resubmitted after the form was edited, and silently
  -- returning the old row would discard the edit.
  if v_existing.id is not null and v_existing.idempotency_key = p_idempotency_key then
    if v_existing.commission_percentage is distinct from p_commission_percentage
      or v_existing.service_fee_percentage is distinct from p_service_fee_percentage
      or v_existing.service_fee_cap_amount is distinct from p_service_fee_cap_amount
    then
      raise exception 'PAYMENT_COMMISSION_SET_IDEMPOTENCY_KEY_REUSED';
    end if;
    return query select v_existing.id, null::uuid;
    return;
  end if;

  if v_existing.id is not null then
    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, previous_values, new_values, data
    )
    values (
      p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_platform_membership_id, v_finance_module_id,
      'finance.commission_settings.updated', 'payment_commission_settings', v_existing.id, 'success', 'server_action',
      jsonb_build_object(
        'commission_percentage', v_existing.commission_percentage,
        'service_fee_percentage', v_existing.service_fee_percentage,
        'service_fee_cap_amount', v_existing.service_fee_cap_amount
      ),
      jsonb_build_object(
        'commission_percentage', p_commission_percentage,
        'service_fee_percentage', p_service_fee_percentage,
        'service_fee_cap_amount', p_service_fee_cap_amount
      ),
      jsonb_build_object('description', 'Commission/service-fee settings updated through the finance RPC.')
    )
    returning id into v_audit_event_id;

    update public.payment_commission_settings
    set commission_percentage = p_commission_percentage,
        service_fee_percentage = p_service_fee_percentage,
        service_fee_cap_amount = p_service_fee_cap_amount,
        idempotency_key = p_idempotency_key
    where id = v_existing.id
    returning id into v_settings_id;
  else
    -- Code review fix: exception handling scoped to just this insert (via
    -- a nested block), not the whole outer function - a unique_violation
    -- from any other statement in this RPC (e.g. the audit_events insert)
    -- must not be mis-reported as this specific concurrent-write case.
    begin
      insert into public.payment_commission_settings (
        tenant_id, commission_percentage, service_fee_percentage, service_fee_cap_amount, idempotency_key
      ) values (
        p_tenant_id, p_commission_percentage, p_service_fee_percentage, p_service_fee_cap_amount, p_idempotency_key
      )
      returning id into v_settings_id;
    exception
      when unique_violation then
        -- Genuine concurrent double-submit racing on the table's own
        -- unique(tenant_id) constraint between this transaction's own
        -- initial lookup and its insert (only reachable on a tenant's
        -- genuinely first ever settings row) - mirrors
        -- initiate_payment_subaccount's own unique_violation handler
        -- (000144): the caller can safely retry, the other transaction's
        -- write already won.
        raise exception 'PAYMENT_COMMISSION_SET_CONCURRENT_WRITE';
    end;

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, previous_values, new_values, data
    )
    values (
      p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_platform_membership_id, v_finance_module_id,
      'finance.commission_settings.created', 'payment_commission_settings', v_settings_id, 'success', 'server_action',
      null,
      jsonb_build_object(
        'commission_percentage', p_commission_percentage,
        'service_fee_percentage', p_service_fee_percentage,
        'service_fee_cap_amount', p_service_fee_cap_amount
      ),
      jsonb_build_object('description', 'Commission/service-fee settings created through the finance RPC.')
    )
    returning id into v_audit_event_id;
  end if;

  return query select v_settings_id, v_audit_event_id;
end;
$$;

revoke all on function public.set_payment_commission_settings(uuid, uuid, numeric, numeric, numeric) from public, anon, authenticated;
grant execute on function public.set_payment_commission_settings(uuid, uuid, numeric, numeric, numeric) to authenticated;
