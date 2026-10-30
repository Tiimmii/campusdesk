"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialRotateStudentQrTokenActionState } from "@/features/records/action-states";
import { rotateStudentQrToken } from "@/features/records/id-card-actions";

// AC2 - regenerating a student's QR code. Mirrors ArchiveStudentButton's
// exact controlled-dialog shape (row-level mutation confirmed via the same
// CriticalActionDialog pattern every other row action in this table uses).
export function RotateStudentQrTokenButton({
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
    rotateStudentQrToken,
    initialRotateStudentQrTokenActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Regenerate QR code"
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, studentId }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={studentName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Regenerating"
      sideEffect={`Invalidates ${studentName}'s current QR code immediately - any existing printed card stops working. A new code is issued right away; print a replacement card afterward.`}
      successMessage={state.ok ? state.message : null}
      title="Confirm regenerating this QR code"
      triggerAriaLabel={`Regenerate QR code for ${studentName}`}
      triggerLabel="Regenerate QR code"
    />
  );
}
