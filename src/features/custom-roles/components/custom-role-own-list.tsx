"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { CustomRoleDeleteDialog } from "@/features/custom-roles/components/custom-role-delete-dialog";
import { CustomRoleEditForm } from "@/features/custom-roles/components/custom-role-edit-form";
import type {
  CloneableRoleTemplate,
  PermissionCatalogEntry,
} from "@/features/custom-roles/custom-roles-queries";

export function CustomRoleOwnList({
  tenantId,
  tenantSlug,
  roles,
  permissionCatalog,
  adminCount,
  pendingEntityIds,
}: {
  tenantId: string;
  tenantSlug: string;
  roles: CloneableRoleTemplate[] | null;
  permissionCatalog: PermissionCatalogEntry[] | null;
  adminCount: number | null;
  // Server-side (propose_role_template_change, 000166) is the actual
  // authority blocking a second edit/delete proposal against a role that
  // already has one pending - this is only the proactive UI half, so a
  // reviewer never has to submit and get bounced back with an error to
  // discover a role is already spoken for.
  pendingEntityIds: Set<string>;
}) {
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);

  if (roles === null) {
    return (
      <FeedbackMessage tone="error">
        Couldn&apos;t load this school&apos;s custom roles - refresh to try
        again.
      </FeedbackMessage>
    );
  }

  if (roles.length === 0) {
    return (
      <p className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
        No custom roles exist yet - propose one below.
      </p>
    );
  }

  return (
    <ul className="grid gap-3">
      {roles.map((role) => {
        const hasPendingProposal = pendingEntityIds.has(role.id);

        return (
          <li
            className="flex flex-col gap-3 rounded-lg border bg-card p-4"
            key={role.id}
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <p className="text-sm font-medium">{role.displayName}</p>
                <p className="text-xs text-muted-foreground">
                  {role.permissionCodes.length} permission(s)
                </p>
              </div>
              {hasPendingProposal ? (
                <p className="text-xs text-muted-foreground">
                  A change is already pending for this role - see the
                  &ldquo;Pending proposals&rdquo; tab.
                </p>
              ) : (
                <div className="flex items-center gap-2">
                  {editingRoleId !== role.id ? (
                    <Button
                      onClick={() => setEditingRoleId(role.id)}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      Propose edit
                    </Button>
                  ) : null}
                  <CustomRoleDeleteDialog
                    adminCount={adminCount}
                    roleId={role.id}
                    roleName={role.displayName}
                    tenantId={tenantId}
                    tenantSlug={tenantSlug}
                  />
                </div>
              )}
            </div>

            {editingRoleId === role.id && !hasPendingProposal ? (
              <CustomRoleEditForm
                adminCount={adminCount}
                currentPermissionCodes={role.permissionCodes}
                onCancel={() => setEditingRoleId(null)}
                permissionCatalog={permissionCatalog}
                roleId={role.id}
                roleName={role.displayName}
                tenantId={tenantId}
                tenantSlug={tenantSlug}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
