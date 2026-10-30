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

for (const requiredPath of [
  "src/lib/tenant/context.ts",
  "src/features/role-permissions/schemas.ts",
  "src/features/role-permissions/action-states.ts",
  "src/features/role-permissions/queries.ts",
  "src/features/role-permissions/actions.ts",
  "src/features/role-permissions/components/role-permission-matrix.tsx",
  "src/app/(tenant)/[tenantSlug]/permissions/page.tsx",
  "src/features/tenants/school-tenant-settings.tsx",
  "supabase/migrations/000010_role_template_permission_overrides.sql",
  "supabase/migrations/000112_tenant_permission_overrides_enforcement.sql",
  "supabase/migrations/000113_hod_configurable_publish_permission.sql",
  "supabase/tests/role_template_permission_overrides.sql",
]) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const context = read("src/lib/tenant/context.ts");
const schemas = read("src/features/role-permissions/schemas.ts");
const actionStates = read("src/features/role-permissions/action-states.ts");
const queries = read("src/features/role-permissions/queries.ts");
const actions = read("src/features/role-permissions/actions.ts");
const matrix = read(
  "src/features/role-permissions/components/role-permission-matrix.tsx",
);
const page = read("src/app/(tenant)/[tenantSlug]/permissions/page.tsx");
const settings = read("src/features/tenants/school-tenant-settings.tsx");
const migration = read(
  "supabase/migrations/000010_role_template_permission_overrides.sql",
);
const sqlTest = read("supabase/tests/role_template_permission_overrides.sql");
const enforcementFix = read(
  "supabase/migrations/000112_tenant_permission_overrides_enforcement.sql",
);
const hodPublishGrant = read(
  "supabase/migrations/000113_hod_configurable_publish_permission.sql",
);

assert(
  schemas.includes("updateRoleTemplatePermissionSchema") &&
    schemas.includes(".strict()") &&
    schemas.includes('z.literal("confirm-role-template-permission-change"'),
  "updateRoleTemplatePermissionSchema should be strict and require explicit confirmation",
);
assert(
  schemas.includes('.enum(["true", "false"]') &&
    schemas.includes('.transform((value) => value === "true")'),
  'granted should be parsed from a string enum, not z.coerce.boolean() (which mis-coerces the string "false" to true)',
);

assert(
  actionStates.includes("RoleTemplatePermissionUpdateState") &&
    actionStates.includes("initialRoleTemplatePermissionUpdateState"),
  "action-states.ts should export the role-template permission action state",
);

// --- Highest-risk regression check: the shared authorization resolver -----
// permissionCodesFor() in context.ts is consulted by every protected page and
// action in the app. This story must change it to apply tenant overrides on
// top of the existing global default WITHOUT altering behavior when no
// override row exists for that tenant (the common case for every tenant that
// has never used this feature). The project's test runner executes plain
// .mjs files with no TypeScript loader, so this function cannot be imported
// and executed directly here (see Story S4.4 Debug Log) - these are
// structural/source assertions that the override-precedence logic is wired
// exactly as the no-regression contract requires.
assert(
  context.includes("function permissionCodesFor(") &&
    context.includes("overrides: Map<string, boolean>"),
  "permissionCodesFor should accept an overrides map",
);
assert(
  context.includes("overrides.has(code)") &&
    context.includes("overrides.get(code)!") &&
    context.includes(": entry.granted;"),
  "permissionCodesFor must prefer an override only when present, falling back to the existing entry.granted exactly as before this story",
);
assert(
  context.includes("function loadRoleTemplatePermissionOverrides("),
  "context.ts should define a loader for tenant role-template permission overrides",
);
assert(
  context.includes("activeMembership && activeMembership.role_template_id") &&
    context.indexOf("activeMembership && activeMembership.role_template_id") <
      context.indexOf("permissionCodesFor(activeMembership, overrides)"),
  "Overrides should only be loaded for the active tenant membership branch, not the Platform platform-membership fallback",
);
assert(
  !context.includes("permissionCodesFor(platformMembership"),
  "The Platform platform-membership fallback path must never consult tenant overrides",
);

const actionStart = actions.indexOf(
  "export async function updateRoleTemplatePermission",
);
assert(actionStart >= 0, "updateRoleTemplatePermission should be exported");
const actionBody = actions.slice(actionStart);

assert(
  actionBody.includes("updateRoleTemplatePermissionSchema") ||
    actions.includes("parseRoleTemplatePermissionFormData"),
  "Role-template permission action should use Zod validation",
);
assert(
  actionBody.includes("requirePermission") &&
    actionBody.includes('permissionCode: "role_template_permission.manage"') &&
    actionBody.includes("allowSetupTenant: true"),
  "Role-template permission action should require the precise tenant permission",
);
assert(
  !actionBody.includes("allowPlatformAuthority: true"),
  "Role-template permission action must not allow Platform platform authority bypass",
);
assert(
  actionBody.includes("isPlatformActor") &&
    actionBody.includes('"FORBIDDEN"'),
  "Role-template permission action should deny Platform platform actors without a matching school membership",
);
assert(
  actions.includes("update_role_template_permission_override") &&
    actionBody.includes("persistRoleTemplatePermissionUpdate"),
  "Role-template permission action should persist through the constrained RPC",
);
assert(
  actionBody.includes(
    "revalidatePath(`/${persisted.data.tenant_slug}/permissions`)",
  ),
  "Role-template permission action should revalidate the permissions route",
);

for (const token of ['"template_scope"', '"tenant"']) {
  assert(queries.includes(token), `Matrix query missing ${token}`);
}

assert(
  settings.includes("permissions") &&
    settings.includes("Role-template permissions"),
  "Tenant settings UI should link to the role-template permissions route",
);
assert(
  page.includes("role_template_permission.read") &&
    page.includes("role_template_permission.manage") &&
    page.includes("canManage"),
  "Permissions route should gate read vs manage access separately",
);

for (const token of [
  "useActionState",
  "PendingButton",
  "FeedbackMessage",
  'name="roleTemplateSlug"',
  'name="permissionCode"',
  'name="granted"',
  'name="confirmation"',
  'value="confirm-role-template-permission-change"',
  "DialogContent",
  "disabled={isPending}",
  "onEscapeKeyDown",
]) {
  assert(
    matrix.includes(token),
    `Permission matrix component missing ${token}`,
  );
}
assert(
  matrix.includes("locked ?") || matrix.includes("row.locked"),
  "Permission matrix must render locked rows distinctly from toggleable ones",
);
assert(
  matrix.includes("canManage ? (") || matrix.includes("canManage &&"),
  "Permission matrix must hide the toggle control for read-only viewers",
);

for (const token of [
  "tenant_role_permission_overrides",
  "update_role_template_permission_override",
  "security definer",
  "template_scope = 'tenant'",
  "locked",
  "role_template_permission.manage",
  "ROLE_TEMPLATE_PERMISSION_TENANT_NOT_FOUND",
  "ROLE_TEMPLATE_PERMISSION_TENANT_SUSPENDED",
  "ROLE_TEMPLATE_PERMISSION_TENANT_NOT_ACTIVE",
  "ROLE_TEMPLATE_PERMISSION_PROFILE_REQUIRED",
  "ROLE_TEMPLATE_PERMISSION_FORBIDDEN",
  "ROLE_TEMPLATE_PERMISSION_ROLE_TEMPLATE_NOT_FOUND",
  "ROLE_TEMPLATE_PERMISSION_PERMISSION_NOT_FOUND",
  "ROLE_TEMPLATE_PERMISSION_MAPPING_NOT_FOUND",
  "ROLE_TEMPLATE_PERMISSION_LOCKED",
  "ROLE_TEMPLATE_PERMISSION_SELF_LOCKOUT",
  "ROLE_TEMPLATE_PERMISSION_AUDIT_MODULE_NOT_FOUND",
  "role_template_permission.updated",
  "previous_values",
  "new_values",
  "audit_events",
]) {
  assert(migration.includes(token), `Migration missing ${token}`);
}

assert(
  migration.indexOf("insert into public.tenant_role_permission_overrides") <
    migration.indexOf("insert into public.audit_events"),
  "Migration should write audit inside the same database function transaction",
);
assert(
  !migration.includes("update public.role_template_permissions"),
  "Migration must never directly mutate the shared, global role_template_permissions catalog",
);
assert(
  migration.includes("p_granted = v_current_effective_granted") &&
    migration.indexOf("p_granted = v_current_effective_granted") <
      migration.indexOf("insert into public.audit_events"),
  "Migration should short-circuit before the audit insert when the requested value already matches the current effective value",
);
assert(
  migration.includes("v_actor_role_template_id = v_role_template.id") &&
    migration.includes(
      "p_permission_code = 'role_template_permission.manage'",
    ) &&
    migration.includes("p_granted = false"),
  "Migration must implement the concrete self-lockout guard",
);

assert(
  sqlTest.includes("select plan(") &&
    sqlTest.includes("select * from finish()"),
  "SQL test should use pgTAP plan/finish",
);
for (const token of [
  "another tenant",
  "school_administrator",
  "ict_administrator",
  "update_role_template_permission_override",
  "locked",
  "self",
]) {
  assert(
    sqlTest.toLowerCase().includes(token.toLowerCase()),
    `SQL test should cover ${token}`,
  );
}

// --- Live bug fix (000112): has_tenant_permission must honor overrides ----
// Discovered while wiring up the first-ever locked=false grant in the
// examinations domain (000113, HOD publish): has_tenant_permission (000008)
// only ever read role_template_permissions.granted and never joined
// tenant_role_permission_overrides at all - every "toggleable" permission
// shipped since S4.4 (ict_administrator's manage grants, identity.account.
// manage) only ever changed what the UI showed, never what any RPC/RLS
// check actually enforced. Confirmed empirically: zero rows existed in
// tenant_role_permission_overrides on the live project before this fix, so
// no real tenant's effective permissions changed as a result of applying it.
assert(
  enforcementFix.includes(
    "create or replace function public.has_tenant_permission",
  ) &&
    enforcementFix.includes(
      "left join public.tenant_role_permission_overrides o",
    ) &&
    enforcementFix.includes("coalesce(o.granted, rtp.granted) = true"),
  "has_tenant_permission must left-join tenant_role_permission_overrides and prefer it over the global default via coalesce - an exact mirror of update_role_template_permission_override's own effective-granted calculation, so the write path and the enforcement path can never diverge",
);
assert(
  enforcementFix.includes("o.tenant_id = m.tenant_id") &&
    enforcementFix.includes("o.role_template_id = rt.id") &&
    enforcementFix.includes("o.permission_id = p.id"),
  "The override join must be scoped to the exact same (tenant, role_template, permission) triple the override table's own unique constraint enforces",
);

// --- Configurable HOD publish grant (000113) -------------------------------
assert(
  hodPublishGrant.includes(
    "('hod', 'examinations.assessment.publish', true, false)",
  ),
  "HOD's examinations.assessment.publish grant must be granted=true, locked=false - on by default, but toggleable per tenant unlike every other examinations grant in this codebase",
);
assert(
  !hodPublishGrant.includes("('school_administrator',"),
  "000113 must not touch school_administrator's own (locked=true) publish grant - only add the new HOD row",
);

const combinedNewSource = [
  schemas,
  actionBody,
  actionStates,
  queries,
  matrix,
  page,
  migration,
].join("\n");

// Story 12.1 (s16-1) legitimately added a "Custom roles" section to this
// exact page (propose-a-role, dual sign-off) - "custom role"/"create role
// template" dropped from this list since that capability is now genuinely
// in scope, added by a later story this S4.4 test predates. Everything else
// below still guards S4.4's own original scope.
for (const forbiddenToken of [
  "src/features/records",
  "src/features/admissions",
  "src/features/finance",
  "src/features/examinations",
  "membership.manage",
  "parent portal",
  "student portal",
  "branding",
  "Redux",
  "Zustand",
  "Resend",
  "Inngest",
  "Paystack",
]) {
  assert(
    !combinedNewSource.toLowerCase().includes(forbiddenToken.toLowerCase()),
    `S4.4 should not introduce out-of-scope workflow or custom-role-creation capability: ${forbiddenToken}`,
  );
}
