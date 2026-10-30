-- Code review fix (s13-1, all 3 review layers independently flagged this):
-- the audit log's filter-option dropdowns (action, module, entity type,
-- tenant) were populated by SELECTing up to 1000 raw audit_events rows and
-- de-duplicating in JavaScript, not a genuine SQL DISTINCT - Resolved
-- Decision 2 explicitly rejected the hardcoded AUDIT_ACTIONS constant
-- because it "would silently miss a large fraction of real actions", but
-- the row-capped-then-JS-deduped approach reproduces the identical failure
-- mode once a scope has more than ~1000 events: a high-frequency action
-- (e.g. auth.sign_in.success) can fill the whole cap, silently hiding
-- lower-frequency real actions from the dropdown.
--
-- Fix: 4 small, permission-checked RPCs doing a genuine `select distinct`
-- with no row cap at all - the *number of distinct values* for
-- action/entity_type/module is inherently small (dozens, not thousands)
-- regardless of how many total audit_events rows exist, so an uncapped
-- DISTINCT query is cheap and always complete. security definer + an
-- explicit has_tenant_permission/has_platform_role check inside each
-- function, mirroring every other list_* RPC in this codebase
-- (000008_academic_structure_foundation.sql's has_tenant_permission,
-- 000001_platform_foundation.sql's has_platform_role) - RLS alone isn't
-- sufficient here since security definer bypasses it.
--
-- list_distinct_audit_tenants also fixes a second, related finding (Edge
-- Case Hunter): the Platform tenant filter was previously derived only from
-- tenants that already have audit_events rows, so a "View all audit
-- activity" link to a freshly-provisioned tenant with zero history would
-- filter results correctly but show no matching option in the dropdown.
-- This lists all active tenants directly instead.

create or replace function public.list_distinct_audit_actions(
  p_tenant_id uuid
)
returns table (action text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_tenant_id is not null then
    if not public.has_tenant_permission(p_tenant_id, 'audit.read') then
      raise exception 'AUDIT_FORBIDDEN' using errcode = '42501';
    end if;

    return query
      select distinct ae.action
      from public.audit_events ae
      where ae.tenant_id = p_tenant_id
      order by ae.action;
  else
    if not public.has_platform_role('platform_super_admin') then
      raise exception 'AUDIT_FORBIDDEN' using errcode = '42501';
    end if;

    return query
      select distinct ae.action
      from public.audit_events ae
      order by ae.action;
  end if;
end;
$$;

comment on function public.list_distinct_audit_actions(uuid)
is 'Audit log filter options (s13-1 code review fix): genuine DISTINCT, no row cap. p_tenant_id null means platform-wide (audit.platform_read via platform_super_admin), non-null means that tenant only (audit.read).';

grant execute on function public.list_distinct_audit_actions(uuid) to authenticated;

create or replace function public.list_distinct_audit_entity_types(
  p_tenant_id uuid
)
returns table (entity_type text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_tenant_id is not null then
    if not public.has_tenant_permission(p_tenant_id, 'audit.read') then
      raise exception 'AUDIT_FORBIDDEN' using errcode = '42501';
    end if;

    return query
      select distinct ae.entity_type
      from public.audit_events ae
      where ae.tenant_id = p_tenant_id
      order by ae.entity_type;
  else
    if not public.has_platform_role('platform_super_admin') then
      raise exception 'AUDIT_FORBIDDEN' using errcode = '42501';
    end if;

    return query
      select distinct ae.entity_type
      from public.audit_events ae
      order by ae.entity_type;
  end if;
end;
$$;

grant execute on function public.list_distinct_audit_entity_types(uuid) to authenticated;

create or replace function public.list_distinct_audit_modules(
  p_tenant_id uuid
)
returns table (module_id uuid, display_name text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_tenant_id is not null then
    if not public.has_tenant_permission(p_tenant_id, 'audit.read') then
      raise exception 'AUDIT_FORBIDDEN' using errcode = '42501';
    end if;

    return query
      select distinct ae.module_id, m.display_name
      from public.audit_events ae
      left join public.modules m on m.id = ae.module_id
      where ae.tenant_id = p_tenant_id
      order by m.display_name nulls first;
  else
    if not public.has_platform_role('platform_super_admin') then
      raise exception 'AUDIT_FORBIDDEN' using errcode = '42501';
    end if;

    return query
      select distinct ae.module_id, m.display_name
      from public.audit_events ae
      left join public.modules m on m.id = ae.module_id
      order by m.display_name nulls first;
  end if;
end;
$$;

grant execute on function public.list_distinct_audit_modules(uuid) to authenticated;

-- Platform-only (no p_tenant_id parameter needed - the tenant filter itself
-- only exists on the platform-scoped page). Lists all active tenants
-- directly, not just ones with existing audit_events rows.
create or replace function public.list_distinct_audit_tenants()
returns table (tenant_id uuid, display_name text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_platform_role('platform_super_admin') then
    raise exception 'AUDIT_FORBIDDEN' using errcode = '42501';
  end if;

  return query
    select t.id, t.display_name
    from public.tenants t
    where t.tenant_type = 'school'
      and t.deleted_at is null
    order by t.display_name;
end;
$$;

grant execute on function public.list_distinct_audit_tenants() to authenticated;
