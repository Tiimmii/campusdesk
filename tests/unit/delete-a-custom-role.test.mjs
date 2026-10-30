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

// Story 12.4: "As a School Administrator, I want to delete a custom role
// that's no longer needed". Guards the properties a live code review would
// otherwise have to re-derive by reading the source: proposeRoleDelete calls
// propose_role_template_change with p_action = 'delete' and an empty
// payload, the new CUSTOM_ROLE_DELETE_HAS_ACTIVE_ASSIGNEES error is mapped
// on the RESOLVE-side action (not the propose-side one - it can only ever
// come back from resolve_role_template_change), the migration's 'delete'
// branch actually gates on active memberships before the propose-side
// target-exists check even runs, list_pending_role_approval_requests
// returns a live active_assignee_count, and the pending list/resolution
// controls actually surface and act on it.

const actionsSource = read("src/features/custom-roles/custom-roles-actions.ts");
const queriesSource = read("src/features/custom-roles/custom-roles-queries.ts");
const pendingListSource = read(
  "src/features/custom-roles/components/custom-role-pending-list.tsx",
);
const resolutionControlsSource = read(
  "src/features/custom-roles/components/custom-role-resolution-controls.tsx",
);
const ownListSource = read(
  "src/features/custom-roles/components/custom-role-own-list.tsx",
);
const migrationSource = read(
  "supabase/migrations/000164_delete_a_custom_role.sql",
);

assert(
  actionsSource.includes("export async function proposeRoleDelete") &&
    actionsSource.includes('p_action: "delete"'),
  "proposeRoleDelete calls propose_role_template_change with p_action = 'delete'",
);

const proposeRoleDeleteBody = actionsSource.slice(
  actionsSource.indexOf("export async function proposeRoleDelete"),
);

assert(
  proposeRoleDeleteBody.includes("roleId: formValue(formData,") &&
    /p_proposed_state:\s*\{\s*\}/.test(proposeRoleDeleteBody),
  "proposeRoleDelete's payload carries roleId and an empty p_proposed_state - no permissionCodes, no name",
);

const resolveErrorMapperBody = actionsSource.slice(
  actionsSource.indexOf("function mapResolveRoleTemplateChangeRpcError"),
);
const proposeErrorMapperBody = actionsSource.slice(
  actionsSource.indexOf("function mapProposeCustomRoleRpcError"),
  actionsSource.indexOf("function mapResolveRoleTemplateChangeRpcError"),
);

assert(
  resolveErrorMapperBody.includes("CUSTOM_ROLE_DELETE_HAS_ACTIVE_ASSIGNEES"),
  "CUSTOM_ROLE_DELETE_HAS_ACTIVE_ASSIGNEES is mapped in the RESOLVE-side error mapper",
);

assert(
  !proposeErrorMapperBody.includes("CUSTOM_ROLE_DELETE_HAS_ACTIVE_ASSIGNEES"),
  "CUSTOM_ROLE_DELETE_HAS_ACTIVE_ASSIGNEES is NOT mapped in the PROPOSE-side error mapper - it can only ever come from resolve_role_template_change",
);

const deleteBranchSource = migrationSource.slice(
  migrationSource.indexOf("elsif v_request.action = 'delete' then"),
  migrationSource.indexOf(
    "update public.approval_requests\n  set status = 'approved'",
  ),
);

assert(
  /raise exception 'CUSTOM_ROLE_DELETE_HAS_ACTIVE_ASSIGNEES'/.test(
    deleteBranchSource,
  ) &&
    deleteBranchSource.indexOf("CUSTOM_ROLE_DELETE_HAS_ACTIVE_ASSIGNEES") <
      deleteBranchSource.indexOf("set is_assignable = false"),
  "the 'delete' branch raises CUSTOM_ROLE_DELETE_HAS_ACTIVE_ASSIGNEES BEFORE the soft-delete update, not after",
);

assert(
  queriesSource.includes("activeAssigneeCount: number") &&
    queriesSource.includes("active_assignee_count"),
  "PendingRoleApprovalRequest carries activeAssigneeCount, mapped from the RPC's active_assignee_count column",
);

assert(
  pendingListSource.includes("activeAssigneeCount > 0") &&
    pendingListSource.includes("blockedByActiveAssignees"),
  "the pending list warns on activeAssigneeCount and passes blockedByActiveAssignees down to the resolution controls",
);

assert(
  /disabled=\{blockedByActiveAssignees\}/.test(resolutionControlsSource),
  "the resolution controls actually disable the Approve action when blockedByActiveAssignees is true",
);

assert(
  ownListSource.includes("CustomRoleDeleteDialog"),
  "CustomRoleOwnList wires in a delete entry point per role",
);

console.log("Delete a custom role Server Action/UI/RPC wiring verified.");
