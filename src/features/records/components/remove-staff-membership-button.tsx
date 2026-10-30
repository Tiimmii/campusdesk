"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialStaffRecordActionState } from "@/features/records/staff-action-states";
import { removeUnattachedStaffMembership } from "@/features/records/staff-actions";

export function RemoveStaffMembershipButton({
  tenantId,
  tenantSlug,
  membershipId,
  staffName,
  hideTrigger,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  membershipId: string;
  staffName: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    removeUnattachedStaffMembership,
    initialStaffRecordActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Remove staff member"
      confirmationPhrase={staffName}
      destructive
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, membershipId }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={staffName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Removing"
      scopeLabel="N/A - this membership has no employment record or scope attached yet."
      sideEffect="Permanently revokes this person's access to this school workspace and removes them from the Staff list. Only available because no employment record was ever attached - if one exists, archive and delete it first."
      successMessage={state.ok ? state.message : null}
      title="Remove this staff member?"
      triggerAriaLabel={`Remove ${staffName}`}
      triggerLabel="Remove"
    />
  );
}
