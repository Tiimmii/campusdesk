"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialProspectRecordActionState } from "@/features/records/prospect-action-states";
import { deleteProspect } from "@/features/records/prospect-actions";

export function DeleteProspectButton({
  tenantId,
  tenantSlug,
  id,
  prospectName,
  hideTrigger,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  id: string;
  prospectName: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    deleteProspect,
    initialProspectRecordActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Permanently delete"
      confirmationPhrase={prospectName}
      destructive
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, id }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={prospectName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Deleting"
      scopeLabel="N/A - prospects have no scope dimension; access is governed by tenant-wide records.prospect permissions only."
      sideEffect="Permanently removes this prospect record and its guardian links. Cannot be undone - there is no trash or restore."
      successMessage={state.ok ? state.message : null}
      title="Permanently delete this prospect record?"
      triggerAriaLabel={`Delete ${prospectName}`}
      triggerLabel="Delete"
    />
  );
}
