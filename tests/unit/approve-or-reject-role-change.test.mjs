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

// Story 12.2: "As a School Administrator, I want to review and approve or
// reject a pending role change proposed by another admin". Guards the
// properties a live code review would otherwise have to re-derive by
// reading the source: the Server Action gates on custom_role.manage, maps
// every CUSTOM_ROLE_* error the resolve RPC can raise, and the pending-list
// UI actually conditionally renders Approve/Reject vs. an "awaiting review"
// label based on who proposed it.

const actionsSource = read("src/features/custom-roles/custom-roles-actions.ts");
const pendingListSource = read(
  "src/features/custom-roles/components/custom-role-pending-list.tsx",
);
const resolutionControlsSource = read(
  "src/features/custom-roles/components/custom-role-resolution-controls.tsx",
);
const migrationSource = read(
  "supabase/migrations/000162_approve_or_reject_role_change.sql",
);

assert(
  actionsSource.includes("resolveRoleTemplateChange") &&
    actionsSource.includes("resolve_role_template_change"),
  "the Server Action calls the resolve_role_template_change RPC",
);

assert(
  actionsSource.includes("permissionCode: PERMISSION_CODE") &&
    actionsSource.includes('const PERMISSION_CODE = "custom_role.manage";'),
  "resolveRoleTemplateChange gates on custom_role.manage, same as proposeCustomRole",
);

for (const code of [
  "CUSTOM_ROLE_APPROVAL_NOT_FOUND",
  "CUSTOM_ROLE_APPROVAL_NOT_PENDING",
  "CUSTOM_ROLE_SELF_APPROVAL_BLOCKED",
]) {
  assert(
    actionsSource.includes(code),
    `mapResolveRoleTemplateChangeRpcError maps the RPC's ${code} error code`,
  );
}

assert(
  actionsSource.includes("p_idempotency_key: parsed.data.idempotencyKey") &&
    (actionsSource.match(/p_idempotency_key:/g) ?? []).length >= 2,
  "resolveRoleTemplateChange is called with an idempotency key, not a raw fire-and-forget mutation",
);

assert(
  pendingListSource.includes("isOwnProposal") &&
    pendingListSource.includes("request.proposedBy === profileId") &&
    pendingListSource.includes("Awaiting another admin") &&
    pendingListSource.includes("CustomRoleResolutionControls"),
  "the pending list conditionally renders Approve/Reject controls vs. an 'awaiting review' label based on who proposed the request",
);

assert(
  resolutionControlsSource.includes("Approve") &&
    resolutionControlsSource.includes("Reject") &&
    resolutionControlsSource.includes("Dialog"),
  "the resolution controls render Approve and Reject buttons behind a confirmation dialog, not a bare one-click mutation",
);

// Scope Decision #3: the tenant-scoped slug uniqueness fix this story exists
// to make - guard against a regression silently reverting it.
assert(
  migrationSource.includes("drop index public.uidx_role_templates_slug") &&
    migrationSource.includes("uidx_role_templates_slug_system") &&
    migrationSource.includes("uidx_role_templates_tenant_slug"),
  "the migration replaces the global role_templates.slug unique index with tenant-scoped partial indexes",
);

// Self-approval must be blocked BEFORE any role_templates mutation happens -
// a regex check that the self-approval raise appears textually before the
// 'create' branch's insert, as a coarse structural safeguard.
const selfApprovalIndex = migrationSource.indexOf(
  "CUSTOM_ROLE_SELF_APPROVAL_BLOCKED",
);
const createInsertIndex = migrationSource.indexOf(
  "insert into public.role_templates (",
);
assert(
  selfApprovalIndex !== -1 &&
    createInsertIndex !== -1 &&
    selfApprovalIndex < createInsertIndex,
  "the self-approval check happens before the role_templates insert, not after (AC2)",
);

console.log("Approve or reject role change Server Action/UI wiring verified.");
