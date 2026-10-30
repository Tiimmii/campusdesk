"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialRevokeStudentFingerprintEnrollmentState } from "@/features/attendance/action-states";
import { revokeStudentFingerprintEnrollment } from "@/features/attendance/fingerprint-enrollment-actions";

// Subtask 4.3 - mirrors RevokeAttendanceDeviceButton's own controlled-dialog
// shape. Hard delete (Scope Decision 9): re-enrollment requires a fresh
// consent capture and a fresh scan, there is no "restore" path.
export function RevokeStudentFingerprintEnrollmentButton({
  tenantId,
  tenantSlug,
  studentId,
  studentLabel,
  hideTrigger,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  studentId: string;
  studentLabel: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    revokeStudentFingerprintEnrollment,
    initialRevokeStudentFingerprintEnrollmentState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Remove enrollment"
      destructive
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, studentId }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={studentLabel}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Removing"
      sideEffect="This cannot be recovered - re-enrolling this student requires a fresh consent capture and a fresh scan."
      successMessage={state.ok ? state.message : null}
      title="Confirm removing this fingerprint enrollment"
      triggerAriaLabel={`Remove fingerprint enrollment for ${studentLabel}`}
      triggerLabel="Remove"
    />
  );
}
