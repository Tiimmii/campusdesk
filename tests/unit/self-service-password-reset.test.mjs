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

// Live feedback: setAccountPassword (auth.admin.updateUserById) sets a
// shared, global login's password directly - if that login is also used at
// another tenant, one admin's password choice silently changes access
// everywhere. User's call: guardian and staff password reset go
// self-service (a reset LINK, account owner sets their own password);
// student stays on the admin-sets-it-directly flow, since a student
// sharing a login across two schools is highly unlikely and self-service
// email recovery isn't reliable UX for younger students.

const actions = read("src/features/records/account-management-actions.ts");
const schemas = read("src/features/records/account-management-schemas.ts");
const sendDialog = read(
  "src/features/records/components/send-password-reset-link-dialog.tsx",
);
const resetDialog = read(
  "src/features/records/components/reset-account-password-dialog.tsx",
);
const guardianTable = read(
  "src/features/records/components/guardian-records-table.tsx",
);
const staffTable = read(
  "src/features/records/components/staff-records-table.tsx",
);
const studentTable = read(
  "src/features/records/components/student-records-table.tsx",
);

// --- Student stays admin-sets-it-directly, completely unchanged ----------

assert(
  schemas.includes("password: passwordField,") &&
    (schemas.match(/password: passwordField,/g) ?? []).length === 1,
  "resetStudentAccountPasswordSchema must be the ONLY reset schema still accepting an admin-chosen password",
);
assert(
  actions.includes(
    "const setResult = await setAccountPassword(\n    identity.auth_user_id,\n    parsed.data.password,\n  );",
  ),
  "resetStudentAccountPassword must still call setAccountPassword directly with an admin-chosen password",
);
assert(
  studentTable.includes("ResetAccountPasswordDialog") &&
    !studentTable.includes("SendPasswordResetLinkDialog"),
  "student-records-table.tsx must keep using the admin-sets-a-password dialog, not the self-service one",
);
assert(
  resetDialog.includes("generatePassword") &&
    resetDialog.includes("Shown once"),
  "reset-account-password-dialog.tsx (student-only now) must keep its password generation/reveal UI unchanged",
);

// --- Guardian and staff go self-service -----------------------------------

assert(
  !schemas.includes(
    'guardianId: z.uuid("Choose a valid guardian."),\n    password: passwordField,',
  ),
  "resetGuardianAccountPasswordSchema must no longer accept a password field",
);
assert(
  !schemas.includes(
    'membershipId: z.uuid("Choose a valid membership."),\n    password: passwordField,',
  ),
  "resetStaffAccountPasswordSchema must no longer accept a password field",
);
assert(
  actions.includes("async function sendAccountPasswordResetLink(") &&
    actions.includes("supabase.auth.resetPasswordForEmail(email"),
  "must add a shared self-service reset helper using the same public resetPasswordForEmail endpoint requestRecoveryAction already uses",
);
assert(
  (actions.match(/await sendAccountPasswordResetLink\(/g) ?? []).length === 2,
  "resetGuardianAccountPassword and resetStaffAccountPassword must both call the self-service helper",
);
assert(
  !actions.includes(
    "const setResult = await setAccountPassword(\n    identity.auth_user_id,\n    parsed.data.password,\n  );\n  if (!setResult.ok) return setResult;\n\n  await recordAuditEvent({\n    context: permission.data,\n    action: AUDIT_ACTIONS.ACCOUNT_PASSWORD_RESET,\n    entityType: AUDIT_ENTITY_TYPES.GUARDIAN,",
  ),
  "resetGuardianAccountPassword must no longer call setAccountPassword directly",
);

assert(
  sendDialog.includes("guardianId") && sendDialog.includes("membershipId"),
  "SendPasswordResetLinkDialog must stay shared between guardian and staff, mirroring the original dialog's design",
);
assert(
  guardianTable.includes("SendPasswordResetLinkDialog") &&
    !guardianTable.includes("ResetAccountPasswordDialog"),
  "guardian-records-table.tsx must use the self-service dialog only",
);
assert(
  staffTable.includes("SendPasswordResetLinkDialog") &&
    !staffTable.includes("ResetAccountPasswordDialog"),
  "staff-records-table.tsx must use the self-service dialog only",
);
assert(
  guardianTable.includes("Send reset link") &&
    !guardianTable.includes("Reset password"),
  "guardian-records-table.tsx's row-action label must reflect the new self-service behavior",
);
assert(
  staffTable.includes("Send reset link") &&
    !staffTable.includes("Reset password"),
  "staff-records-table.tsx's row-action label must reflect the new self-service behavior",
);

console.log("Self-service password reset (guardian/staff) verified.");
