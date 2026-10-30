"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialStudentRecordActionState } from "@/features/records/action-states";
import { deleteStudent } from "@/features/records/actions";

export function DeleteStudentButton({
  tenantId,
  tenantSlug,
  id,
  studentName,
  scopeLabel,
  hideTrigger,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  id: string;
  studentName: string;
  scopeLabel: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    deleteStudent,
    initialStudentRecordActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Permanently delete"
      confirmationPhrase={studentName}
      destructive
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, id }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={studentName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Deleting"
      scopeLabel={scopeLabel}
      sideEffect="Permanently removes this student record and any guardian links. Cannot be undone - there is no trash or restore. Blocked if this student has a login account - remove account access first."
      successMessage={state.ok ? state.message : null}
      title="Permanently delete this student record?"
      triggerAriaLabel={`Delete ${studentName}`}
      triggerLabel="Delete"
    />
  );
}
