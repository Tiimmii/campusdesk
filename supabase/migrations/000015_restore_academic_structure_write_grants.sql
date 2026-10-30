-- Restore direct INSERT/UPDATE grants on academic structure tables.
--
-- 000012 revoked INSERT/UPDATE/DELETE on these tables assuming their audited
-- mutations flow through a security definer RPC. They do not: the
-- academic-structure Server Actions (src/features/academic-structure/actions.ts)
-- write these tables directly as the authenticated role, relying on the 000008
-- RLS policies (has_tenant_permission(tenant_id, 'academic_structure.manage'))
-- for authorization and a separate audit event call. The revoke therefore broke
-- academic session/term/level/department/subject create, update, and archive at
-- runtime: the table-privilege check fails with permission denied before RLS is
-- ever evaluated.
--
-- DELETE stays revoked: no Server Action deletes these rows (archive is an
-- UPDATE) and no RLS delete policy exists.
--
-- Follow-up (tracked in _bmad-output/implementation-artifacts/deferred-work.md):
-- moving these audited writes to a security definer RPC per the Write-Pattern
-- Policy in docs/rendering-and-interaction-patterns.md would allow restoring
-- the stricter grant posture without breaking the app write path.

grant insert, update on
  public.academic_sessions,
  public.academic_terms,
  public.academic_levels,
  public.departments,
  public.subjects
to authenticated;
