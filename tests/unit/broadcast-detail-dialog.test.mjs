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

// Live feedback (2026-08-25): "I should be able to view details of
// broadcasts like in a dialogue" - clicking a row in the broadcast history
// table now opens a detail dialog. It reuses the existing
// broadcasts/broadcast_recipients/broadcast_attachments RLS (gated on
// broadcast_credits.view) rather than a new permission - this suite guards
// that no new permission code was introduced for what is purely a "view
// more of the same data you can already see" surface.

const detailQuery = read("src/features/broadcasts/broadcast-detail-query.ts");
const detailDialog = read(
  "src/features/broadcasts/components/broadcast-detail-dialog.tsx",
);
const historyView = read(
  "src/features/broadcasts/components/broadcast-history-view.tsx",
);

assert(
  detailQuery.includes('.from("broadcasts")') &&
    detailQuery.includes('.from("broadcast_attachments")') &&
    detailQuery.includes('.from("broadcast_recipients")'),
  "fetchBroadcastDetail reads the broadcast row, its attachments, and its recipient delivery counts",
);

assert(
  !detailQuery.includes("permissionCode") && !detailQuery.includes(".rpc("),
  "the detail fetch is a plain client-side read (relying on existing table RLS), not a new RPC or permission check",
);

assert(
  detailDialog.includes("fetchBroadcastDetail") &&
    detailDialog.includes("Dialog") &&
    detailDialog.includes("open={broadcastId !== null}"),
  "BroadcastDetailDialog loads and renders one broadcast's full detail, keyed on the selected broadcast id",
);

assert(
  historyView.includes("BroadcastDetailDialog") &&
    historyView.includes("setSelectedBroadcastId(row.id)") &&
    historyView.includes("export const STATUS_LABELS") &&
    historyView.includes("export function formatDateTime"),
  "clicking a row in the history table opens the detail dialog, and the shared status/date formatting is reused rather than duplicated",
);

console.log("Broadcast detail dialog verified.");
