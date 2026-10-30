"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialStaffRecordActionState } from "@/features/records/staff-action-states";
import { archiveStaff } from "@/features/records/staff-actions";

export function ArchiveStaffButton({
  tenantId,
  tenantSlug,
  id,
  staffName,
  hideTrigger,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  id: string;
  staffName: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    archiveStaff,
    initialStaffRecordActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Mark terminated"
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, id }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={staffName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Saving"
      scopeLabel="N/A - employment records have no scope dimension; role/scope access is managed separately under Role and scope."
      sideEffect="Marks this staff member's employment record terminated. No unarchive/restore action exists - this cannot be undone from the UI."
      successMessage={state.ok ? state.message : null}
      title="Confirm marking this staff member terminated"
      triggerAriaLabel={`Mark ${staffName} terminated`}
      triggerLabel="Mark terminated"
    />
  );
}
