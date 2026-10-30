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

// User-reported gap: students with an account had no "Resend invitation"
// option the way staff already do (ResendStaffInvitationButton /
// inviteStaffMember). Guardians/parents were checked too - confirmed they
// have no account concept in the UI at all (no hasAccount/accountStatus
// fields, no account-management buttons in guardian-records-table.tsx),
// so there is genuinely nothing to resend there; not a second bug.

const requiredPaths = [
  "src/features/records/components/resend-student-invitation-button.tsx",
  "src/features/records/account-management-actions.ts",
  "src/features/records/account-management-schemas.ts",
  "src/features/records/actions.ts",
  "src/features/records/components/student-records-table.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const button = read(
  "src/features/records/components/resend-student-invitation-button.tsx",
);
const actions = read("src/features/records/account-management-actions.ts");
const schemas = read("src/features/records/account-management-schemas.ts");
const recordsActions = read("src/features/records/actions.ts");
const table = read("src/features/records/components/student-records-table.tsx");
const guardianTable = read(
  "src/features/records/components/guardian-records-table.tsx",
);

// --- Button component --------------------------------------------------

assert(
  button.includes("export function ResendStudentInvitationButton") &&
    button.includes("CriticalActionDialog") &&
    button.includes("resendStudentAccountInvitation"),
  "ResendStudentInvitationButton should use the shared CriticalActionDialog and the new action, mirroring ResendStaffInvitationButton",
);

// --- Action (identity.account.manage, same tier as reset/change/revoke) --

assert(
  actions.includes("export async function resendStudentAccountInvitation") &&
    actions.includes("resendStudentAccountInvitationSchema") &&
    actions.includes("authorizeAccountManagement(parsed.data.tenantId)") &&
    actions.includes("deliverAndAuditStudentAccount"),
  "resendStudentAccountInvitation should be gated by authorizeAccountManagement (identity.account.manage) and reuse deliverAndAuditStudentAccount",
);
assert(
  actions.includes("revalidatePath(studentsPath(parsed.data.tenantSlug))") &&
    (
      actions.match(
        /revalidatePath\(studentsPath\(parsed\.data\.tenantSlug\)\)/g,
      ) ?? []
    ).length >= 2,
  "resendStudentAccountInvitation should revalidate the students list, alongside the other account-management actions",
);

// --- deliverAndAuditStudentAccount must be exported for reuse -----------

assert(
  recordsActions.includes(
    "export async function deliverAndAuditStudentAccount",
  ),
  "deliverAndAuditStudentAccount must be exported so account-management-actions.ts can reuse the exact same idempotent delivery path createStudent/updateStudent already use",
);

// --- Schema ---------------------------------------------------------------

assert(
  schemas.includes("export const resendStudentAccountInvitationSchema") &&
    schemas.includes("studentId: z.uuid"),
  "resendStudentAccountInvitationSchema should validate studentId/email/displayName",
);

// --- Wired into the student table, gated on the 'invited' state only -----

assert(
  table.includes("ResendStudentInvitationButton") &&
    (table.match(/label: "Resend invitation"/g) ?? []).length === 2,
  "Resend invitation should appear in both row-action branches (archive and delete) of the student table",
);
assert(
  (table.match(/row\.hasAccount &&\s*row\.accountStatus === "invited"/g) ?? [])
    .length === 2,
  "Resend invitation should only be available while the account is in the 'invited' state, not active/disabled/archived",
);

// --- Guardians (s13-5b): mirror the same resend pattern with their own
// button, not a reuse of ResendStudentInvitationButton - see
// guardian-accounts-and-dashboard.test.mjs for the full account-system
// coverage. This file only confirms the two account systems stayed
// separate (guardians never reuse the student-specific button/action).

assert(
  guardianTable.includes("hasAccount") &&
    guardianTable.includes("accountStatus") &&
    guardianTable.includes("ResendGuardianInvitationButton") &&
    !guardianTable.includes("ResendStudentInvitationButton"),
  "Guardians (s13-5b) now have their own mirrored account concept, using ResendGuardianInvitationButton - never reusing the student-specific button",
);

console.log("Student resend-invitation (account management) verified.");
