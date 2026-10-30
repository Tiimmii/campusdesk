import "server-only";

import type { ActorMembership } from "@/lib/auth/current-profile";

export type SwitchableTenant = {
  tenantId: string;
  slug: string;
  displayName: string;
  tenantType: "platform" | "school";
};

// User feedback: a person can hold active memberships at multiple tenants
// under one shared login (guardian-invitation-service.ts's
// reconcileExistingAuthUser already handles inviting an email that already
// has an auth user elsewhere). Building the switcher list here (not inline
// in each shell layout) so TenantShell's and PlatformShell's layouts compute
// it identically. Deliberately does NOT filter out suspended/archived
// tenants - the existing TenantSuspendedNotice/TenantArchivedNotice already
// handle landing on one gracefully, and hiding it from the switcher would
// just make it undiscoverable instead. Only a hard-deleted tenant (or a
// membership with no resolvable slug) is excluded.
export function getSwitchableTenants(
  memberships: ActorMembership[],
): SwitchableTenant[] {
  const seen = new Set<string>();
  const result: SwitchableTenant[] = [];

  for (const membership of memberships) {
    if (!membership.tenantSlug || membership.tenantDeletedAt) {
      continue;
    }
    if (seen.has(membership.tenantId)) {
      continue;
    }
    seen.add(membership.tenantId);

    result.push({
      tenantId: membership.tenantId,
      slug: membership.tenantSlug,
      displayName: membership.tenantDisplayName ?? membership.tenantSlug,
      tenantType: membership.tenantType === "platform" ? "platform" : "school",
    });
  }

  return result;
}
