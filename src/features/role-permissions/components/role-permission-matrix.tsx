"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { cn } from "@/lib/utils";
import {
  initialRoleTemplatePermissionUpdateState,
  type RoleTemplatePermissionUpdateState,
} from "@/features/role-permissions/action-states";
import { updateRoleTemplatePermission } from "@/features/role-permissions/actions";
import type {
  RoleTemplateMatrixGroup,
  RoleTemplatePermissionRow,
} from "@/features/role-permissions/queries";

function formatPermissionLabel(code: string) {
  return code
    .split(/[._]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function lockedExplanation(row: RoleTemplatePermissionRow) {
  return row.sensitivity === "critical"
    ? "Locked — this permission is critical to school or platform safety and can't be changed."
    : "Locked — this permission can't be changed from this matrix.";
}

// Live user request: browsing a flat, alphabetical-by-code list made it
// hard to find a specific permission - group by module instead. Relies on
// rows already being sorted by moduleName (getRoleTemplatePermissionMatrix's
// own sort order), same pattern as custom-roles-queries' own
// groupPermissionsByModule.
function groupRowsByModule(
  rows: RoleTemplatePermissionRow[],
): { moduleName: string; rows: RoleTemplatePermissionRow[] }[] {
  const groups: { moduleName: string; rows: RoleTemplatePermissionRow[] }[] =
    [];
  for (const row of rows) {
    const currentGroup = groups.at(-1);
    if (currentGroup && currentGroup.moduleName === row.moduleName) {
      currentGroup.rows.push(row);
    } else {
      groups.push({ moduleName: row.moduleName, rows: [row] });
    }
  }
  return groups;
}

function PermissionToggleSubmitButton({ disabled }: { disabled: boolean }) {
  return (
    <PendingButton disabled={disabled} pendingLabel="Saving permission change">
      Save permission change
    </PendingButton>
  );
}

function actionError(state: RoleTemplatePermissionUpdateState | undefined) {
  return state?.ok === false ? state.error : null;
}

function RoleTemplatePermissionToggle({
  tenantId,
  tenantSlug,
  roleTemplateSlug,
  roleTemplateDisplayName,
  row,
  canManage,
}: {
  tenantId: string;
  tenantSlug: string;
  roleTemplateSlug: string;
  roleTemplateDisplayName: string;
  row: RoleTemplatePermissionRow;
  canManage: boolean;
}) {
  const [state, formAction, isPending] = useActionState(
    updateRoleTemplatePermission,
    initialRoleTemplatePermissionUpdateState,
  );
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  // Code review fix: gates the submit button until checked - the checkbox
  // already had `required`, but that only blocks form submission and shows
  // a native validation popup after a click, it never visually disables the
  // button beforehand.
  const [confirmChecked, setConfirmChecked] = useState(false);

  const error = actionError(state);
  const success =
    state.ok &&
    state.data.tenantId &&
    state.data.roleTemplateSlug === roleTemplateSlug &&
    state.data.permissionCode === row.permissionCode
      ? state
      : null;
  const confirmationError = error?.fieldErrors?.confirmation?.[0];
  const showError = Boolean(error && !error.fieldErrors);
  const nextGranted = !row.effectiveGranted;

  // Close the confirmation dialog on a fresh success transition only, so
  // reopening it later — when `success` is still stale-truthy from a prior
  // submission — does not immediately snap it shut again.
  const previousShowSuccessRef = useRef(false);
  useEffect(() => {
    const showSuccess = Boolean(success);
    if (showSuccess && !previousShowSuccessRef.current && isDialogOpen) {
      setIsDialogOpen(false);
      setConfirmChecked(false);
    }
    previousShowSuccessRef.current = showSuccess;
  }, [success, isDialogOpen]);

  // Toast on state transition; field errors (VALIDATION_FAILED) stay inline.
  const prevStateRef = useRef(initialRoleTemplatePermissionUpdateState);
  useEffect(() => {
    if (state === prevStateRef.current) return;
    prevStateRef.current = state;
    if (
      state.ok &&
      state.data.permissionCode === row.permissionCode &&
      state.data.roleTemplateSlug === roleTemplateSlug
    ) {
      toast.success(state.message ?? "Permission saved.");
    } else if (!state.ok && state.error.code !== "VALIDATION_FAILED") {
      toast.error(state.error.message);
    }
  }, [state, row.permissionCode, roleTemplateSlug]);

  return (
    <li className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="text-sm font-medium">
            {formatPermissionLabel(row.permissionCode)}
          </p>
          <p className="text-xs text-muted-foreground">{row.description}</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold uppercase tracking-normal text-muted-foreground">
            {row.effectiveGranted ? "Enabled" : "Disabled"}
          </span>
          {canManage ? (
            <Button
              onClick={() => setIsDialogOpen(true)}
              size="sm"
              type="button"
              variant="outline"
            >
              {row.effectiveGranted ? "Disable" : "Enable"}
            </Button>
          ) : null}
        </div>
      </div>

      <Dialog
        open={isDialogOpen}
        onOpenChange={(open) => {
          if (!open) setConfirmChecked(false);
          setIsDialogOpen(open);
        }}
      >
        <DialogContent
          showCloseButton={!isPending}
          onEscapeKeyDown={(e) => {
            if (isPending) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isPending) e.preventDefault();
          }}
        >
          <form action={formAction}>
            <input name="tenantId" type="hidden" value={tenantId} />
            <input name="tenantSlug" type="hidden" value={tenantSlug} />
            <input
              name="roleTemplateSlug"
              type="hidden"
              value={roleTemplateSlug}
            />
            <input
              name="permissionCode"
              type="hidden"
              value={row.permissionCode}
            />
            <input name="granted" type="hidden" value={String(nextGranted)} />

            <DialogHeader>
              <DialogTitle>Confirm role-template permission change</DialogTitle>
              <DialogDescription>
                Role template: {roleTemplateDisplayName}. Permission:{" "}
                {formatPermissionLabel(row.permissionCode)}.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4">
              <div className="space-y-2 rounded-lg border bg-muted/50 p-4 text-sm">
                <p className="font-medium">Change</p>
                <p className="text-muted-foreground">
                  {row.effectiveGranted ? "Enabled" : "Disabled"} &rarr;{" "}
                  {nextGranted ? "Enabled" : "Disabled"}
                </p>
                <p className="text-muted-foreground">
                  Impact: every staff member assigned the{" "}
                  {roleTemplateDisplayName} role at this school will immediately{" "}
                  {nextGranted ? "gain" : "lose"} this permission.
                </p>
                <p className="text-muted-foreground">
                  This is recorded in the activity log.
                </p>
                <label className="flex items-start gap-2 text-sm font-medium">
                  <input
                    checked={confirmChecked}
                    className="mt-1 h-4 w-4"
                    name="confirmation"
                    onChange={(e) => setConfirmChecked(e.target.checked)}
                    required
                    type="checkbox"
                    value="confirm-role-template-permission-change"
                  />
                  I confirm this role-template permission change.
                </label>
              </div>

              {confirmationError ? (
                <FeedbackMessage tone="error">
                  {confirmationError}
                </FeedbackMessage>
              ) : null}
              {showError && error ? (
                <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
              ) : null}
            </div>

            <DialogFooter>
              <Button
                disabled={isPending}
                onClick={() => {
                  setIsDialogOpen(false);
                  setConfirmChecked(false);
                }}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <PermissionToggleSubmitButton disabled={!confirmChecked} />
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </li>
  );
}

export function RoleTemplatePermissionMatrix({
  tenantId,
  tenantSlug,
  groups,
  canManage,
}: {
  tenantId: string;
  tenantSlug: string;
  groups: RoleTemplateMatrixGroup[];
  canManage: boolean;
}) {
  const [activeRoleTemplateId, setActiveRoleTemplateId] = useState(
    groups[0]?.roleTemplateId ?? "",
  );
  const activeGroup =
    groups.find((group) => group.roleTemplateId === activeRoleTemplateId) ??
    groups[0] ??
    null;

  if (!activeGroup) {
    return (
      <p className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
        No standard role templates are configured yet.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <nav
        aria-label="Role templates"
        className="flex flex-wrap gap-2 rounded-lg border bg-card p-2 shadow-sm"
      >
        {groups.map((group) => {
          const isActive = group.roleTemplateId === activeGroup.roleTemplateId;

          return (
            <button
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "rounded-md px-3 py-2 text-sm font-medium transition-colors",
                isActive
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
              key={group.roleTemplateId}
              onClick={() => setActiveRoleTemplateId(group.roleTemplateId)}
              type="button"
            >
              {group.roleTemplateDisplayName}
            </button>
          );
        })}
      </nav>

      {activeGroup.rows.length === 0 ? (
        <p className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
          No permissions are configured for this role template yet.
        </p>
      ) : (
        <div className="grid gap-5">
          {groupRowsByModule(activeGroup.rows).map((group) => (
            <div key={group.moduleName}>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {group.moduleName}
              </p>
              <ul className="grid gap-3">
                {group.rows.map((row) =>
                  row.locked ? (
                    <li
                      className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between"
                      key={row.permissionCode}
                    >
                      <div className="space-y-1">
                        <p className="text-sm font-medium">
                          {formatPermissionLabel(row.permissionCode)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {row.description}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {lockedExplanation(row)}
                        </p>
                      </div>
                      <span className="text-xs font-semibold uppercase tracking-normal text-muted-foreground">
                        {row.effectiveGranted ? "Enabled" : "Disabled"} · Locked
                      </span>
                    </li>
                  ) : (
                    <RoleTemplatePermissionToggle
                      canManage={canManage}
                      key={row.permissionCode}
                      roleTemplateDisplayName={
                        activeGroup.roleTemplateDisplayName
                      }
                      roleTemplateSlug={activeGroup.roleTemplateSlug}
                      row={row}
                      tenantId={tenantId}
                      tenantSlug={tenantSlug}
                    />
                  ),
                )}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
