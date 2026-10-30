"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { proposeRoleEdit } from "@/features/custom-roles/custom-roles-actions";
import { initialProposeCustomRoleState } from "@/features/custom-roles/custom-roles-action-states";
import { groupPermissionsByModule } from "@/features/custom-roles/permission-grouping";
import type { PermissionCatalogEntry } from "@/features/custom-roles/custom-roles-queries";

function EditSubmitButton() {
  return (
    <PendingButton pendingLabel="Submitting edit">
      Submit for approval
    </PendingButton>
  );
}

// Story 12.3: proposing an edit needs the same "pick from the full
// permission catalog" checklist as CustomRoleProposalForm (Story 12.1), just
// pre-filled with the role's current permissions instead of a blank/cloned
// set, and with no name/clone-from fields (permissions-only, Scope Decision
// #4). Duplicated rather than extracted into a shared component - the two
// forms differ enough (name field, clone picker, adminCount-null vs.
// catalog-null error states) that a shared piece would add more complexity
// than it saves for two call sites.
export function CustomRoleEditForm({
  tenantId,
  tenantSlug,
  roleId,
  roleName,
  currentPermissionCodes,
  permissionCatalog,
  adminCount,
  onCancel,
}: {
  tenantId: string;
  tenantSlug: string;
  roleId: string;
  roleName: string;
  currentPermissionCodes: string[];
  permissionCatalog: PermissionCatalogEntry[] | null;
  adminCount: number | null;
  onCancel: () => void;
}) {
  const [state, formAction] = useActionState(
    proposeRoleEdit,
    initialProposeCustomRoleState,
  );
  const error = state.ok === false ? state.error : null;

  const [selectedCodes, setSelectedCodes] = useState<Set<string>>(
    new Set(currentPermissionCodes),
  );

  const idempotencyKeyRef = useRef<string | null>(null);
  if (idempotencyKeyRef.current === null) {
    idempotencyKeyRef.current = crypto.randomUUID();
  }
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.approvalRequestId &&
      state.data.approvalRequestId !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.approvalRequestId;
      toast.success(state.message ?? "Edit submitted.");
      idempotencyKeyRef.current = crypto.randomUUID();
      onCancel();
    }
    if (!state.ok) {
      const fieldErrors = state.error.fieldErrors;
      const hasRenderedFieldError =
        !!fieldErrors && "permissionCodes" in fieldErrors;
      if (!fieldErrors || !hasRenderedFieldError) {
        toast.error(state.error.message);
      }
      idempotencyKeyRef.current = crypto.randomUUID();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  function toggleCode(code: string, checked: boolean) {
    setSelectedCodes((current) => {
      const next = new Set(current);
      if (checked) next.add(code);
      else next.delete(code);
      return next;
    });
  }

  if (adminCount === null) {
    return (
      <FeedbackMessage tone="error">
        Couldn&apos;t check how many School Administrators this school has -
        refresh to try again.
      </FeedbackMessage>
    );
  }

  if (adminCount < 2) {
    return (
      <FeedbackMessage tone="neutral">
        This school needs a second School Administrator before a role edit can
        be proposed - every proposal requires a second administrator&apos;s
        sign-off.
      </FeedbackMessage>
    );
  }

  if (permissionCatalog === null) {
    return (
      <FeedbackMessage tone="error">
        Couldn&apos;t load the permission catalog - refresh to try again.
      </FeedbackMessage>
    );
  }

  return (
    <form action={formAction} className="space-y-4">
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="tenantSlug" type="hidden" value={tenantSlug} />
      <input name="roleId" type="hidden" value={roleId} />
      <input
        name="idempotencyKey"
        type="hidden"
        value={idempotencyKeyRef.current ?? ""}
      />

      <p className="text-sm font-medium">Editing: {roleName}</p>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Permissions</legend>
        <div className="grid max-h-80 gap-4 overflow-y-auto rounded-lg border p-3">
          {groupPermissionsByModule(permissionCatalog).map((group) => (
            <div key={group.moduleName}>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {group.moduleName}
              </p>
              <ul className="grid gap-2">
                {group.permissions.map((permission) => (
                  <li className="flex items-start gap-2" key={permission.code}>
                    <input
                      checked={selectedCodes.has(permission.code)}
                      className="mt-1 h-4 w-4"
                      name="permissionCodes"
                      onChange={(event) =>
                        toggleCode(permission.code, event.target.checked)
                      }
                      type="checkbox"
                      value={permission.code}
                    />
                    <span className="text-sm">
                      <span className="font-medium">{permission.code}</span>{" "}
                      {permission.sensitivity === "critical" ||
                      permission.sensitivity === "sensitive" ? (
                        <Badge
                          className="align-middle uppercase tracking-normal"
                          variant={
                            permission.sensitivity === "critical"
                              ? "destructive"
                              : "muted"
                          }
                        >
                          {permission.sensitivity}
                        </Badge>
                      ) : null}{" "}
                      <span className="text-muted-foreground">
                        {permission.description}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        {error?.fieldErrors?.permissionCodes?.[0] ? (
          <span className="text-xs text-destructive">
            {error.fieldErrors.permissionCodes[0]}
          </span>
        ) : null}
      </fieldset>

      {error && !error.fieldErrors ? (
        <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
      ) : null}

      <div className="flex items-center gap-2">
        <button
          className="text-sm text-muted-foreground underline"
          onClick={onCancel}
          type="button"
        >
          Cancel
        </button>
        <EditSubmitButton />
      </div>
    </form>
  );
}
