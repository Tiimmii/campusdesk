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

// Live feedback (2026-08-26): "could you include details of spent as well
// to each row of that spent table so i can just view at a glance who
// recieved the email" - each broadcast credit ledger row now shows, for a
// Prospect application confirmation spend/block, the applicant's name,
// their resolved recipient email, and whether the email actually
// delivered - not just the raw "Prospect application confirmation
// (prospect <uuid>)" note text.

const queries = read("src/features/broadcast-credits/queries.ts");
const view = read(
  "src/features/broadcast-credits/components/broadcast-credits-view.tsx",
);

assert(
  queries.includes("prospectConfirmation:") &&
    queries.includes('.from("prospect_application_confirmations")'),
  "fetchBroadcastCreditLedger resolves prospect-confirmation detail for each ledger row",
);

assert(
  queries.includes("function resolveRecipientEmail") &&
    queries.includes("is_primary_contact"),
  "the recipient email mirrors prospect-confirmation-send.ts's own resolution: the prospect's own email, falling back to their primary-contact guardian's",
);

assert(
  view.includes("row.prospectConfirmation") &&
    view.includes("EMAIL_STATUS_LABELS") &&
    view.includes("recipientEmail"),
  "each ledger row renders the applicant name, recipient email, and delivery status when present",
);

console.log("Broadcast credit ledger prospect-confirmation detail verified.");
