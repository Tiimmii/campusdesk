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

// Story 12.1: "As a School Administrator, I want to create a custom role
// from scratch or by cloning an existing one". Guards the properties a live
// code review would otherwise have to re-derive by reading the source: the
// Server Action gates on custom_role.manage (not the pre-existing
// role_template_permission.* permissions this feature must never be
// conflated with), rejects an Platform platform actor, maps every CUSTOM_ROLE_*
// RPC error, and the pending-list UI actually renders a "Pending" badge.

const actionsSource = read("src/features/custom-roles/custom-roles-actions.ts");
const pageSource = read("src/app/(tenant)/[tenantSlug]/permissions/page.tsx");
const pendingListSource = read(
  "src/features/custom-roles/components/custom-role-pending-list.tsx",
);
const proposalFormSource = read(
  "src/features/custom-roles/components/custom-role-proposal-form.tsx",
);
const queriesSource = read("src/features/custom-roles/custom-roles-queries.ts");

assert(
  actionsSource.includes("permissionCode: PERMISSION_CODE") &&
    actionsSource.includes('const PERMISSION_CODE = "custom_role.manage";') &&
    actionsSource.includes('const MODULE_SLUG = "custom_role_templates";'),
  "proposeCustomRole gates on custom_role.manage + the custom_role_templates module, not the pre-existing role_template_permission.* permission",
);

assert(
  actionsSource.includes("isPlatformActor") &&
    (actionsSource.match(/"FORBIDDEN"/g) ?? []).length >= 1,
  "the Server Action layer rejects an Platform platform actor, not just the RPC layer",
);

assert(
  actionsSource.includes("propose_role_template_change") &&
    actionsSource.includes('p_action: "create"') &&
    actionsSource.includes("p_entity_id: null"),
  "the Server Action calls propose_role_template_change with p_action = 'create' and p_entity_id = null",
);

for (const code of [
  "CUSTOM_ROLE_INSUFFICIENT_ADMINS",
  "CUSTOM_ROLE_IDEMPOTENCY_KEY_REUSED",
  "CUSTOM_ROLE_TENANT_NOT_ACTIVE",
  "CUSTOM_ROLE_MODULE_DISABLED",
  "CUSTOM_ROLE_FORBIDDEN",
]) {
  assert(
    actionsSource.includes(code),
    `mapProposeCustomRoleRpcError maps the RPC's ${code} error code`,
  );
}

assert(
  actionsSource.includes("p_idempotency_key: parsed.data.idempotencyKey"),
  "the RPC is called with an idempotency key, not a raw fire-and-forget mutation",
);

// Scope Decision #2: this feature must never write to
// tenant_role_permission_overrides (the existing S4.4 restrict-a-standard-
// template mechanism) - it is a genuinely different feature.
assert(
  !actionsSource.includes("tenant_role_permission_overrides") &&
    !queriesSource.includes("tenant_role_permission_overrides"),
  "the custom-roles feature never touches tenant_role_permission_overrides - a different, pre-existing feature",
);

assert(
  pageSource.includes('"custom_role_templates"') &&
    pageSource.includes('"custom_role.manage"') &&
    pageSource.includes("canProposeCustomRole"),
  "the permissions page gates the custom-roles section on its own module + permission, separate from role_template_permission.read/.manage",
);

assert(
  pendingListSource.includes("Pending"),
  "the pending-proposals list actually renders a 'Pending' badge string",
);

assert(
  proposalFormSource.includes("adminCount < 2") &&
    proposalFormSource.includes("second School Administrator"),
  "the proposal form proactively explains AC2's 2-admin requirement, not just relying on the RPC's server-side rejection",
);

// Bug fix (post-launch): listCloneableRoleTemplates' own header comment
// claims to match listAssignableRoleTemplates' precedent
// (src/features/records/staff-queries.ts), which filters template_scope =
// 'tenant' - but this function omitted that filter, so platform_super_admin
// (template_scope = 'platform', tenant_id null, is_assignable true)
// appeared as a "clone from" option for every school tenant.
const listCloneableRoleTemplatesBody = queriesSource.slice(
  queriesSource.indexOf("export async function listCloneableRoleTemplates"),
  queriesSource.indexOf("export async function listOwnCustomRoles"),
);

assert(
  listCloneableRoleTemplatesBody.includes('.eq("template_scope", "tenant")'),
  "listCloneableRoleTemplates excludes platform-scope role templates (platform_super_admin) from the clone-from catalog",
);

// Bug fix (post-launch): listPermissionCatalog originally returned every
// row in `permissions` unfiltered - reported live after Platform-only
// permissions (access_request.manage, tenant.manage, etc.) appeared as
// checkboxes in a school's custom-role checklist. Restricted to
// permissions actually granted to a tenant-scope SYSTEM role (derived from
// real grant data, not a hardcoded exclude-list).
const listPermissionCatalogBody = queriesSource.slice(
  queriesSource.indexOf("export async function listPermissionCatalog"),
  queriesSource.indexOf(
    "export async function listPendingRoleApprovalRequests",
  ),
);

assert(
  listPermissionCatalogBody.includes('.eq("template_scope", "tenant")') &&
    listPermissionCatalogBody.includes('.eq("is_system_template", true)') &&
    listPermissionCatalogBody.includes('.in("role_template_id",'),
  "listPermissionCatalog derives eligible permissions from grants to tenant-scope SYSTEM role templates, not the unfiltered permissions table",
);

console.log("Custom role templates Server Action/UI wiring verified.");
