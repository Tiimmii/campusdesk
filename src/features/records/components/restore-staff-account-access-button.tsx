"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialAccountManagementActionState } from "@/features/records/account-management-action-states";
import { restoreStaffAccountAccess } from "@/features/records/account-management-actions";

// Inverse of RevokeStaffAccountAccessButton - not destructive, so no
// confirmationPhrase/destructive styling. Mirrors
// RestoreStudentAccountAccessButton/RestoreGuardianAccountAccessButton -
// staff was the one entity type still missing this.
export function RestoreStaffAccountAccessButton({
  tenantId,
  tenantSlug,
  membershipId,
  staffName,
  hideTrigger,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  membershipId: string;
  staffName: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    restoreStaffAccountAccess,
    initialAccountManagementActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Restore access"
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, membershipId }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={staffName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Restoring"
      sideEffect="Immediately re-enables sign-in for this staff member's account, using the same login it had before access was revoked."
      successMessage={state.ok ? state.message : null}
      title="Restore account access"
      triggerAriaLabel={`Restore account access for ${staffName}`}
      triggerLabel="Restore access"
    />
  );
}
