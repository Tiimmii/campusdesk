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

// Live feedback: an Platform team member accepted their invite, set a
// password, and landed on "Platform access is not ready... this workspace
// is not available for your profile" - their membership never activated.
// Root cause: activate_initial_admin_membership() (called unconditionally
// for ANY invited profile from /update-password) hard-required the
// membership's tenant to have tenant_type = 'school'. An Platform team
// invite's membership belongs to the singleton platform tenant
// (tenant_type = 'platform'), so the tenant lookup always came back empty
// and the RPC raised ACTIVATION_TENANT_NOT_FOUND - after the password
// mutation immediately before it had already succeeded and couldn't be
// undone, leaving the person authenticated but permanently stuck at
// status = 'invited'.

const migration = read(
  "supabase/migrations/000132_activate_platform_invited_membership.sql",
);
const sqlTest = read("supabase/tests/activate_initial_admin_membership.sql");

assert(
  (
    migration.match(
      /create or replace function public\.activate_initial_admin_membership\(\)/g,
    ) ?? []
  ).length === 1,
  "must define activate_initial_admin_membership() exactly once with the same zero-arg signature - a changed arg count would create a new overload instead of replacing it",
);
assert(
  migration.includes("t.tenant_type in ('school', 'platform')"),
  "the tenant lookup must accept both school and platform tenants - the original single-value check is the actual bug",
);
assert(
  !migration.includes("t.tenant_type = 'school'"),
  "the old single-value tenant_type check must be fully replaced, not left alongside the widened one",
);

// The rest of the function's guardrails (ambiguous target, non-pending
// invitation, suspended/inactive tenant, atomic audit write) must survive
// this fix unchanged - the migration is a full function body, so an
// accidental drop of any of these would silently regress the original
// story's protections.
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

// --- pgTAP coverage: a platform-tenant membership actually activates -----

assert(
  sqlTest.includes("'platform', 'active'") &&
    sqlTest.includes("platform_super_admin"),
  "the pgTAP suite must cover a real platform-tenant, platform_super_admin-role invited membership, not just school-tenant roles",
);
assert(
  /live bug fix \(000132\)/i.test(sqlTest),
  "the pgTAP suite must document this as the live bug fix it verifies, matching this file's existing convention for prior incidents (000111 student fix, s7-1 teacher fix)",
);

console.log("Platform invited-membership activation fix verified.");
