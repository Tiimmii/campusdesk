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

// Story 10.2 (Epic 10, Email Broadcasting): a new module distinct from the
// pre-existing "Announcements" nav stub (Epic 15, not yet built) - this
// suite guards against the two ever being merged/confused, and against the
// module-gating regression tenant-nav-permission-scoping.test.mjs already
// covers for other modules (a viewer with zero broadcast_credits.view
// permission must not see the nav item even if the module is active).

const navGroups = read("src/components/app-shell/tenant-nav-groups.ts");
const pageSource = read("src/app/(tenant)/[tenantSlug]/broadcasts/page.tsx");
const platformTenantDetail = read("src/features/tenants/platform-tenant-detail.tsx");
const grantAction = read("src/features/tenants/broadcast-credits-actions.ts");

assert(
  navGroups.includes('moduleSlug: "email_broadcasting"') &&
    navGroups.includes("href: `/${tenantSlug}/broadcasts`,"),
  "tenant-nav-groups.ts should have a distinct Broadcast Credits nav item pointing at /broadcasts",
);

assert(
  navGroups.includes('email_broadcasting: ["broadcast_credits.view"]'),
  "MODULE_ENTRY_PERMISSIONS should gate the email_broadcasting nav item on broadcast_credits.view, mirroring the page's own permission check",
);

assert(
  navGroups.includes('moduleSlug: "announcements"') &&
    navGroups.indexOf('moduleSlug: "announcements"') !==
      navGroups.indexOf('moduleSlug: "email_broadcasting"'),
  "The pre-existing Announcements stub must remain a separate, unmerged nav entry",
);

// AC3: a school without the module active sees a hidden/blocked state, not
// a broken or empty page - mirrors every other module page's own
// ModuleDisabledState pattern (see finance/balances/page.tsx). Uses
// whitespace-tolerant regexes rather than exact-string matches, so a
// prettier reformat doesn't spuriously break this guardrail.
assert(
  pageSource.includes("function ModuleDisabledState") &&
    /activeModuleSlugs\.includes\(\s*"email_broadcasting",?\s*\)/.test(
      pageSource,
    ) &&
    /if\s*\(!moduleActive\)\s*\{\s*return <ModuleDisabledState \/>;/.test(
      pageSource,
    ),
  "/broadcasts page should gate on the email_broadcasting module being active, rendering ModuleDisabledState otherwise",
);

assert(
  /membership\.permissionCodes\.includes\(\s*"broadcast_credits\.view",?\s*\)/.test(
    pageSource,
  ) &&
    /if\s*\(!canView\)\s*\{\s*return <TenantAccessUnavailable \/>;/.test(
      pageSource,
    ),
  "/broadcasts page should also gate on the viewer holding broadcast_credits.view, independent of module activation",
);

// AC1/AC4/AC5: the RPC's own has_platform_role check is the real boundary
// (matching update_tenant_module_activation's posture) - this is the
// TS-layer UX gate, and it must pass moduleSlug so AC1's "module must be
// active" precondition is enforced without a second, separate check.
assert(
  grantAction.includes('permissionCode: "broadcast_credits.grant"') &&
    grantAction.includes('moduleSlug: "email_broadcasting"') &&
    grantAction.includes("allowPlatformAuthority: true"),
  "grantBroadcastCredits should gate on broadcast_credits.grant, the email_broadcasting module being active, and platform authority",
);

assert(
  grantAction.includes("isPlatformActor") &&
    grantAction.includes('"FORBIDDEN"'),
  "grantBroadcastCredits should reject non-Platform actors at the TS layer too, not rely on the RPC alone for UX",
);

// The Platform-side grant control must itself respect module activation - it
// can technically call the RPC either way (the RPC has no module check by
// design, see 000137's header comment), but the UI should not invite
// granting credits to a school that can't yet use them.
assert(
  platformTenantDetail.includes(
    'tenant.activeModules.includes("email_broadcasting")',
  ) && platformTenantDetail.includes("disabled={!moduleActive}"),
  "GrantBroadcastCreditsControl should disable the grant form until the email_broadcasting module is active for the target school",
);

// Live feedback (2026-08-24): setBroadcastCreditBalance ("Adjust balance
// directly") must be gated exactly like grantBroadcastCredits - same
// permission code (there is deliberately no separate permission for this;
// both are "Platform manages this school's credits," see 000140's own header
// comment), same module, same platform-authority requirement.
assert(
  grantAction.includes('permissionCode: "broadcast_credits.grant"') &&
    grantAction.includes('moduleSlug: "email_broadcasting"') &&
    grantAction.includes("allowPlatformAuthority: true") &&
    grantAction.includes("export async function setBroadcastCreditBalance"),
  "setBroadcastCreditBalance should gate on the same broadcast_credits.grant permission, module, and platform authority as grantBroadcastCredits",
);

assert(
  (grantAction.match(/isPlatformActor/g) ?? []).length >= 2 &&
    (grantAction.match(/"FORBIDDEN"/g) ?? []).length >= 2,
  "setBroadcastCreditBalance should also reject non-Platform actors at the TS layer, not rely on the RPC alone for UX",
);

assert(
  platformTenantDetail.includes("AdjustBroadcastCreditBalanceControl") &&
    platformTenantDetail.includes(
      "<GrantBroadcastCreditsControl tenant={tenant} />",
    ) &&
    platformTenantDetail.includes(
      "<AdjustBroadcastCreditBalanceControl tenant={tenant} />",
    ),
  "the Platform tenant detail page should render both the Grant and Adjust-balance controls",
);

assert(
  platformTenantDetail.includes('name="newBalance"') &&
    !platformTenantDetail.includes('min="-'),
  "the Adjust-balance form should ask for a target balance, never a negative-number field - the whole point is the operator never types a negative number",
);

// Story 10.5 AC2: "the school receives a visible alert that Prospect
// emails are not going out due to insufficient credits" - a manually-
// blocked broadcast and an automatically-blocked prospect confirmation
// are the same underlying problem, so one shared query/banner covers
// both rather than a prospect-specific alert.
assert(
  pageSource.includes('"blocked_attempt"') &&
    pageSource.includes("hasRecentBlockedAttempt"),
  "the broadcasts page checks for a recent blocked_attempt ledger entry and threads it into a visible alert",
);
assert(
  pageSource.includes('<FeedbackMessage tone="error">') &&
    pageSource.includes("hasRecentBlockedAttempt ? ("),
  "a visible FeedbackMessage banner renders when a recent blocked_attempt exists",
);

console.log("Broadcast credits nav entry and module-gating verified.");
