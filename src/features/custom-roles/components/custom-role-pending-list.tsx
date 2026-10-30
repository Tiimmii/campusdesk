import { Badge } from "@/components/ui/badge";
import { CustomRoleResolutionControls } from "@/features/custom-roles/components/custom-role-resolution-controls";
import type {
  CloneableRoleTemplate,
  PendingRoleApprovalRequest,
} from "@/features/custom-roles/custom-roles-queries";

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

const ACTION_LABELS: Record<string, string> = {
  create: "Create",
  edit: "Edit",
  delete: "Delete",
};

// Story 12.3: an 'edit'/'delete' proposal's own proposed_state has no
// 'name' (permissions-only, Scope Decision #4) - fall back to looking the
// role up by entityId in the tenant's own already-fetched custom roles list.
function resolveRoleName(
  request: PendingRoleApprovalRequest,
  ownRoles: CloneableRoleTemplate[] | null,
) {
  if (request.proposedState.name) return request.proposedState.name;
  const target = ownRoles?.find((role) => role.id === request.entityId);
  return target?.displayName ?? "Untitled role";
}

export function CustomRolePendingList({
  tenantId,
  tenantSlug,
  profileId,
  requests,
  ownRoles,
}: {
  tenantId: string;
  tenantSlug: string;
  profileId: string;
  requests: PendingRoleApprovalRequest[];
  ownRoles: CloneableRoleTemplate[] | null;
}) {
  if (requests.length === 0) {
    return (
      <p className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
        No custom role proposals are pending.
      </p>
    );
  }

  return (
    <ul className="grid gap-3">
      {requests.map((request) => {
        const roleName = resolveRoleName(request, ownRoles);
        const isOwnProposal = request.proposedBy === profileId;

        return (
          <li
            className="flex flex-col gap-2 rounded-lg border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
            key={request.id}
          >
            <div className="space-y-1">
              <p className="text-sm font-medium">{roleName}</p>
              <p className="text-xs text-muted-foreground">
                Proposed by {request.proposedByName ?? "a School Administrator"}{" "}
                on {formatDate(request.createdAt)}
                {request.action !== "delete" ? (
                  <>
                    {" "}
                    &middot;{" "}
                    {(request.proposedState.permissionCodes ?? []).length}{" "}
                    permission(s)
                  </>
                ) : null}
              </p>
              {request.action === "delete" &&
              request.activeAssigneeCount > 0 ? (
                <p className="text-xs font-medium text-destructive">
                  {request.activeAssigneeCount} staff member
                  {request.activeAssigneeCount === 1 ? " is" : "s are"} still
                  assigned this role - reassign them before this can be
                  approved.
                </p>
              ) : null}
            </div>
            <div className="flex items-center gap-3">
              <Badge className="uppercase tracking-normal" variant="outline">
                {ACTION_LABELS[request.action] ?? request.action}
              </Badge>
              <Badge className="uppercase tracking-normal" variant="muted">
                Pending
              </Badge>
              {isOwnProposal ? (
                <span className="text-xs text-muted-foreground">
                  Awaiting another admin&apos;s review
                </span>
              ) : (
                <CustomRoleResolutionControls
                  action={request.action}
                  approvalRequestId={request.id}
                  blockedByActiveAssignees={
                    request.action === "delete" &&
                    request.activeAssigneeCount > 0
                  }
                  roleName={roleName}
                  tenantId={tenantId}
                  tenantSlug={tenantSlug}
                />
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
