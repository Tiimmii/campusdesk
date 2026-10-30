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

const requiredPaths = [
  "supabase/migrations/000017_activate_initial_admin_membership.sql",
  "supabase/tests/activate_initial_admin_membership.sql",
  "src/features/auth/invitation-actions.ts",
  "src/features/auth/invitation-completion-policy.mjs",
  "src/app/(auth)/update-password/page.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const migration = read(
  "supabase/migrations/000017_activate_initial_admin_membership.sql",
);
const invitationActions = read("src/features/auth/invitation-actions.ts");
const authActions = read("src/features/auth/actions.ts");
const updatePasswordPage = read("src/app/(auth)/update-password/page.tsx");
const signInPage = read("src/app/(auth)/sign-in/page.tsx");
const tenantPage = read("src/app/(tenant)/[tenantSlug]/page.tsx");
const auditEvents = read("src/lib/audit/events.ts");
const sqlTest = read("supabase/tests/activate_initial_admin_membership.sql");
const activationPolicy =
  await import("../../src/features/auth/invitation-completion-policy.mjs");

// The RPC must run as the invited user's own session, not service_role -
// the opposite grant shape from the S2.4 delivery RPCs.
assert(
  migration.includes("security definer") &&
    migration.includes("set search_path = public"),
  "Activation RPC must be a security definer function with a pinned search_path",
);
assert(
  migration.includes(
    "grant execute on function public.activate_initial_admin_membership() to authenticated",
  ) && !migration.includes("to service_role"),
  "Activation RPC must be granted to authenticated, not service_role",
);

// No parameters - resolves everything from auth.uid(), per the investigation's
// "authenticated session alone is sufficient" simplification.
assert(
  migration.includes(
    "create or replace function public.activate_initial_admin_membership()",
  ),
  "Activation RPC must take no parameters",
);
assert(
  migration.includes("auth.uid()"),
  "Activation RPC must resolve the actor from auth.uid()",
);

// The not_invited no-op branch is what makes ordinary password recovery
// provably unaffected - it must exist and must not raise.
assert(
  migration.includes("'not_invited'"),
  "Activation RPC must return a not_invited no-op outcome for non-invited callers",
);

for (const code of [
  "ACTIVATION_UNAUTHENTICATED",
  "ACTIVATION_TARGET_AMBIGUOUS",
  "ACTIVATION_INVITATION_NOT_PENDING",
  "ACTIVATION_TENANT_SUSPENDED",
  "ACTIVATION_TENANT_NOT_ACTIVE",
]) {
  assert(migration.includes(code), `Activation RPC missing guard: ${code}`);
}

// Write-Pattern Policy: activation and its audit event must be atomic in one
// transaction, not a separate post-hoc TypeScript call.
assert(
  migration.includes("insert into public.audit_events") &&
    migration.includes("'membership.invitation.accepted'"),
  "Activation RPC must record its audit event atomically inside the same transaction",
);
assert(
  migration.includes("status = 'active'") &&
    migration.includes("invitation_status = 'accepted'") &&
    migration.includes("activated_at ="),
  "Activation RPC must set profile/membership status, invitation_status, and activated_at",
);

// Anti-patterns from the S2.4 complexity investigation must not reappear.
for (const forbidden of [
  "audit_pending",
  "audit-untracked",
  "link_proof",
  "session_proof",
  "p_invitation_token",
]) {
  assert(
    !migration.toLowerCase().includes(forbidden.toLowerCase()),
    `Activation RPC must not reintroduce removed S2.4 complexity: ${forbidden}`,
  );
}

// Server Action layer - a new, separate file so ordinary password recovery
// in actions.ts is never touched by invitation-completion code.
assert(
  invitationActions.startsWith('"use server";'),
  "invitation-actions.ts must be a Server Actions module",
);
assert(
  invitationActions.includes(
    "export async function completeInitialAdminInvitationAction",
  ),
  "invitation-actions.ts should export completeInitialAdminInvitationAction",
);
assert(
  invitationActions.includes("activate_initial_admin_membership"),
  "completeInitialAdminInvitationAction should call the activation RPC",
);
assert(
  invitationActions.includes("passwordUpdateSchema"),
  "completeInitialAdminInvitationAction should reuse the existing password schema",
);
assert(
  invitationActions.includes("decideActivationOutcome") &&
    invitationActions.includes("decision.auditData"),
  "completeInitialAdminInvitationAction should delegate RPC-outcome branching to the pure policy function and forward its audit data",
);
assert(
  !invitationActions.includes('from "@/features/auth/actions"'),
  "invitation-actions.ts must not import from actions.ts",
);
assert(
  !authActions.includes("completeInitialAdminInvitationAction") &&
    !authActions.includes("activate_initial_admin_membership"),
  "actions.ts (ordinary password recovery) must remain untouched by invitation-completion code",
);

// Page branching - same route for both flows, differentiated server-side.
assert(
  updatePasswordPage.includes("updatePasswordAction") &&
    updatePasswordPage.includes("completeInitialAdminInvitationAction"),
  "update-password page should route between ordinary recovery and invitation completion",
);
// Superseded by 000134/000135 (see activate-membership-already-active-
// profile-fix.test.mjs and has_pending_invited_membership.sql): the page
// no longer branches on the literal string "invited" - it calls the
// has_pending_invited_membership() RPC, which resolves purely from
// auth.uid() instead of the RLS-bound memberships query that broke every
// first-time invitee.
assert(
  updatePasswordPage.includes("has_pending_invited_membership"),
  "update-password page should branch via the has_pending_invited_membership() RPC (000134)",
);
assert(
  updatePasswordPage.includes('name="password"') &&
    updatePasswordPage.includes('name="confirmPassword"') &&
    updatePasswordPage.includes("minLength={8}"),
  "update-password page must keep identical password fields in both branches",
);

// Audit constant.
assert(
  auditEvents.includes(
    'MEMBERSHIP_INVITATION_ACCEPTED: "membership.invitation.accepted"',
  ),
  "events.ts should define MEMBERSHIP_INVITATION_ACCEPTED",
);

// Safe redirect targets wired on the receiving pages.
assert(
  signInPage.includes("activation-incomplete"),
  "sign-in page should render the activation-incomplete status banner",
);
assert(
  tenantPage.includes("account-activated"),
  "tenant landing page should render the account-activated status banner",
);

// The sign-in banner copy must not accidentally trip the out-of-scope
// third-party-provider guardrail (case-insensitive "Resend").
assert(
  !/resend/i.test(signInPage),
  "sign-in page copy must not reference the Resend email provider",
);

// Behavioral coverage of the RPC-outcome branching (AC5: "activation failure
// after a successful password mutation" and the not_invited pass-through),
// exercised directly against the pure decision function - no Supabase or
// next/navigation mocking needed, matching this codebase's established
// pattern of testing extracted .mjs policy logic in isolation.
assert(
  activationPolicy.decideActivationOutcome({
    rpcError: null,
    row: {
      outcome: "activated",
      tenant_id: "t1",
      tenant_slug: "acme",
      membership_id: "m1",
      profile_id: "p1",
    },
  }).redirectTo === "/acme?status=account-activated",
  "A successful activation redirects to the tenant with the success status",
);

assert(
  activationPolicy.decideActivationOutcome({
    rpcError: null,
    row: {
      outcome: "not_invited",
      tenant_id: null,
      tenant_slug: null,
      membership_id: null,
      profile_id: "p1",
    },
  }).redirectTo === "/sign-in?status=password-updated",
  "The not_invited pass-through (e.g. a double-submit race) reuses the ordinary password-updated redirect, not the failure one",
);

const ambiguousDecision = activationPolicy.decideActivationOutcome({
  rpcError: { message: "ACTIVATION_TARGET_AMBIGUOUS" },
  row: null,
});
assert(
  ambiguousDecision.kind === "failed" &&
    ambiguousDecision.redirectTo === "/sign-in?status=activation-incomplete" &&
    ambiguousDecision.auditData.rpcErrorMessage ===
      "ACTIVATION_TARGET_AMBIGUOUS",
  "Activation failure after a successful password mutation redirects safely and preserves the specific RPC error for the audit trail",
);

const missingSlugDecision = activationPolicy.decideActivationOutcome({
  rpcError: null,
  row: {
    outcome: "activated",
    tenant_id: "t1",
    tenant_slug: null,
    membership_id: "m1",
    profile_id: "p1",
  },
});
assert(
  missingSlugDecision.kind === "failed",
  "An activated outcome with no tenant_slug is treated defensively as a failure, not a crash",
);

// SQL test coverage.
assert(
  sqlTest.includes("select plan(") &&
    sqlTest.includes("select * from finish()"),
  "SQL test should use pgTAP plan/finish",
);
for (const token of [
  "not_invited",
  "ACTIVATION_TARGET_AMBIGUOUS",
  "ACTIVATION_INVITATION_NOT_PENDING",
  "ACTIVATION_TENANT_SUSPENDED",
  "ACTIVATION_TENANT_NOT_ACTIVE",
]) {
  assert(
    sqlTest.includes(token),
    `SQL test should cover activation outcome: ${token}`,
  );
}

console.log("Invitation activation (S6.1) verified.");
