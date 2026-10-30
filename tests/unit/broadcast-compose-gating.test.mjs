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

// Story 10.3 (Epic 10, Compose and send targeted broadcasts): the compose
// route and the "Compose broadcast" entry point on the existing /broadcasts
// page (s14-2) must both be gated on broadcast.send + the email_broadcasting
// module - no new nav entry was added (compose is reached via a button on
// the existing page, not a separate sidebar item), so this suite checks
// the gating that exists instead of a nav item that doesn't.

const composePage = read(
  "src/app/(tenant)/[tenantSlug]/broadcasts/compose/page.tsx",
);
const broadcastsPage = read(
  "src/app/(tenant)/[tenantSlug]/broadcasts/page.tsx",
);
const composeAction = read("src/features/broadcasts/actions.ts");

assert(
  composePage.includes(
    'context.data.membership.permissionCodes.includes("broadcast.send")',
  ) && composePage.includes("if (!canSend) {"),
  "The compose page should gate on the viewer holding broadcast.send",
);

assert(
  composePage.includes("function ModuleDisabledState") &&
    /activeModuleSlugs\.includes\(\s*"email_broadcasting",?\s*\)/.test(
      composePage,
    ) &&
    /if\s*\(!moduleActive\)\s*\{\s*return <ModuleDisabledState \/>;/.test(
      composePage,
    ),
  "The compose page should gate on the email_broadcasting module being active, rendering ModuleDisabledState otherwise",
);

assert(
  broadcastsPage.includes(
    'context.data.membership.permissionCodes.includes("broadcast.send")',
  ) && broadcastsPage.includes("canSend ? ("),
  "The main /broadcasts page should only show the Compose broadcast entry point to viewers holding broadcast.send",
);

// AC4-equivalent for this story's own compose action: the real security
// boundary is queue_broadcast's own has_tenant_permission check (matching
// s14-2's grant_broadcast_credits precedent) - this is the TS-layer UX
// mirror, not a substitute for it.
assert(
  composeAction.includes('permissionCode: "broadcast.send"') &&
    composeAction.includes('moduleSlug: "email_broadcasting"'),
  "composeBroadcast should gate on broadcast.send and the email_broadcasting module being active",
);

console.log("Broadcast compose module/permission gating verified.");
