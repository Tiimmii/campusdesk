-- Live-caught bug (s13-1, reported by user after shipping): every actor in
-- the audit log rendered as "System" on the Platform platform-scoped view.
-- Root cause: the list query resolved the actor's name/email via a
-- PostgREST embedded join (`user_profiles ( display_name, email )`) issued
-- through the caller's own authenticated client - but user_profiles' only
-- SELECT policy is `user_profiles_select_self`
-- (auth_user_id = auth.uid()), which permits a user to read ONLY their own
-- profile row. Embedding a join still runs the joined table's own RLS, so
-- for every audit row whose actor wasn't literally the viewer themselves,
-- the embedded user_profiles lookup returned null - falling back to the
-- "System" label unconditionally. tenants/modules RLS are both broad
-- enough for this already (any active member / platform_super_admin; any
-- active catalog module) so this was actor-resolution-specific, not a
-- wider join problem.
--
-- Fix: move the entire filtered/paginated list query into one
-- security definer RPC, mirroring 000101's exact permission-check pattern
-- (has_tenant_permission/has_platform_role) - security definer runs with
-- the function owner's privileges, so it can resolve any actor's
-- display_name/email regardless of user_profiles' self-only RLS, while the
-- function body's own explicit audit.read/audit.platform_read check keeps
-- the same authorization boundary the app layer already enforced. All
-- filter parameters are genuine bind parameters (not string-built into a
-- PostgREST .or() filter DSL like the previous client-side search was),
-- so this also removes the need for any client-side search-string
-- sanitization for this query.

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
    left join public.user_profiles up on up.id = ae.actor_profile_id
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
is 'Audit log list query (s13-1 live fix): security definer so it can resolve actor display_name/email despite user_profiles'' self-only RLS. p_tenant_id null means platform scope (audit.platform_read), non-null means that tenant only (audit.read). total_count is the same on every returned row (count(*) over()), for pagination.';

grant execute on function public.list_audit_events(uuid, uuid, text, text, uuid, boolean, text, uuid, text, timestamptz, timestamptz, int, int) to authenticated;
