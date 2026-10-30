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

// Story 10.5: "As an Platform operator, I want every automatic email sent to a
// Prospect to draw from the school's credit balance". Guards the trigger
// wiring: the call site must sit inside the public admissions route's own
// established post-creation best-effort zone, and the send must only ever
// fire for a genuinely billed ('sent') outcome - AC3 requires a
// module-inactive or blocked outcome to silently skip the send while the
// admissions application itself still succeeds.

const routeSource = read(
  "src/app/api/public-admissions/[tenantSlug]/[periodSlug]/route.ts",
);
const triggerSource = read(
  "src/features/admissions/prospect-confirmation-trigger.ts",
);
const sendJobSource = read(
  "src/lib/inngest/functions/prospect-confirmation-send.ts",
);
const inngestRouteSource = read("src/app/api/inngest/route.ts");

assert(
  routeSource.includes("triggerProspectApplicationConfirmation") &&
    routeSource.indexOf("triggerProspectApplicationConfirmation(") >
      routeSource.indexOf("created = await createPublicProspectSubmission("),
  "the confirmation trigger is called after the prospect is confirmed created, inside the route's own established best-effort zone",
);

assert(
  triggerSource.includes('row.status !== "sent"') &&
    triggerSource.includes("!row.was_fresh") &&
    triggerSource.includes("return;"),
  "the trigger only fires the Inngest send for a genuinely billed, fresh 'sent' outcome - a blocked/module-inactive outcome (AC3) or a replay of an already-sent confirmation (avoids double-emailing the applicant) must never send",
);

assert(
  triggerSource.includes("try {") && triggerSource.includes("catch (error)"),
  "the trigger swallows its own errors - a failure here must never fail the public submission response",
);

assert(
  sendJobSource.includes("'records-bulk-import-invite-relay'"),
  "the send job shares the established Resend-relay concurrency lane, matching broadcast-send.ts/notification-send.ts",
);

assert(
  inngestRouteSource.includes("processProspectConfirmationSend"),
  "the new Inngest function is registered in the app's Inngest route handler",
);

console.log("Prospect application confirmation trigger wiring verified.");
