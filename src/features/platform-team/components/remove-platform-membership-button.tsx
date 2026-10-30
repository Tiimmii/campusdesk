"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialPlatformTeamActionState } from "@/features/platform-team/platform-team-action-states";
import { removePlatformMembership } from "@/features/platform-team/platform-team-actions";

export function RemovePlatformMembershipButton({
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
    removePlatformMembership,
    initialPlatformTeamActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Remove team member"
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
      pendingLabel="Removing"
      sideEffect="Permanently removes this person's Platform platform membership. They will need a new invitation to regain platform access."
      successMessage={state.ok ? state.message : null}
      title="Remove Platform team member"
      triggerAriaLabel={`Remove Platform team member ${memberName}`}
      triggerLabel="Remove"
    />
  );
}
