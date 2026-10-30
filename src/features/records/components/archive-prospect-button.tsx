"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialProspectRecordActionState } from "@/features/records/prospect-action-states";
import { archiveProspect } from "@/features/records/prospect-actions";

export function ArchiveProspectButton({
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
    archiveProspect,
    initialProspectRecordActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Archive prospect"
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, id }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={prospectName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Archiving"
      scopeLabel="N/A - prospects have no scope dimension; access is governed by tenant-wide records.prospect permissions only."
      sideEffect="Marks this prospect record inactive. No unarchive/restore action exists - this cannot be undone from the UI."
      successMessage={state.ok ? state.message : null}
      title="Confirm archiving this prospect record"
      triggerAriaLabel={`Archive ${prospectName}`}
      triggerLabel="Archive"
    />
  );
}
