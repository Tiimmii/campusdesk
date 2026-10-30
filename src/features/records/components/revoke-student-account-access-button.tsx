"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialAccountManagementActionState } from "@/features/records/account-management-action-states";
import { revokeStudentAccountAccess } from "@/features/records/account-management-actions";

export function RevokeStudentAccountAccessButton({
  tenantId,
  tenantSlug,
  studentId,
  studentName,
  hideTrigger,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  studentId: string;
  studentName: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    revokeStudentAccountAccess,
    initialAccountManagementActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Revoke access"
      confirmationPhrase={studentName}
      destructive
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, studentId }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={studentName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Revoking"
      sideEffect="Immediately blocks sign-in for this student's account. The student record and account link stay intact - only access is removed, and it can be restored later."
      successMessage={state.ok ? state.message : null}
      title="Revoke account access"
      triggerAriaLabel={`Revoke account access for ${studentName}`}
      triggerLabel="Revoke access"
    />
  );
}
