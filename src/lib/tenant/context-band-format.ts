// Shared formatting for anything that renders a resolved TenantActorContext's
// role/scope in shell chrome (TenantContextBand, PlatformContextBand) or in a
// staff-facing table (StaffRecordsTable). Extracted from two previously
// separate private copies (staff-records-table.tsx's scopeSummary,
// tenant-context-band.tsx's formatRoleSlug) so a shell-chrome consumer
// doesn't reimplement logic a records table already had right.

export function summarizeMembershipScope(
  scope: Record<string, unknown> | null | undefined,
): string {
  const levelCount = Array.isArray(scope?.academicLevelIds)
    ? scope.academicLevelIds.length
    : 0;
  const departmentCount = Array.isArray(scope?.departmentIds)
    ? scope.departmentIds.length
    : 0;

  if (levelCount === 0 && departmentCount === 0) {
    return "Unrestricted";
  }

  const parts: string[] = [];
  if (levelCount > 0) {
    parts.push(`${levelCount} level${levelCount === 1 ? "" : "s"}`);
  }
  if (departmentCount > 0) {
    parts.push(
      `${departmentCount} department${departmentCount === 1 ? "" : "s"}`,
    );
  }
  return parts.join(", ");
}

export function formatRoleSlug(slug: string | null): string {
  if (!slug) return "";
  // Review fix: every role_template_slug value in this codebase today uses
  // underscores (confirmed via seeds/migrations), but there's no schema
  // constraint stopping a hyphenated slug - handling both is a zero-risk
  // defensive addition, not a reaction to an actual bug.
  return slug.replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
