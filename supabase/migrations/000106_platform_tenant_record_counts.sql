-- User-reported gap: the Platform tenant detail page's Student/Staff cards
-- always showed "count unavailable" - getPlatformTenantDetailBySlug hardcoded
-- both to null, never queried at all. A direct client-side query from an
-- Platform actor can't fix this: students/staff/prospects/guardians' own SELECT
-- RLS policies all require has_tenant_permission(tenant_id, 'records.*.read')
-- against a real membership in the TARGET tenant - an Platform platform actor
-- (who by definition has no membership there) is correctly denied by that
-- policy, unlike memberships (loadUserCount's table), which already has an
-- explicit Platform-unrestricted branch (memberships_select_self_or_platform,
-- 000001). This RPC is that same "Platform platform actor, no target-tenant
-- membership needed" carve-out, mirroring update_tenant_status's own
-- has_platform_role('platform_super_admin') gate - not a new authorization
-- mechanism.
create or replace function public.get_platform_tenant_record_counts(
  p_tenant_id uuid
)
returns table (
  student_count integer,
  staff_count integer,
  prospect_count integer,
  guardian_count integer
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_platform_role('platform_super_admin') then
    raise exception 'PLATFORM_TENANT_RECORD_COUNTS_FORBIDDEN';
  end if;

  return query
  select
    (select count(*) from public.students s where s.tenant_id = p_tenant_id and s.deleted_at is null)::integer,
    (select count(*) from public.staff st where st.tenant_id = p_tenant_id and st.deleted_at is null)::integer,
    (select count(*) from public.prospects p where p.tenant_id = p_tenant_id and p.deleted_at is null)::integer,
    (select count(*) from public.guardians g where g.tenant_id = p_tenant_id and g.deleted_at is null)::integer;
end;
$$;

revoke all on function public.get_platform_tenant_record_counts(uuid) from public, anon, authenticated;
grant execute on function public.get_platform_tenant_record_counts(uuid) to authenticated;

comment on function public.get_platform_tenant_record_counts(uuid)
is 'Platform-only cross-tenant record counts (students/staff/prospects/guardians) for the tenant detail page - security definer so it can bypass each table''s own tenant-membership-scoped RLS, gated on has_platform_role(''platform_super_admin'') instead.';
