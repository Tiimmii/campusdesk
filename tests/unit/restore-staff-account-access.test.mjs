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

// Live feedback: revoke_staff_account_access had no inverse - student and
// guardian both already got one (000126, then fixed for shared-login
// isolation in 000128). Staff was the one entity type still missing it.

const requiredPaths = [
  "supabase/migrations/000130_restore_staff_account_access.sql",
  "src/features/records/components/restore-staff-account-access-button.tsx",
];
for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const migration = read(
  "supabase/migrations/000130_restore_staff_account_access.sql",
);
const schemas = read("src/features/records/account-management-schemas.ts");
const actions = read("src/features/records/account-management-actions.ts");
const button = read(
  "src/features/records/components/restore-staff-account-access-button.tsx",
);
const table = read("src/features/records/components/staff-records-table.tsx");

// --- Migration: mirrors restore_student/guardian's CURRENT (000128) shape,
// --- not the pre-fix shape - must never touch the shared user_profiles.status

assert(
  migration.includes(
    "create or replace function public.restore_staff_account_access(",
  ),
  "must define restore_staff_account_access",
);
assert(
  (
    migration.match(
      /create or replace function public\.restore_staff_account_access\(/g,
    ) ?? []
  ).length === 1,
  "must be defined exactly once - a second definition with a different arg count would create a new overload, not a replacement",
);
assert(
  !migration.includes("update public.user_profiles"),
  "must not touch user_profiles.status - the same login can be active at another tenant (see 000128)",
);
assert(
  migration.includes("if v_target.status <> 'revoked' then") &&
    migration.includes("ACCOUNT_MANAGEMENT_NOT_REVOKED"),
  "must reject restoring a membership that isn't currently revoked",
);
assert(
  migration.includes("update public.memberships") &&
    migration.includes("set status = 'active'") &&
    migration.includes("where id = p_membership_id;"),
  "must flip memberships.status back to active, keyed by membership id (staff has no separate accounts table, unlike student/guardian)",
);
assert(
  !migration.includes("has_account_management_scope") &&
    !migration.includes("ACCOUNT_MANAGEMENT_SELF_FORBIDDEN"),
  "must match every other staff RPC's convention - no scope helper, no self-forbidden check (a revoked staff member's own has_tenant_permission check for this tenant already fails first)",
);

// --- TS layer -------------------------------------------------------------

assert(
  schemas.includes("export const restoreStaffAccountAccessSchema"),
  "must export restoreStaffAccountAccessSchema",
);
assert(
  actions.includes("export async function restoreStaffAccountAccess(") &&
    actions.includes('supabase.rpc("restore_staff_account_access"'),
  "must export restoreStaffAccountAccess calling the new RPC",
);

// --- UI: mirrors RestoreGuardianAccountAccessButton, not destructive ------

assert(
  button.includes("restoreStaffAccountAccess") &&
    !button.includes("confirmationPhrase=") &&
    !button.includes("destructive\n"),
  "RestoreStaffAccountAccessButton must not be styled as a destructive action, matching the student/guardian restore buttons",
);

assert(
  table.includes("RestoreStaffAccountAccessButton") &&
    table.includes('label: "Restore access"') &&
    table.includes('row.membershipStatus === "revoked"'),
  "staff-records-table.tsx must wire up a Restore access row action, gated on membershipStatus === revoked",
);

// --- Stale "no in-app way to restore" copy fixed everywhere it appeared --

for (const file of [
  "src/features/records/components/revoke-staff-account-access-button.tsx",
  "src/features/records/components/revoke-student-account-access-button.tsx",
  "src/features/records/components/revoke-guardian-account-access-button.tsx",
]) {
  const content = read(file);
  assert(
    !content.includes("no in-app way to restore access"),
    `${file} still claims there's no way to restore access, which is no longer true`,
  );
}

console.log("Restore staff account access verified.");
