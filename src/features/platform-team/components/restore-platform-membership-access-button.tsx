"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialPlatformTeamActionState } from "@/features/platform-team/platform-team-action-states";
import { restorePlatformMembershipAccess } from "@/features/platform-team/platform-team-actions";

// Inverse of RevokePlatformMembershipAccessButton - not destructive, so no
// confirmationPhrase/destructive styling.
export function RestorePlatformMembershipAccessButton({
  membershipId,
  memberName,
  hideTrigger,
  open,
  onOpenChange,
}: {
  membershipId: string;
  memberName: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    restorePlatformMembershipAccess,
    initialPlatformTeamActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Restore access"
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ membershipId }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={memberName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Restoring"
      sideEffect="Immediately re-enables sign-in for this Platform team member, using the same login it had before access was revoked."
      successMessage={state.ok ? state.message : null}
      title="Restore Platform team access"
      triggerAriaLabel={`Restore Platform team access for ${memberName}`}
      triggerLabel="Restore access"
    />
  );
}
