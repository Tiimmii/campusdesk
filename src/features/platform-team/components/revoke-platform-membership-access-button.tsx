"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialPlatformTeamActionState } from "@/features/platform-team/platform-team-action-states";
import { revokePlatformMembershipAccess } from "@/features/platform-team/platform-team-actions";

export function RevokePlatformMembershipAccessButton({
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
    revokePlatformMembershipAccess,
    initialPlatformTeamActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Revoke access"
      confirmationPhrase={memberName}
      destructive
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ membershipId }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={memberName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Revoking"
      sideEffect="Immediately blocks sign-in for this Platform team member. The membership stays intact - only access is removed, and it can be restored later."
      successMessage={state.ok ? state.message : null}
      title="Revoke Platform team access"
      triggerAriaLabel={`Revoke Platform team access for ${memberName}`}
      triggerLabel="Revoke access"
    />
  );
}
