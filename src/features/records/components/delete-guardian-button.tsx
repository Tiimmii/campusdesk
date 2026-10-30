"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialGuardianRecordActionState } from "@/features/records/guardian-action-states";
import { deleteGuardian } from "@/features/records/guardian-actions";

export function DeleteGuardianButton({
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
    deleteGuardian,
    initialGuardianRecordActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Permanently delete"
      confirmationPhrase={guardianName}
      destructive
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, id }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={guardianName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Deleting"
      scopeLabel="N/A - guardians are scoped through their linked students, not directly."
      sideEffect="Permanently removes this guardian record and its student/prospect links. Cannot be undone - there is no trash or restore."
      successMessage={state.ok ? state.message : null}
      title="Permanently delete this guardian record?"
      triggerAriaLabel={`Delete ${guardianName}`}
      triggerLabel="Delete"
    />
  );
}
