"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialAccountManagementActionState } from "@/features/records/account-management-action-states";
import { restoreGuardianAccountAccess } from "@/features/records/account-management-actions";

// Inverse of RevokeGuardianAccountAccessButton - not destructive, so no
// confirmationPhrase/destructive styling.
export function RestoreGuardianAccountAccessButton({
  tenantId,
  tenantSlug,
  guardianId,
  guardianName,
  hideTrigger,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  guardianId: string;
  guardianName: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    restoreGuardianAccountAccess,
    initialAccountManagementActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Restore access"
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, guardianId }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={guardianName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Restoring"
      sideEffect="Immediately re-enables sign-in for this guardian's account, using the same login it had before access was revoked."
      successMessage={state.ok ? state.message : null}
      title="Restore account access"
      triggerAriaLabel={`Restore account access for ${guardianName}`}
      triggerLabel="Restore access"
    />
  );
}
