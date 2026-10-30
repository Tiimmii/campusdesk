"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialAccountManagementActionState } from "@/features/records/account-management-action-states";
import { restoreStudentAccountAccess } from "@/features/records/account-management-actions";

// Inverse of RevokeStudentAccountAccessButton - not destructive, so no
// confirmationPhrase/destructive styling.
export function RestoreStudentAccountAccessButton({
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
    restoreStudentAccountAccess,
    initialAccountManagementActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Restore access"
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, studentId }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={studentName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Restoring"
      sideEffect="Immediately re-enables sign-in for this student's account, using the same login it had before access was revoked."
      successMessage={state.ok ? state.message : null}
      title="Restore account access"
      triggerAriaLabel={`Restore account access for ${studentName}`}
      triggerLabel="Restore access"
    />
  );
}
