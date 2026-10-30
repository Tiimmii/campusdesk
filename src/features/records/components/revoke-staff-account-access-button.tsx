"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialAccountManagementActionState } from "@/features/records/account-management-action-states";
import { revokeStaffAccountAccess } from "@/features/records/account-management-actions";

export function RevokeStaffAccountAccessButton({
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
    revokeStaffAccountAccess,
    initialAccountManagementActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Revoke access"
      confirmationPhrase={staffName}
      destructive
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, membershipId }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={staffName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Revoking"
      sideEffect="Immediately blocks sign-in for this staff member's account. The membership and employment record stay intact - only access is removed, and it can be restored later."
      successMessage={state.ok ? state.message : null}
      title="Revoke account access"
      triggerAriaLabel={`Revoke account access for ${staffName}`}
      triggerLabel="Revoke access"
    />
  );
}
