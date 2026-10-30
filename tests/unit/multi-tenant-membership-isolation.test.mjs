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

// Live feedback: a person can legitimately share one login across multiple
// tenants (guardian-invitation-service.ts's reconcileExistingAuthUser
// already handles inviting an email that already has an auth user
// elsewhere). Every admin-mutation RPC built before this fix assumed one
// person = one tenant and leaked across tenant boundaries: revoke set
// user_profiles.status globally (getCurrentProfile() treats that as an
// all-tenants lockout), and "Remove account" deleted user_profiles
// outright, cascading through every membership that profile held anywhere.

const migration128 = read(
  "supabase/migrations/000128_multi_tenant_membership_isolation_fix.sql",
);
const migration129 = read(
  "supabase/migrations/000129_variable_conflict_pragma_fix.sql",
);
const actions = read("src/features/records/account-management-actions.ts");
const studentQuery = read("src/features/records/student-list-query.ts");
const guardianQuery = read("src/features/records/guardian-list-query.ts");
const staffTable = read(
  "src/features/records/components/staff-records-table.tsx",
);
const platformTable = read(
  "src/features/platform-team/components/platform-team-table.tsx",
);

// --- Remove-account no longer cascades through the shared profile --------

assert(
  migration128.includes(
    "returns table (auth_user_id uuid, has_other_memberships boolean)",
  ),
  "resolve_student_account_for_removal/resolve_guardian_account_for_removal must report has_other_memberships",
);
assert(
  (migration128.match(/has_other_memberships/g) ?? []).length >= 8,
  "has_other_memberships must be computed and used in both resolve and finalize, for both student and guardian",
);
assert(
  migration128.includes("if v_has_other_memberships then") &&
    (
      migration128.match(
        /set status = 'archived', deleted_at = now\(\)\s*\n\s*where id = v_account\.membership_id;/g,
      ) ?? []
    ).length === 2,
  "finalize_student_account_removal/finalize_guardian_account_removal must branch: archive just the local membership (not the shared profile) when other memberships exist",
);
assert(
  (migration128.match(/delete from public\.user_profiles/g) ?? []).length === 2,
  "user_profiles must only be deleted in the else branch (no-other-memberships case), once each for student and guardian",
);

// --- Revoke/restore no longer touch the shared profile globally ----------

for (const fn of [
  "revoke_student_account_access",
  "restore_student_account_access",
  "revoke_guardian_account_access",
  "restore_guardian_account_access",
  "revoke_staff_account_access",
  "revoke_platform_membership_access",
  "restore_platform_membership_access",
]) {
  const start = migration128.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must be redefined in 000128`);
  const end = migration128.indexOf("\n$$;", start);
  const body = migration128.slice(start, end);
  assert(
    !body.includes("update public.user_profiles"),
    `${fn} must not update user_profiles - only memberships.status, so other tenants sharing this login are unaffected`,
  );
}

assert(
  migration128.includes("if v_membership.status <> 'revoked' then") &&
    migration128.includes("if v_target.status <> 'revoked' then"),
  "restore functions must check membership status (not profile status) to decide whether the account is currently revoked",
);

// --- 000129 restores the #variable_conflict pragma 000128 dropped --------

assert(
  migration129.includes(
    "create or replace function public.revoke_student_account_access(",
  ) &&
    migration129.includes(
      "create or replace function public.revoke_staff_account_access(",
    ),
  "000129 must redefine both functions the ambiguous-column-sweep systemic guard requires the pragma on",
);
assert(
  (migration129.match(/#variable_conflict use_column/g) ?? []).length >= 2,
  "000129 must add the pragma back to both functions",
);

// --- TS layer: conditional auth-user deletion -----------------------------

assert(
  (
    actions.match(
      /if \(identity\.auth_user_id && !identity\.has_other_memberships\) \{/g,
    ) ?? []
  ).length === 2,
  "removeStudentAccount and removeGuardianAccount must both skip deleting the global auth user when the shared login has other memberships",
);

// --- List queries derive the revoked badge from membership status --------

for (const query of [studentQuery, guardianQuery]) {
  assert(
    query.includes("memberships ( status )"),
    "student/guardian list queries must embed memberships(status) alongside user_profiles(status)",
  );
  assert(
    query.includes('row.memberships?.status === "revoked"') &&
      query.includes('? "disabled"'),
    "accountStatus must read 'disabled' from the membership's revoked status, not the shared profile status",
  );
}

// --- Staff/Platform tables read membershipStatus, not profileStatus ---------

assert(
  !staffTable.includes('row.profileStatus === "disabled"') &&
    !staffTable.includes('row.profileStatus !== "disabled"'),
  "staff-records-table.tsx must no longer gate on the now-unreliable profileStatus for revoked state",
);
assert(
  (staffTable.match(/row\.membershipStatus === "revoked"/g) ?? []).length >=
    1 &&
    (staffTable.match(/row\.membershipStatus !== "revoked"/g) ?? []).length >=
      3,
  "staff-records-table.tsx must gate the revoked badge and row actions on membershipStatus",
);

assert(
  !platformTable.includes('row.profileStatus === "disabled"'),
  "platform-team-table.tsx must no longer fall back to the now-unreliable profileStatus",
);
assert(
  platformTable.includes("row.membershipStatus === 'revoked'") ||
    platformTable.includes('row.membershipStatus === "revoked"'),
  "platform-team-table.tsx must gate revoked state on membershipStatus alone",
);

console.log("Multi-tenant membership isolation fix verified.");
