-- Live feedback (2026-09-03): "Are there no audits for who makes payments?"
-- Audits for online payments DO exist - confirm_online_payment
-- (000146_online_fee_payments.sql) writes a finance.payment.recorded
-- audit_events row for every confirmed online payment, carrying the payer's
-- identity in actor_auth_user_id. But that row deliberately leaves
-- actor_profile_id null (the payer-initiated flow has no staff-actor
-- profile resolution step the way record_payment's resolve_finance_actor
-- does) - and list_audit_events (000102) only ever resolved the actor via
-- `left join user_profiles up on up.id = ae.actor_profile_id`, so every
-- online-payment audit row showed no actor name/email at all in the Audit
-- log UI, even though the real identity was sitting right there in
-- actor_auth_user_id.
--
-- Fix: fall back to matching user_profiles.auth_user_id when
-- actor_profile_id is null, so an online-payment row resolves to the
-- actual payer, not a blank/"System" actor. Same signature/return shape as
-- 000102 - plain create or replace, no drop needed.

create or replace function public.list_audit_events(
  p_tenant_id uuid,
  p_filter_tenant_id uuid default null,
  p_search text default null,
  p_action text default null,
  p_module_id uuid default null,
  p_module_platform_only boolean default false,
  p_entity_type text default null,
  p_entity_id uuid default null,
  p_outcome text default null,
  p_date_from timestamptz default null,
  p_date_to timestamptz default null,
  p_page int default 1,
  p_page_size int default 25
)
returns table (
  id uuid,
  action text,
  outcome text,
  entity_type text,
  entity_id uuid,
  source text,
  occurred_at timestamptz,
  previous_values jsonb,
  new_values jsonb,
  actor_display_name text,
  actor_email text,
  row_tenant_id uuid,
  tenant_display_name text,
  tenant_slug text,
  module_display_name text,
  module_slug text,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_page int := greatest(1, p_page);
  v_page_size int := greatest(1, least(p_page_size, 100));
  v_offset int := (v_page - 1) * v_page_size;
begin
  if p_tenant_id is not null then
    if not public.has_tenant_permission(p_tenant_id, 'audit.read') then
      raise exception 'AUDIT_FORBIDDEN' using errcode = '42501';
    end if;
  else
    if not public.has_platform_role('platform_super_admin') then
      raise exception 'AUDIT_FORBIDDEN' using errcode = '42501';
    end if;
  end if;

  return query
    select
      ae.id,
      ae.action,
      ae.outcome,
      ae.entity_type,
      ae.entity_id,
      ae.source,
      ae.occurred_at,
      ae.previous_values,
      ae.new_values,
      up.display_name as actor_display_name,
      up.email as actor_email,
      ae.tenant_id as row_tenant_id,
      t.display_name as tenant_display_name,
      t.slug as tenant_slug,
      m.display_name as module_display_name,
      m.slug as module_slug,
      count(*) over() as total_count
    from public.audit_events ae
    left join public.user_profiles up
      on up.id = ae.actor_profile_id
      or (ae.actor_profile_id is null and up.auth_user_id = ae.actor_auth_user_id)
    left join public.tenants t on t.id = ae.tenant_id
    left join public.modules m on m.id = ae.module_id
    where
      (p_tenant_id is null or ae.tenant_id = p_tenant_id)
      and (p_tenant_id is not null or p_filter_tenant_id is null or ae.tenant_id = p_filter_tenant_id)
      and (p_action is null or ae.action = p_action)
      and (
        case
          when p_module_platform_only then ae.module_id is null
          when p_module_id is not null then ae.module_id = p_module_id
          else true
        end
      )
      and (p_entity_type is null or ae.entity_type = p_entity_type)
      and (p_entity_id is null or ae.entity_id = p_entity_id)
      and (p_outcome is null or ae.outcome = p_outcome)
      and (p_date_from is null or ae.occurred_at >= p_date_from)
      and (p_date_to is null or ae.occurred_at <= p_date_to)
      and (
        p_search is null
        or up.display_name ilike '%' || p_search || '%'
        or up.email ilike '%' || p_search || '%'
      )
    order by ae.occurred_at desc
    limit v_page_size
    offset v_offset;
end;
$$;

comment on function public.list_audit_events(uuid, uuid, text, text, uuid, boolean, text, uuid, text, timestamptz, timestamptz, int, int)
is 'Audit log list query (000102), extended (live feedback, 2026-09-03) to also resolve the actor via auth_user_id when actor_profile_id is null - online payments (confirm_online_payment) only ever set actor_auth_user_id, so without this fallback every online-payment audit row showed no actor identity at all. security definer so it can resolve actor display_name/email despite user_profiles'' self-only RLS. p_tenant_id null means platform scope (audit.platform_read), non-null means that tenant only (audit.read). total_count is the same on every returned row (count(*) over()), for pagination.';

grant execute on function public.list_audit_events(uuid, uuid, text, text, uuid, boolean, text, uuid, text, timestamptz, timestamptz, int, int) to authenticated;
