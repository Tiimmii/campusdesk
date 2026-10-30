"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialAccountManagementActionState } from "@/features/records/account-management-action-states";
import { resendStudentAccountInvitation } from "@/features/records/account-management-actions";

// resendStudentAccountInvitation reuses deliverAndAuditStudentAccount
// (actions.ts), the same idempotent delivery path createStudent/
// updateStudent already use - so resending just re-submits the same
// action with the account's current invite details, no separate resend
// endpoint needed. Mirrors ResendStaffInvitationButton's exact shape.
export function ResendStudentInvitationButton({
  tenantId,
  tenantSlug,
  studentId,
  email,
  displayName,
  hideTrigger,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  studentId: string;
  email: string;
  displayName: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    resendStudentAccountInvitation,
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
        studentId,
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
