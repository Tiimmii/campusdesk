"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialStudentRecordActionState } from "@/features/records/action-states";
import { archiveStudent } from "@/features/records/actions";

export function ArchiveStudentButton({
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
    archiveStudent,
    initialStudentRecordActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Archive student"
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, id }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={studentName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Archiving"
      scopeLabel={scopeLabel}
      sideEffect="Marks this student inactive. No unarchive/restore action exists - this cannot be undone from the UI."
      successMessage={state.ok ? state.message : null}
      title="Confirm archiving this student record"
      triggerAriaLabel={`Archive ${studentName}`}
      triggerLabel="Archive"
    />
  );
}
