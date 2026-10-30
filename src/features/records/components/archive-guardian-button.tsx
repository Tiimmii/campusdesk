"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialGuardianRecordActionState } from "@/features/records/guardian-action-states";
import { archiveGuardian } from "@/features/records/guardian-actions";

export function ArchiveGuardianButton({
  tenantId,
  tenantSlug,
  id,
  guardianName,
  hideTrigger,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  id: string;
  guardianName: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    archiveGuardian,
    initialGuardianRecordActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Archive guardian"
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, id }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={guardianName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Archiving"
      scopeLabel="N/A - guardians are scoped through their linked students, not directly."
      sideEffect="Marks this guardian record inactive. No unarchive/restore action exists - this cannot be undone from the UI."
      successMessage={state.ok ? state.message : null}
      title="Confirm archiving this guardian record"
      triggerAriaLabel={`Archive ${guardianName}`}
      triggerLabel="Archive"
    />
  );
}
