import { readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// Live feedback: a person can have active memberships at multiple tenants
// under one shared login, with no way to reach the others without knowing
// their URL (see [[project_multi_tenant_membership_routing_gap]]). Adds a
// "Switch workspace" section to the account menu, shown only when there's
// actually somewhere else to switch to - a single-tenant actor's menu stays
// exactly as it was before this.

const currentProfile = read("src/lib/auth/current-profile.ts");
const switchable = read("src/lib/auth/switchable-tenants.ts");
const shellTopBar = read("src/components/app-shell/shell-top-bar.tsx");
const tenantShell = read("src/components/app-shell/tenant-shell.tsx");
const platformShell = read("src/components/app-shell/platform-shell.tsx");
const tenantLayout = read("src/app/(tenant)/[tenantSlug]/layout.tsx");
const platformLayout = read("src/app/(platform)/platform/layout.tsx");

// --- getCurrentProfile resolves what the switcher needs -------------------

assert(
  currentProfile.includes("tenantSlug: string | null;") &&
    currentProfile.includes("tenantDisplayName: string | null;"),
  "ActorMembership must carry tenantSlug/tenantDisplayName for the switcher to build labels/links",
);
assert(
  currentProfile.includes(
    "slug,\n          display_name,\n          tenant_type,",
  ),
  "getCurrentProfile's memberships query must select tenants.slug/display_name alongside the existing tenant_type/status/deleted_at",
);

// --- getSwitchableTenants: dedupes, excludes hard-deleted, keeps suspended/archived (existing notices handle those) ---

assert(
  switchable.includes('import "server-only";'),
  "switchable-tenants.ts must be server-only",
);
assert(
  switchable.includes("export function getSwitchableTenants("),
  "must export getSwitchableTenants",
);
assert(
  switchable.includes(
    "if (!membership.tenantSlug || membership.tenantDeletedAt)",
  ) && switchable.includes("continue;"),
  "must skip memberships with no resolvable slug or a hard-deleted tenant",
);
assert(
  switchable.includes("seen.has(membership.tenantId)"),
  "must dedupe by tenantId (a person could theoretically have more than one membership row at the same tenant)",
);
assert(
  !switchable.includes("tenantStatus") ||
    !switchable.includes('!== "suspended"'),
  "must NOT filter out suspended/archived tenants - the existing TenantSuspendedNotice/TenantArchivedNotice already handle landing on one gracefully, filtering here would just make it undiscoverable",
);

// --- ShellTopBar: switcher only renders when there's another tenant ------

assert(
  shellTopBar.includes("switchableTenants?: SwitchableTenant[];") &&
    shellTopBar.includes("currentTenantSlug?: string | null;"),
  "ShellTopBarProps must accept switchableTenants/currentTenantSlug, both optional so existing callers keep compiling",
);
assert(
  shellTopBar.includes(
    "switchableTenants.filter(\n    (tenant) => tenant.slug !== currentTenantSlug,\n  );",
  ) || shellTopBar.includes("tenant.slug !== currentTenantSlug"),
  "must filter out the current tenant from the switcher list",
);
assert(
  shellTopBar.includes("otherTenants.length > 0 ?") &&
    shellTopBar.includes("Switch workspace"),
  "the Switch workspace section must only render when there is at least one OTHER tenant to switch to - a single-tenant actor sees no change",
);
assert(
  shellTopBar.includes(
    'tenant.tenantType === "platform" ? "/platform" : `/${tenant.slug}`',
  ),
  "platform-tenant entries must link to /platform, school-tenant entries to /{slug}",
);

// --- Both shells thread switchableTenants through with the right current-tenant identity ---

assert(
  tenantShell.includes("switchableTenants?: SwitchableTenant[];") &&
    tenantShell.includes("currentTenantSlug={tenantSlug}"),
  "TenantShell must accept switchableTenants and pass its OWN tenantSlug as currentTenantSlug",
);
assert(
  platformShell.includes("switchableTenants?: SwitchableTenant[];") &&
    platformShell.includes('currentTenantSlug="platform"'),
  "PlatformShell must accept switchableTenants and pass the literal 'platform' slug as currentTenantSlug",
);

// --- Both layouts compute the list and pass it into every render branch --

assert(
  (tenantLayout.match(/switchableTenants=\{switchableTenants\}/g) ?? [])
    .length === 4,
  "the tenant layout must pass switchableTenants into all 4 TenantShell render branches (not-ok, suspended, archived, success) - it's computed once before branching so the switcher works even when this specific tenant is unavailable",
);
assert(
  tenantLayout.includes("getSwitchableTenants(profile.memberships)"),
  "the tenant layout must compute the list from getCurrentProfile(), not resolveTenantContextBySlug's single-tenant context",
);

assert(
  (platformLayout.match(/switchableTenants=\{switchableTenants\}/g) ?? [])
    .length === 2,
  "the Platform layout must pass switchableTenants into both PlatformShell render branches that have a resolved actor (not-platform and success)",
);

console.log("Tenant membership switcher verified.");
