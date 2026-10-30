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

// Live feedback: revoke_student_account_access/revoke_guardian_account_access
// had no inverse - the only documented way back was "Remove account" (full
// delete, optional-policy tenants only) followed by creating a brand new
// account, which also sends a fresh invitation rather than re-enabling the
// existing login. This covers the new restore RPCs (000126), Server
// Actions, audit action, and the row actions/dialogs wiring for both
// entity types.

const requiredPaths = [
  "supabase/migrations/000126_restore_account_access.sql",
  "src/features/records/components/restore-student-account-access-button.tsx",
  "src/features/records/components/restore-guardian-account-access-button.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const migration = read("supabase/migrations/000126_restore_account_access.sql");
const auditEvents = read("src/lib/audit/events.ts");
const schemas = read("src/features/records/account-management-schemas.ts");
const actions = read("src/features/records/account-management-actions.ts");
const studentTable = read(
  "src/features/records/components/student-records-table.tsx",
);
const guardianTable = read(
  "src/features/records/components/guardian-records-table.tsx",
);

// --- Migration: both RPCs, correctly inverted, with a not-revoked guard ---

for (const fnName of [
  "restore_student_account_access",
  "restore_guardian_account_access",
]) {
  assert(
    migration.includes(`create or replace function public.${fnName}(`),
    `Missing ${fnName}`,
  );
}
assert(
  (migration.match(/if v_profile\.status <> 'disabled' then/g) ?? []).length ===
    2,
  "Both restore RPCs must reject restoring an account that isn't currently revoked",
);
assert(
  (
    migration.match(
      /set status = 'active'\n  where id = v_account\.user_profile_id;/g,
    ) ?? []
  ).length === 2 ||
    (migration.match(/set status = 'active'/g) ?? []).length >= 4,
  "Both restore RPCs must flip user_profiles.status and memberships.status back to active",
);

// --- Audit action -----------------------------------------------------------

assert(
  auditEvents.includes(
    'ACCOUNT_ACCESS_RESTORED: "identity.account.access_restored"',
  ),
  "Must add a distinct ACCOUNT_ACCESS_RESTORED audit action, not reuse ACCOUNT_ACCESS_REVOKED",
);

// --- TypeScript: schemas + Server Actions -----------------------------------

assert(
  schemas.includes("export const restoreStudentAccountAccessSchema") &&
    schemas.includes("export const restoreGuardianAccountAccessSchema"),
  "Missing restore schemas for both entity types",
);
assert(
  actions.includes("export async function restoreStudentAccountAccess(") &&
    actions.includes("export async function restoreGuardianAccountAccess("),
  "Missing restore Server Actions for both entity types",
);
assert(
  actions.includes('"restore_student_account_access"') &&
    actions.includes('"restore_guardian_account_access"'),
  "Restore actions must call the new RPCs",
);
assert(
  actions.includes('message.includes("ACCOUNT_MANAGEMENT_NOT_REVOKED")'),
  "The shared error mapper must handle the not-revoked rejection with a clear message",
);

// --- UI: reachable from both records tables, gated to disabled accounts ---

for (const table of [studentTable, guardianTable]) {
  assert(
    table.includes('label: "Restore access"') &&
      table.includes('row.accountStatus === "disabled"'),
    "Restore access must be offered exactly when the account is currently disabled",
  );
}
assert(
  studentTable.includes("RestoreStudentAccountAccessButton") &&
    guardianTable.includes("RestoreGuardianAccountAccessButton"),
  "Both tables must render their own restore-access button component",
);

console.log("Restore account access (students and guardians) verified.");
