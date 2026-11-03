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

// Live feedback: Platform had no in-app way to add a second platform user -
// the only path to an platform_super_admin account was
// scripts/bootstrap-platform-admin.mjs, a dev/staging-only CLI script. Adds a
// real invitation + membership lifecycle (invite/resend/revoke/restore/
// remove) for the singleton Platform platform tenant.

const requiredPaths = [
  "supabase/migrations/000127_platform_team_invitations.sql",
  "src/features/platform-team/platform-invitation-service.ts",
  "src/features/platform-team/platform-team-actions.ts",
  "src/features/platform-team/platform-team-queries.ts",
  "src/features/platform-team/platform-team-schemas.ts",
  "src/features/platform-team/components/platform-team-table.tsx",
  "src/features/platform-team/components/invite-platform-team-member-form.tsx",
  "src/features/platform-team/components/resend-platform-invitation-button.tsx",
  "src/features/platform-team/components/revoke-platform-membership-access-button.tsx",
  "src/features/platform-team/components/restore-platform-membership-access-button.tsx",
  "src/features/platform-team/components/remove-platform-membership-button.tsx",
  "src/app/(platform)/platform/team/page.tsx",
];
for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const migration = read(
  "supabase/migrations/000127_platform_team_invitations.sql",
);
const service = read(
  "src/features/platform-team/platform-invitation-service.ts",
);
const actions = read("src/features/platform-team/platform-team-actions.ts");
const queries = read("src/features/platform-team/platform-team-queries.ts");
const table = read(
  "src/features/platform-team/components/platform-team-table.tsx",
);
const sidebar = read("src/components/app-shell/platform-sidebar-nav.tsx");

// --- Migration: singleton platform tenant, no p_tenant_id param ----------

assert(
  migration.includes(
    "create or replace function public.claim_platform_invitation_attempt(",
  ) &&
    migration.includes(
      "create or replace function public.finalize_platform_invitation_attempt(",
    ),
  "Migration must define claim/finalize_platform_invitation_attempt",
);
assert(
  !migration.includes("p_tenant_id uuid,\n  p_actor_profile_id"),
  "claim_platform_invitation_attempt must not take a caller-supplied tenant id - the platform tenant is a singleton resolved internally",
);
assert(
  (migration.match(/tenant_type = 'platform'/g) ?? []).length >= 4,
  "Every claim/revoke/restore/remove function must resolve the platform tenant internally via tenant_type = 'platform'",
);
assert(
  migration.includes("slug = 'platform_super_admin'") &&
    migration.includes("template_scope = 'platform'"),
  "claim_platform_invitation_attempt must resolve the platform_super_admin role internally, not accept a p_role_template_id param (only one platform role exists today)",
);
assert(
  migration.includes("'membership.manage'"),
  "Platform team management must be gated on membership.manage, not identity.account.manage (which is hardcoded to tenant_type = 'school' in every one of its RPCs)",
);
assert(
  !migration.includes(
    "has_tenant_permission(v_tenant.id, 'identity.account.manage')",
  ),
  "Platform team RPCs must not gate on identity.account.manage - that permission's RPCs are hardcoded to school tenants",
);

// --- Self-protection guards on revoke/remove ------------------------------

assert(
  (migration.match(/PLATFORM_MEMBERSHIP_SELF_FORBIDDEN/g) ?? []).length >= 2,
  "revoke_platform_membership_access and remove_platform_membership must both reject the actor targeting their own membership",
);
assert(
  migration.includes("PLATFORM_MEMBERSHIP_NOT_REVOKED"),
  "restore_platform_membership_access must reject restoring a membership that is not currently revoked",
);

// --- No new overload created for an existing function name ---------------

for (const fn of [
  "claim_platform_invitation_attempt",
  "finalize_platform_invitation_attempt",
  "revoke_platform_membership_access",
  "restore_platform_membership_access",
  "remove_platform_membership",
]) {
  assert(
    (
      migration.match(
        new RegExp(`create or replace function public\\.${fn}\\(`, "g"),
      ) ?? []
    ).length === 1,
    `${fn} must be defined exactly once in this migration (a second definition with a different arg count creates a new overload, not a replacement)`,
  );
}

// --- Service layer mirrors guardian/staff invitation-service exactly -----

assert(
  service.includes('import "server-only";'),
  "platform-invitation-service.ts must be server-only",
);
assert(
  service.includes("createServiceRoleSupabaseClient") &&
    service.includes("claim_platform_invitation_attempt") &&
    service.includes("finalize_platform_invitation_attempt"),
  "platform-invitation-service.ts must call the claim/finalize RPCs via the service-role client",
);
assert(
  service.includes("inviteUserByEmail") &&
    service.includes("resetPasswordForEmail") &&
    service.includes("shouldAttemptExistingUserReconciliation"),
  "platform-invitation-service.ts must reuse the existing-auth-user reconciliation path, not just inviteUserByEmail",
);

// --- Actions: gated on membership.manage against the platform tenant slug ---

assert(
  actions.includes("tenantSlug: PLATFORM_TENANT_SLUG") &&
    actions.includes("permissionCode: MEMBERSHIP_PERMISSION_CODE") &&
    actions.includes('const PLATFORM_TENANT_SLUG = "platform"') &&
    actions.includes('const MEMBERSHIP_PERMISSION_CODE = "membership.manage"'),
  "authorizePlatformTeamManagement must resolve permission against the platform admin tenant slug with membership.manage",
);
assert(
  actions.includes("export async function invitePlatformTeamMember(") &&
    actions.includes("export async function resendPlatformTeamInvitation(") &&
    actions.includes("export async function revokePlatformMembershipAccess(") &&
    actions.includes(
      "export async function restorePlatformMembershipAccess(",
    ) &&
    actions.includes("export async function removePlatformMembership("),
  "platform-team-actions.ts must export the full invite/resend/revoke/restore/remove lifecycle",
);
assert(
  actions.includes("revalidatePath(TEAM_PATH)") &&
    actions.includes('const TEAM_PATH = "/platform/team"'),
  "Every mutation must revalidate the Platform team page",
);

// --- Queries: resolves the platform tenant, no client-supplied tenant id -

assert(
  queries.includes('.eq("tenant_type", "platform")'),
  "listPlatformTeamMembers must resolve the singleton platform tenant itself, not take a tenantId param",
);
assert(
  queries.includes("user_profiles!memberships_user_profile_id_fkey"),
  "the user_profiles embed must disambiguate via the user_profile_id FK - memberships also has invited_by_profile_id referencing user_profiles, which makes an unqualified embed ambiguous to PostgREST and fails the whole query at runtime",
);

// --- Table wires the full lifecycle - resend/revoke/restore/remove all as
// --- controlled confirm dialogs, none as a raw form embedded in the
// --- dropdown content -------------------------------------------------

assert(
  table.includes("RevokePlatformMembershipAccessButton") &&
    table.includes("RestorePlatformMembershipAccessButton") &&
    table.includes("RemovePlatformMembershipButton") &&
    table.includes("ResendPlatformInvitationButton"),
  "PlatformTeamTable must wire up resend/revoke/restore/remove",
);
assert(
  !table.includes("ResendPlatformInvitationForm"),
  "the old inline-form resend component must be fully replaced, not left as dead code",
);

// Live feedback: resend invitation didn't work for Platform team - the old
// component rendered a submit button directly inside the dropdown's own
// content instead of the hideTrigger/open/onOpenChange controlled-dialog
// pattern every other row action here (and every resend button elsewhere in
// the app) uses. Confirms resend now follows that same pattern, not just
// that the component got renamed.
assert(
  table.includes("setResendTarget(row)") &&
    table.includes("resendTarget ? (") &&
    table.includes("<ResendPlatformInvitationButton"),
  "Resend invitation must set a target-row state from the dropdown item and render ResendPlatformInvitationButton as a controlled dialog outside the dropdown, matching Revoke/Restore/Remove's existing pattern in this same file",
);
const resendDialogBlock = table.slice(
  table.indexOf("{resendTarget ? ("),
  table.indexOf("{resendTarget ? (") + 400,
);
assert(
  resendDialogBlock.includes("hideTrigger") &&
    resendDialogBlock.includes("open") &&
    resendDialogBlock.includes("onOpenChange"),
  "the resend dialog instance must be hideTrigger + controlled (open/onOpenChange), not an uncontrolled trigger button rendered inline",
);

// --- Sidebar nav entry -----------------------------------------------------

assert(
  sidebar.includes('{ label: "Team", href: "/platform/team", icon: Users }'),
  "Platform sidebar nav must link to the new Team page",
);

console.log("Platform team invitations verified.");
