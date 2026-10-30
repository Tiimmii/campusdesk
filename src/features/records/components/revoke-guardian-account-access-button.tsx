"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialAccountManagementActionState } from "@/features/records/account-management-action-states";
import { revokeGuardianAccountAccess } from "@/features/records/account-management-actions";

export function RevokeGuardianAccountAccessButton({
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
    revokeGuardianAccountAccess,
    initialAccountManagementActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Revoke access"
      confirmationPhrase={guardianName}
      destructive
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, guardianId }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={guardianName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Revoking"
      sideEffect="Immediately blocks sign-in for this guardian's account. The guardian record and account link stay intact - only access is removed, and it can be restored later."
      successMessage={state.ok ? state.message : null}
      title="Revoke account access"
      triggerAriaLabel={`Revoke account access for ${guardianName}`}
      triggerLabel="Revoke access"
    />
  );
}
