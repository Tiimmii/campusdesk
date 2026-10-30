"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialAccountManagementActionState } from "@/features/records/account-management-action-states";
import { resendGuardianAccountInvitation } from "@/features/records/account-management-actions";

// resendGuardianAccountInvitation reuses deliverAndAuditGuardianAccount
// (guardian-actions.ts), the same idempotent delivery path createGuardian/
// updateGuardian already use. Mirrors ResendStudentInvitationButton's
// exact shape.
export function ResendGuardianInvitationButton({
  tenantId,
  tenantSlug,
  guardianId,
  email,
  displayName,
  hideTrigger,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  guardianId: string;
  email: string;
  displayName: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    resendGuardianAccountInvitation,
    initialAccountManagementActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Resend invitation"
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{
        tenantId,
        tenantSlug,
        guardianId,
        email,
        displayName,
      }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={displayName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Sending"
      sideEffect={`Sends a new account-setup invitation email to ${email}. Any earlier unclaimed invitation link stops working once this one is claimed.`}
      successMessage={state.ok ? state.message : null}
      title="Confirm resending this invitation"
      triggerAriaLabel={`Resend invitation to ${displayName}`}
      triggerLabel="Resend invitation"
    />
  );
}
