"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialStaffRecordActionState } from "@/features/records/staff-action-states";
import { deleteStaff } from "@/features/records/staff-actions";

export function DeleteStaffButton({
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
    deleteStaff,
    initialStaffRecordActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Permanently delete"
      confirmationPhrase={staffName}
      destructive
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, id }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={staffName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Deleting"
      scopeLabel="N/A - employment records have no scope dimension; role/scope access is managed separately under Role and scope."
      sideEffect="Permanently removes this staff member's employment record (job title, department, hire date). Cannot be undone - there is no trash or restore. Their tenant membership and role/scope are not affected."
      successMessage={state.ok ? state.message : null}
      title="Permanently delete this staff employment record?"
      triggerAriaLabel={`Delete ${staffName}`}
      triggerLabel="Delete"
    />
  );
}
