"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { proposeCustomRole } from "@/features/custom-roles/custom-roles-actions";
import { initialProposeCustomRoleState } from "@/features/custom-roles/custom-roles-action-states";
import { groupPermissionsByModule } from "@/features/custom-roles/permission-grouping";
import type {
  CloneableRoleTemplate,
  PermissionCatalogEntry,
} from "@/features/custom-roles/custom-roles-queries";

const inputClass =
  "rounded-md border bg-background px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring";

function ProposeSubmitButton({ disabled }: { disabled: boolean }) {
  return (
    <PendingButton disabled={disabled} pendingLabel="Submitting proposal">
      Submit for approval
    </PendingButton>
  );
}

export function CustomRoleProposalForm({
  tenantId,
  tenantSlug,
  cloneableRoles,
  permissionCatalog,
  adminCount,
}: {
  tenantId: string;
  tenantSlug: string;
  cloneableRoles: CloneableRoleTemplate[];
  permissionCatalog: PermissionCatalogEntry[] | null;
  adminCount: number | null;
}) {
  const [state, formAction] = useActionState(
    proposeCustomRole,
    initialProposeCustomRoleState,
  );
  const error = state.ok === false ? state.error : null;

  const [name, setName] = useState("");
  const [clonedFromRoleId, setClonedFromRoleId] = useState("");
  const [selectedCodes, setSelectedCodes] = useState<Set<string>>(new Set());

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
      toast.success(state.message ?? "Proposal submitted.");
      idempotencyKeyRef.current = crypto.randomUUID();
      setName("");
      setClonedFromRoleId("");
      setSelectedCodes(new Set());
    }
    if (!state.ok) {
      // Code review fix: fieldErrors only ever renders inline for `name`/
      // `permissionCodes` below - a validation failure on a hidden field
      // (tenantId, tenantSlug, clonedFromRoleId, idempotencyKey) previously
      // suppressed the toast too, leaving zero visible feedback.
      const fieldErrors = state.error.fieldErrors;
      const hasRenderedFieldError =
        !!fieldErrors &&
        ("name" in fieldErrors || "permissionCodes" in fieldErrors);
      if (!fieldErrors || !hasRenderedFieldError) {
        toast.error(state.error.message);
      }
      idempotencyKeyRef.current = crypto.randomUUID();
    }
  }, [state]);

  function applyClone(roleId: string) {
    setClonedFromRoleId(roleId);
    if (!roleId) return;
    const role = cloneableRoles.find((r) => r.id === roleId);
    if (!role) return;
    setName((current) => current || `Copy of ${role.displayName}`);
    setSelectedCodes(new Set(role.permissionCodes));
  }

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

  if (permissionCatalog === null) {
    return (
      <FeedbackMessage tone="error">
        Couldn&apos;t load the permission catalog - refresh to try again.
      </FeedbackMessage>
    );
  }

  const blocked = adminCount < 2;

  if (blocked) {
    return (
      <FeedbackMessage tone="neutral">
        This school needs a second School Administrator before a custom role can
        be proposed - every proposal requires a second administrator&apos;s
        sign-off, so at least two are needed to review each other&apos;s work.
      </FeedbackMessage>
    );
  }

  return (
    <form action={formAction} className="space-y-4">
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="tenantSlug" type="hidden" value={tenantSlug} />
      <input
        name="idempotencyKey"
        type="hidden"
        value={idempotencyKeyRef.current ?? ""}
      />
      <input name="clonedFromRoleId" type="hidden" value={clonedFromRoleId} />

      {cloneableRoles.length > 0 ? (
        <label className="grid gap-1 text-sm font-medium">
          Clone from an existing role (optional)
          <select
            className={inputClass}
            onChange={(event) => applyClone(event.target.value)}
            value={clonedFromRoleId}
          >
            <option value="">Start from scratch</option>
            {cloneableRoles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.displayName}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <label className="grid gap-1 text-sm font-medium">
        Role name
        <input
          className={inputClass}
          name="name"
          onChange={(event) => setName(event.target.value)}
          required
          value={name}
        />
        {error?.fieldErrors?.name?.[0] ? (
          <span className="text-xs text-destructive">
            {error.fieldErrors.name[0]}
          </span>
        ) : null}
      </label>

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

      <ProposeSubmitButton
        disabled={selectedCodes.size === 0 || !name.trim()}
      />
    </form>
  );
}
