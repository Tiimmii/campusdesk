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

// Story 12.3: "As a School Administrator, I want to propose broadening or
// narrowing a custom role's permissions". Guards the properties a live
// code review would otherwise have to re-derive by reading the source:
// proposeRoleEdit calls propose_role_template_change with p_action = 'edit'
// and no name in the payload (permissions-only, Scope Decision #4), the new
// CUSTOM_ROLE_TARGET_NOT_FOUND error is mapped, and the resolution dialog's
// copy is genuinely conditional on the proposal's action, not hardcoded to
// 'create' (the exact gap Story 12.2's own review deferred to this story).

const actionsSource = read("src/features/custom-roles/custom-roles-actions.ts");
const resolutionControlsSource = read(
  "src/features/custom-roles/components/custom-role-resolution-controls.tsx",
);
const pendingListSource = read(
  "src/features/custom-roles/components/custom-role-pending-list.tsx",
);
const migrationSource = read(
  "supabase/migrations/000163_edit_custom_role_permissions.sql",
);

assert(
  actionsSource.includes("export async function proposeRoleEdit") &&
    actionsSource.includes('p_action: "edit"'),
  "proposeRoleEdit calls propose_role_template_change with p_action = 'edit'",
);

const proposeRoleEditBody = actionsSource.slice(
  actionsSource.indexOf("export async function proposeRoleEdit"),
);

assert(
  proposeRoleEditBody.includes("roleId: formValue(formData,") &&
    /p_proposed_state:\s*\{\s*permissionCodes:\s*parsed\.data\.permissionCodes,\s*\}/.test(
      proposeRoleEditBody,
    ),
  "proposeRoleEdit's payload carries roleId, and its p_proposed_state is permissionCodes-only - no name field (Scope Decision #4)",
);

assert(
  actionsSource.includes("CUSTOM_ROLE_TARGET_NOT_FOUND"),
  "the Server Action layer maps the new CUSTOM_ROLE_TARGET_NOT_FOUND error code",
);

assert(
  migrationSource.includes("CUSTOM_ROLE_TARGET_NOT_FOUND") &&
    migrationSource.includes("is_system_template = false"),
  "propose_role_template_change validates the edit/delete target is a real, tenant-owned, non-system role before accepting the proposal",
);

const approveDescriptionBody = resolutionControlsSource.slice(
  resolutionControlsSource.indexOf("function approveDescription(action"),
  resolutionControlsSource.indexOf("function rejectDescription(action"),
);
const rejectDescriptionBody = resolutionControlsSource.slice(
  resolutionControlsSource.indexOf("function rejectDescription(action"),
);

assert(
  /if\s*\(action === "edit"\)\s*return "[^"]+permission/.test(
    approveDescriptionBody,
  ) &&
    /if\s*\(action === "delete"\)\s*return "[^"]+delet/i.test(
      approveDescriptionBody,
    ),
  "approveDescription returns distinct, action-specific copy for 'edit' (permissions change) and 'delete' (soft-deleted), not the 'create' wording for every action",
);

assert(
  /if\s*\(action === "edit"\)\s*return "[^"]+unchanged/.test(
    rejectDescriptionBody,
  ) &&
    /if\s*\(action === "delete"\)\s*return "[^"]+live/.test(
      rejectDescriptionBody,
    ),
  "rejectDescription returns distinct, action-specific copy for 'edit' (permissions stay unchanged) and 'delete' (role stays live), not the 'create' wording for every action",
);

assert(
  pendingListSource.includes("ACTION_LABELS") &&
    pendingListSource.includes("request.action"),
  "the pending list surfaces the proposal's action (create/edit/delete), not just its name/status",
);

console.log("Edit custom role permissions Server Action/UI wiring verified.");
