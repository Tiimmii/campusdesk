-- User-requested follow-on to 000107's self-visibility fix: "admin should
-- see login history for tenant" - a School Administrator (or ICT
-- Administrator) needs to see sign-in/out activity for their OWN staff,
-- not just their own account.
--
-- Auth events are recorded with tenant_id null (platform-scoped - a
-- sign-in isn't tied to any one school) and actor_profile_id null (only
-- actor_auth_user_id is set, see auth-events.ts), so neither the existing
-- tenant-scoped audit_events RLS policy nor list_audit_events' own
-- actor_profile_id join would ever surface them for a tenant admin. This
-- is a dedicated security definer RPC (not a widened RLS policy, since
-- "see every member's login history" is a real elevated capability, unlike
-- 000107's narrow "see your own rows" grant) that joins through
-- memberships to find the calling tenant's own active members, gated on
-- audit.read - the same permission that already gates this tenant's
-- general Audit log page (000102).
create or replace function public.list_tenant_login_history(
  p_tenant_id uuid,
  p_limit int default 50
)
returns table (
  id uuid,
  action text,
  outcome text,
  occurred_at timestamptz,
  actor_display_name text,
  actor_email text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit int := greatest(1, least(p_limit, 200));
begin
  if not public.has_tenant_permission(p_tenant_id, 'audit.read') then
    raise exception 'AUDIT_FORBIDDEN' using errcode = '42501';
  end if;

  return query
    select
      ae.id,
      ae.action,
      ae.outcome,
      ae.occurred_at,
      up.display_name as actor_display_name,
      up.email as actor_email
    from public.audit_events ae
    join public.user_profiles up on up.auth_user_id = ae.actor_auth_user_id
    join public.memberships m
      on m.user_profile_id = up.id
      and m.tenant_id = p_tenant_id
      and m.status = 'active'
      and m.deleted_at is null
    where ae.entity_type = 'auth'
    order by ae.occurred_at desc
    limit v_limit;
end;
$$;

comment on function public.list_tenant_login_history(uuid, int)
is 'Admin-only (audit.read) tenant-wide sign-in/out history: joins auth_events (tenant_id/actor_profile_id both null on those rows) through user_profiles/memberships to find the calling tenant''s own active members. Not exposed via list_audit_events - that RPC''s p_tenant_id filter and actor_profile_id join both structurally exclude these rows.';

revoke all on function public.list_tenant_login_history(uuid, int) from public, anon, authenticated;
grant execute on function public.list_tenant_login_history(uuid, int) to authenticated;
