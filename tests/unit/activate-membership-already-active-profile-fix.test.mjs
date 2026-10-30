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

// Live feedback: "well are you sure. I dont think that's the case." - an
// existing Platform Super Admin (admin-one@example.test) was invited as school staff
// at a second tenant. Accepting the invite correctly sent a password reset
// (reconcileExistingAuthUser already handles "this email already has an
// auth account"), but after setting the new password they just landed
// back on their existing Platform dashboard - the new school membership never
// activated, permanently stuck at status='invited' and completely
// invisible to both the sign-in landing picker and the "Switch workspace"
// menu (both only ever query memberships where status='active').
//
// Two-part root cause:
// 1. /update-password decided which form to render by checking
//    user_profiles.status = 'invited' - a GLOBAL flag, already false for
//    anyone active anywhere else.
// 2. Even if routed correctly, activate_initial_admin_membership() itself
//    bailed out to a not_invited no-op whenever the profile's own status
//    wasn't 'invited', without ever checking for a pending invited
//    MEMBERSHIP.

const migration = read(
  "supabase/migrations/000133_activate_membership_for_already_active_profile.sql",
);
const sqlTest = read("supabase/tests/activate_initial_admin_membership.sql");
const updatePasswordPage = read("src/app/(auth)/update-password/page.tsx");

// --- RPC: decision now keyed on membership existence, not profile status --

assert(
  (
    migration.match(
      /create or replace function public\.activate_initial_admin_membership\(\)/g,
    ) ?? []
  ).length === 1,
  "must define activate_initial_admin_membership() exactly once with the same zero-arg signature - a changed arg count would create a new overload instead of replacing it",
);
assert(
  !migration.includes("if not found or v_profile.status <> 'invited' then"),
  "the RPC's code must no longer bail out to not_invited just because the profile's own status isn't 'invited' - that's the actual bug (the migration's own explanatory comment mentions this old pattern in prose, so this checks the exact code statement, not just any substring)",
);
assert(
  migration.includes("if v_matching_count = 0 then") &&
    migration.includes("v_matching_count <> 1 then"),
  "the RPC must decide not_invited vs. ambiguous vs. proceed based on the count of pending invited memberships, not profile status",
);
assert(
  migration.includes("v_profile_previous_status"),
  "the audit event's previous_values must record the profile's ACTUAL prior status, not hardcode 'invited' - that assumption is exactly what this bug disproved",
);

// Every other guard must survive this fix unchanged.
for (const guard of [
  "ACTIVATION_UNAUTHENTICATED",
  "ACTIVATION_TARGET_AMBIGUOUS",
  "ACTIVATION_INVITATION_NOT_PENDING",
  "ACTIVATION_TENANT_SUSPENDED",
  "ACTIVATION_TENANT_NOT_ACTIVE",
  "ACTIVATION_AUDIT_MODULE_NOT_FOUND",
]) {
  assert(
    migration.includes(guard),
    `activation RPC must keep its existing guard: ${guard}`,
  );
}
assert(
  migration.includes("insert into public.audit_events") &&
    migration.includes("'membership.invitation.accepted'"),
  "activation must still record its audit event atomically inside the same transaction",
);

// --- pgTAP coverage: already-active profile + pending membership ----------

assert(
  sqlTest.includes("activation-already-active-with-pending@example.test") &&
    /live bug fix \(000133\)/i.test(sqlTest),
  "the pgTAP suite must cover an already-active profile with a pending invited membership at a second tenant, and document it as this live bug fix",
);
assert(
  sqlTest.includes("profileStatus') from public.audit_events") ||
    sqlTest.includes("-> 'previous_values' ->> 'profileStatus'"),
  "the pgTAP suite must assert the audit event's recorded previous profileStatus is the real prior value (active), not the old hardcoded 'invited'",
);

// --- Page-level fix: membership existence, not profile.status -------------

assert(
  updatePasswordPage.includes("hasPendingInvitedMembership") &&
    !updatePasswordPage.includes("isInvitedActor"),
  "update-password page must check for a pending invited membership directly, not the old profile-status-only isInvitedActor",
);
// Superseded by 000134 (see activate-membership-first-time-invitee-rls-fix
// test): querying `memberships` directly through the RLS-bound client here
// is exactly the bug 000134 fixed - current_user_profile_id() requires
// user_profiles.status = 'active', so a still-invited profile could never
// see its own pending membership this way. The page must call the
// security-definer RPC instead.
assert(
  updatePasswordPage.includes(
    'supabase.rpc(\n    "has_pending_invited_membership",\n  )',
  ) ||
    updatePasswordPage.includes(
      'supabase.rpc("has_pending_invited_membership")',
    ),
  "the page-level check must call the has_pending_invited_membership() RPC, not query memberships directly through the RLS-bound client (000134)",
);
assert(
  !updatePasswordPage.includes('.select("status")\n    .eq("auth_user_id"'),
  "the page must no longer decide invited-vs-not from user_profiles.status alone",
);

console.log(
  "Already-active-profile invited-membership activation fix verified.",
);
