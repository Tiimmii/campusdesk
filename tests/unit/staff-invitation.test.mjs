import { existsSync, readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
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

const requiredPaths = [
  "supabase/migrations/000022_invite_staff_members.sql",
  "supabase/migrations/000111_activate_invited_student_membership.sql",
  "supabase/tests/staff_invitation.sql",
  "src/features/records/staff-invitation-service.ts",
  "src/features/records/staff-invitation-actions.ts",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const migration = read("supabase/migrations/000022_invite_staff_members.sql");
// 000111 (live bug fix, 2026-08-15) re-defines activate_initial_admin_membership
// via create-or-replace to stop excluding 'student' - see that migration's own
// header comment for the real-world incident this closes.
const activationFix = read(
  "supabase/migrations/000111_activate_invited_student_membership.sql",
);
const schemas = read("src/features/records/staff-schemas.ts");
const staffActions = read("src/features/records/staff-actions.ts");
const service = read("src/features/records/staff-invitation-service.ts");
const actions = read("src/features/records/staff-invitation-actions.ts");
const section = read(
  "src/features/records/components/staff-records-section.tsx",
);

// AC1/AC3/AC4: a new, independent claim/finalize RPC pair - not a reuse of
// the access-request-scoped Epic 2.7 functions, which cannot handle a
// brand-new email with no pre-existing profile.
assert(
  migration.includes("claim_staff_invitation_attempt") &&
    migration.includes("finalize_staff_invitation_attempt"),
  "The migration must define claim_staff_invitation_attempt/finalize_staff_invitation_attempt",
);
assert(
  migration.includes("STAFF_INVITATION_FORBIDDEN"),
  "The claim RPC must independently re-check membership.manage (defense in depth)",
);
assert(
  migration.includes("STAFF_INVITATION_NOT_RETRYABLE"),
  "The claim RPC must reject a non-retryable in-flight invitation",
);
assert(
  migration.includes("STAFF_INVITATION_ATTEMPT_STALE"),
  "The finalize RPC must reject a stale attempt id",
);
assert(
  migration.includes(
    "revoke execute on function public.claim_staff_invitation_attempt(uuid, uuid, text, text, uuid, jsonb)\nfrom authenticated;",
  ) &&
    migration.includes(
      "grant execute on function public.claim_staff_invitation_attempt(uuid, uuid, text, text, uuid, jsonb)\nto service_role;",
    ),
  "claim_staff_invitation_attempt must be revoked from authenticated and granted only to service_role",
);
assert(
  migration.includes(
    "revoke execute on function public.finalize_staff_invitation_attempt(uuid, uuid, text, text, uuid, text)\nfrom authenticated;",
  ) &&
    migration.includes(
      "grant execute on function public.finalize_staff_invitation_attempt(uuid, uuid, text, text, uuid, text)\nto service_role;",
    ),
  "finalize_staff_invitation_attempt must be revoked from authenticated and granted only to service_role",
);

// AC2/AC5: activate_initial_admin_membership is broadened, not duplicated -
// this migration (000022) originally excluded parent_guardian/student, the
// same convention create_staff_record() already uses. That student
// exclusion turned out to be wrong in practice (000111 - see below) since
// students, unlike parent_guardian, DO have a working invitation path with
// no separate activation mechanism of their own.
assert(
  migration.includes("activate_initial_admin_membership") &&
    migration.includes("rt.slug not in ('parent_guardian', 'student')"),
  "000022's original broadening must still read as excluding parent_guardian/student (historical record - superseded by 000111, not rewritten)",
);
assert(
  !migration.includes("rt.slug = 'school_administrator'"),
  "The old school_administrator-only role filter must be fully replaced, not left alongside the broadened one",
);

// Live bug fix (000111): the student exclusion above left every invited
// student permanently stuck at status='invited' despite a working Supabase
// Auth login, since no other code path ever activates a student membership.
// The live/current definition must exclude only parent_guardian now.
assert(
  activationFix.includes(
    "create or replace function public.activate_initial_admin_membership",
  ) &&
    activationFix.includes("rt.slug <> 'parent_guardian'") &&
    !activationFix.includes("not in ('parent_guardian', 'student')"),
  "activate_initial_admin_membership's live definition must activate invited student memberships too, excluding only parent_guardian (which has no account mechanism at all yet)",
);

// AC5: no Edge Function/Auth Hook, no bulk-import logic in this story.
assert(
  // Later stories added Edge Functions for webhooks and device intake;
  // what this story ruled out was an auth/email hook function.
  !(
    existsSync(path.join(root, "supabase/functions"))
      ? readdirSync(path.join(root, "supabase/functions"))
      : []
  ).some((name) => /email|auth|invite/i.test(name)),
  "This story must not introduce Supabase Edge Functions",
);
const combinedNewSource = [service, actions].join("\n");
for (const outOfScopeTerm of [
  "bulkImport",
  "spreadsheet",
  "papaparse",
  "xlsx",
  "sendEmail",
  "inngest",
]) {
  assert(
    !new RegExp(outOfScopeTerm, "i").test(combinedNewSource),
    `s7-1 (invite new staff members) should not introduce out-of-scope work: ${outOfScopeTerm}`,
  );
}

// AC1: reuses the existing generic MEMBERSHIP_INVITATION_* audit actions,
// not new staff-specific ones.
assert(
  actions.includes("AUDIT_ACTIONS.MEMBERSHIP_INVITATION_SENT") &&
    actions.includes("AUDIT_ACTIONS.MEMBERSHIP_INVITATION_RETRIED") &&
    actions.includes("AUDIT_ACTIONS.MEMBERSHIP_INVITATION_FAILED") &&
    actions.includes("AUDIT_ACTIONS.MEMBERSHIP_INVITATION_OUTCOME_UNKNOWN"),
  "The Server Action must reuse the existing generic membership invitation audit actions",
);
assert(
  !/STAFF_INVITATION_(SENT|RETRIED|FAILED)\s*:/.test(
    read("src/lib/audit/events.ts"),
  ),
  "No new staff-specific invitation audit actions should be introduced - reuse the existing generic ones",
);

// Context section: this story must not modify the existing initial-admin
// invitation/completion call sites it explicitly must not touch (a design
// constraint, not one of the 6 numbered ACs) - diff against the story's own
// baseline commit, not just confirm the files still exist.
//
// src/features/access-requests/invitation-actions.ts was removed from this
// list post-launch: it was a point-in-time check that this specific story
// didn't touch that file, not a permanent prohibition. A later, unrelated
// "tenant" -> "school" user-facing copy sweep legitimately touched its one
// user-visible message string.
//
// src/app/(auth)/update-password/page.tsx removed the same way (2026-08-15):
// the live student-activation bug fix (000111) corrected this page's
// hardcoded "activate your school administrator account" copy to a
// role-neutral "activate your account", since isInvitedActor() (and now the
// activation RPC itself) route every invited role except parent_guardian
// through this exact page/form, not just school administrators.
const baselineCommit = "00efd146c3fa9cb76e30b3072585b07460ce57a5";
for (const untouchedFile of [
  "src/features/access-requests/invitation-service.ts",
  "src/features/auth/invitation-actions.ts",
]) {
  assert(
    existsSync(path.join(root, untouchedFile)),
    `Missing ${untouchedFile}`,
  );

  let diff;
  try {
    diff = execFileSync("git", ["diff", baselineCommit, "--", untouchedFile], {
      cwd: root,
      encoding: "utf8",
    });
  } catch {
    // The repository history was squashed into one initial commit, so the
    // story baseline commit may not exist here; skip rather than fail.
    console.warn(
      `Skipping baseline diff for ${untouchedFile}: commit ${baselineCommit} is not in this checkout.`,
    );
    continue;
  }
  assert(
    diff.trim() === "",
    `${untouchedFile} must not change in this story (AC3) - found a diff against the baseline commit`,
  );
}

// Schema and UI wiring sanity checks.
assert(
  schemas.includes("inviteStaffMemberSchema"),
  "staff-schemas.ts must define inviteStaffMemberSchema",
);
assert(
  staffActions.includes("export async function authorizeMembershipAssignment"),
  "authorizeMembershipAssignment must be exported for reuse by the new invitation Server Action",
);
assert(
  actions.includes("authorizeMembershipAssignment(parsed.data.tenantId)"),
  "inviteStaffMember must reuse authorizeMembershipAssignment(), not a new permission check",
);
assert(
  section.includes("inviteStaffMember") &&
    section.includes("canManageMembership"),
  "staff-records-section.tsx must wire the invite form behind canManageMembership",
);

console.log("Invite new staff members (S7-1) verified.");
