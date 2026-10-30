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

// Live feedback: add a bulk "Create accounts" action for guardians,
// mirroring the existing bulkArchiveGuardians pattern (same selection set,
// same BulkActionConfirmDialog shape). No new migration - reuses
// deliverAndAuditGuardianAccount (the exact same delivery path create/
// update/resend already use) and readGuardianAccountRequirement.

const requiredPaths = ["src/features/records/guardian-queries.ts"];
for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const schemas = read("src/features/records/guardian-schemas.ts");
const actions = read("src/features/records/guardian-actions.ts");
const queries = read("src/features/records/guardian-queries.ts");
const table = read(
  "src/features/records/components/guardian-records-table.tsx",
);

// --- Schema ------------------------------------------------------------

assert(
  schemas.includes("export const bulkCreateGuardianAccountsSchema"),
  "Missing bulkCreateGuardianAccountsSchema",
);

// --- Action: reuses the RPC-only architecture, never a direct table write/
// --- read on guardian-actions.ts's own guardrail ------------------------

assert(
  actions.includes("export async function bulkCreateGuardianAccounts("),
  "Missing bulkCreateGuardianAccounts Server Action",
);
assert(
  actions.includes("listGuardiansByIds(") &&
    actions.includes('from "@/features/records/guardian-queries"'),
  'Must read guardian rows via a query function, not a direct .from("guardians") call inside guardian-actions.ts (that file\'s own guardrail forbids it)',
);
assert(
  !actions.includes('.from("guardians")'),
  "guardian-actions.ts must never touch the guardians table directly, reads included - this is the exact guardrail the first draft of this feature violated",
);
assert(
  (actions.match(/deliverAndAuditGuardianAccount\(\{/g) ?? []).length === 3,
  "bulkCreateGuardianAccounts must reuse deliverAndAuditGuardianAccount, the same delivery+audit path createGuardian/updateGuardian already use (3 call sites in this file: create, update, bulk-create)",
);
assert(
  actions.includes('requirement === "disabled"') &&
    actions.includes("This tenant does not allow guardian login accounts."),
  "Must reject the whole bulk action up front when the tenant's account policy is disabled",
);
assert(
  actions.includes(
    'guardian.status === "archived" || !validEmail(guardian.email)',
  ),
  "Must skip archived guardians and those with no valid email, not attempt delivery for them",
);
assert(
  actions.includes("hasAccount !== false") &&
    actions.toLowerCase().includes("safer to skip"),
  "Must skip guardians who already have an account (or whose account state couldn't be confirmed) rather than risk a duplicate invitation",
);

// --- Query function lives in guardian-queries.ts, not guardian-actions.ts -

assert(
  queries.includes("export async function listGuardiansByIds(") &&
    queries.includes('.from("guardians")'),
  "listGuardiansByIds must live in guardian-queries.ts (reads are fine there), not guardian-actions.ts",
);

// --- UI: reuses the existing bulk-selection set, gated on account policy --

assert(
  table.includes("bulkCreateGuardianAccounts") &&
    table.includes("Create accounts"),
  "guardian-records-table.tsx must wire up the new bulk action",
);
assert(
  table.includes("{canManageAccounts &&") &&
    table.includes('guardianAccountRequirement !== "disabled" ? ('),
  "The Create accounts button must be gated on both canManageAccounts and the tenant's account policy",
);
assert(
  table.includes("BulkActionConfirmDialog") &&
    (table.match(/<BulkActionConfirmDialog/g) ?? []).length === 2,
  "Must add a second BulkActionConfirmDialog instance (archive + create accounts), not repurpose the archive one",
);

console.log("Bulk create guardian accounts verified.");
