import { existsSync, readFileSync } from "node:fs";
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

// Live feedback: "sure you can create a UI for the selecting after login."
// resolveDefaultLandingPath now routes anyone with 2+ active tenant
// memberships to this page instead of guessing one. Only ever reached that
// way - not linked to directly anywhere.

const pagePath = "src/app/(auth)/choose-workspace/page.tsx";
assert(existsSync(path.join(root, pagePath)), `Missing ${pagePath}`);

const page = read(pagePath);

assert(
  page.includes('requireResolvedProfile("/choose-workspace")'),
  "must require an authenticated, resolved profile - this page assumes the person already signed in",
);
assert(
  page.includes("getSwitchableTenants(actor.memberships)"),
  "must reuse the same getSwitchableTenants helper the account-menu switcher uses, not a separate computation",
);
assert(
  page.includes("if (tenants.length === 0) {") &&
    page.includes('redirect("/platform");'),
  "zero destinations must redirect straight through, not render an empty picker",
);
assert(
  page.includes("if (tenants.length === 1) {") &&
    page.includes("redirect(workspaceHref(tenants[0]));"),
  "exactly one destination must redirect straight through with no picker interruption - matches the 'if it's only 1 the UI can remain as is' ask",
);
assert(
  page.includes(
    'tenant.tenantType === "platform" ? "/platform" : `/${tenant.slug}`',
  ),
  "platform-tenant entries must link to /platform, school-tenant entries to /{slug} - same mapping as ShellTopBar's switcher",
);

// --- resolveDefaultLandingPath routes multi-destination actors here ------

const authActions = read("src/features/auth/actions.ts");

assert(
  authActions.includes("const destinationCount =") &&
    authActions.includes(
      "(isPlatformMember ? 1 : 0) + schoolMemberships.length;",
    ),
  "resolveDefaultLandingPath must count BOTH platform and school destinations together, not just school ones",
);
assert(
  authActions.includes("if (destinationCount > 1) {") &&
    authActions.includes('return "/choose-workspace";'),
  "resolveDefaultLandingPath must route to the picker only when there's more than one real destination",
);

console.log("Choose-workspace picker verified.");
