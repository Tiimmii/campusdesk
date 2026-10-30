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

// User-reported gap: sign-in/out events were already recorded to
// audit_events, but no user (not even a School Administrator) could see
// their own history - the table's only RLS policy granted access via
// tenant membership or the platform_super_admin platform role, and auth
// events are tenant_id null (platform-scoped), matching neither branch.
// User follow-up: move it out of Account Settings into its own
// sidebar-linked page, and let a tenant admin (audit.read) see login
// history for their whole team, not just themselves.

const requiredPaths = [
  "supabase/migrations/000107_audit_events_self_visibility.sql",
  "supabase/migrations/000108_tenant_login_history_rpc.sql",
  "src/features/audit/components/login-history-list.tsx",
  "src/features/audit/login-history-query.ts",
  "src/features/account/queries.ts",
  "src/app/(tenant)/[tenantSlug]/login-history/page.tsx",
  "src/app/(platform)/platform/login-history/page.tsx",
  "src/app/(tenant)/[tenantSlug]/account/page.tsx",
  "src/app/(platform)/platform/account/page.tsx",
  "src/components/app-shell/tenant-nav-groups.ts",
  "src/components/app-shell/platform-sidebar-nav.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const selfMigration = read(
  "supabase/migrations/000107_audit_events_self_visibility.sql",
);
const tenantHistoryMigration = read(
  "supabase/migrations/000108_tenant_login_history_rpc.sql",
);
const accountQueries = read("src/features/account/queries.ts");
const tenantHistoryQuery = read("src/features/audit/login-history-query.ts");
const listComponent = read(
  "src/features/audit/components/login-history-list.tsx",
);
const tenantLoginHistoryPage = read(
  "src/app/(tenant)/[tenantSlug]/login-history/page.tsx",
);
const platformLoginHistoryPage = read(
  "src/app/(platform)/platform/login-history/page.tsx",
);
const tenantAccountPage = read(
  "src/app/(tenant)/[tenantSlug]/account/page.tsx",
);
const platformAccountPage = read("src/app/(platform)/platform/account/page.tsx");
const tenantNavGroups = read("src/components/app-shell/tenant-nav-groups.ts");
const platformSidebarNav = read("src/components/app-shell/platform-sidebar-nav.tsx");
const shellTopBar = read("src/components/app-shell/shell-top-bar.tsx");

// --- Self-visibility RLS (000107) -----------------------------------------

assert(
  selfMigration.includes("create policy audit_events_select_own_actor") &&
    selfMigration.includes("actor_auth_user_id = auth.uid()"),
  "Migration should grant self-visibility on audit_events via a new permissive policy, not by editing the existing tenant/platform-scoped one",
);
assert(
  !selfMigration.includes("drop policy") &&
    !selfMigration.includes("alter policy"),
  "The existing tenant/platform-scoped audit_events policy must not be touched - only a new, separate permissive policy added",
);

// --- Tenant-wide admin RPC (000108) ---------------------------------------

assert(
  tenantHistoryMigration.includes(
    "create or replace function public.list_tenant_login_history",
  ) &&
    tenantHistoryMigration.includes("security definer") &&
    tenantHistoryMigration.includes(
      "has_tenant_permission(p_tenant_id, 'audit.read')",
    ) &&
    tenantHistoryMigration.includes("entity_type = 'auth'") &&
    tenantHistoryMigration.includes("m.tenant_id = p_tenant_id") &&
    tenantHistoryMigration.includes("m.status = 'active'"),
  "list_tenant_login_history should be a security-definer RPC gated on audit.read, scoped to the calling tenant's own active members",
);
assert(
  tenantHistoryMigration.includes(
    "grant execute on function public.list_tenant_login_history(uuid, int) to authenticated;",
  ),
  "list_tenant_login_history should be granted to authenticated (permission check lives inside the function body)",
);

// --- Query layer -----------------------------------------------------------

assert(
  accountQueries.includes("export async function getOwnLoginHistory") &&
    accountQueries.includes('.eq("actor_auth_user_id", authUserId)') &&
    accountQueries.includes('.eq("entity_type", "auth")') &&
    accountQueries.includes('.order("occurred_at"'),
  "queries.ts should export getOwnLoginHistory, filtered to the caller's own auth events, newest first",
);
assert(
  tenantHistoryQuery.includes("export async function getTenantLoginHistory") &&
    tenantHistoryQuery.includes('supabase.rpc("list_tenant_login_history"') &&
    tenantHistoryQuery.includes("actorDisplayName") &&
    tenantHistoryQuery.includes("actorEmail"),
  "getTenantLoginHistory should call the new RPC and expose the actor's identity",
);

// --- Shared list component --------------------------------------------------

assert(
  listComponent.includes("export function LoginHistoryList") &&
    listComponent.includes("actorLabel") &&
    listComponent.includes("auth.sign_in.success") &&
    listComponent.includes("auth.sign_in.failure") &&
    listComponent.includes("auth.sign_out.success"),
  "LoginHistoryList should render a labeled list and support an optional actorLabel for the tenant-wide admin view",
);

// --- Dedicated sidebar-linked pages (moved out of Account Settings) --------

assert(
  tenantLoginHistoryPage.includes("getOwnLoginHistory") &&
    tenantLoginHistoryPage.includes("getTenantLoginHistory") &&
    tenantLoginHistoryPage.includes('includes("audit.read")') &&
    tenantLoginHistoryPage.includes("Team login activity"),
  "Tenant login-history page should show the caller's own history always, and a team section gated on audit.read",
);
assert(
  platformLoginHistoryPage.includes("getOwnLoginHistory") &&
    !platformLoginHistoryPage.includes("getTenantLoginHistory"),
  "Platform login-history page should be self-service only - no tenant/team concept on the platform side",
);

for (const page of [tenantAccountPage, platformAccountPage]) {
  assert(
    !page.includes("LoginHistoryList") &&
      !page.includes("getOwnLoginHistory") &&
      !page.includes("Login history"),
    "Login history must no longer be embedded in the account settings pages - it moved to its own sidebar-linked route",
  );
}

// --- Sidebar links -----------------------------------------------------------

assert(
  tenantNavGroups.includes('label: "Login History"') &&
    tenantNavGroups.includes("`/${tenantSlug}/login-history`"),
  "Tenant sidebar should link to the new Login History page",
);
assert(
  platformSidebarNav.includes('label: "Login History"') &&
    platformSidebarNav.includes('href: "/platform/login-history"'),
  "Platform sidebar should link to the new Login History page",
);

// --- Sign-out confirmation ---------------------------------------------------

assert(
  shellTopBar.includes("function SignOutConfirmDialog") &&
    shellTopBar.includes("Sign out?") &&
    shellTopBar.includes("signOutDialogOpen"),
  "Sign out should open a confirmation dialog instead of navigating immediately",
);
assert(
  shellTopBar.includes("onSelect={() => setSignOutDialogOpen(true)}") &&
    !shellTopBar.includes('<Link href="/sign-out">\n            <LogOutIcon'),
  "The sign-out menu item should open the confirm dialog, not link straight to /sign-out",
);
assert(
  (shellTopBar.match(/href="\/sign-out"/g) ?? []).length === 1,
  "Only the confirm dialog's own Confirm button should link to /sign-out",
);

console.log("Login history (sidebar + admin team view) verified.");
