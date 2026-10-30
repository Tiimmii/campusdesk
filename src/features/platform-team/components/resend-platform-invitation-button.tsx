"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialPlatformTeamActionState } from "@/features/platform-team/platform-team-action-states";
import { resendPlatformTeamInvitation } from "@/features/platform-team/platform-team-actions";

// Live feedback: "resend invitation dosent work for platform team." The
// previous version (resend-platform-invitation-form.tsx) rendered a raw <form>
// + submit button directly inside the AdminRowActions dropdown's own
// content - every other resend/revoke/restore/remove action on this table
// (and every other records table in the app) instead uses this
// CriticalActionDialog + hideTrigger/open/onOpenChange controlled pattern,
// where the dropdown item only sets which row is targeted and the actual
// form renders in its own dialog outside the dropdown. A submit button
// nested inside Radix's dropdown content competes with the dropdown's own
// pointer/focus handling for the click - the menu can close before the
// nested form's submit ever fires, which matches "doesn't work." Mirrors
// resend-staff-invitation-button.tsx exactly.
export function ResendPlatformInvitationButton({
  membershipId,
  email,
  displayName,
  hideTrigger,
  open,
  onOpenChange,
}: {
  membershipId: string;
  email: string;
  displayName: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    resendPlatformTeamInvitation,
    initialPlatformTeamActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Resend invitation"
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ membershipId, email, displayName }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={displayName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Sending"
      sideEffect={`Sends a new account-setup invitation email to ${email}. Any earlier unclaimed invitation link stops working once this one is claimed.`}
      successMessage={state.ok ? state.message : null}
      title="Confirm resending this invitation"
      triggerAriaLabel={`Resend invitation to ${displayName}`}
      triggerLabel="Resend invitation"
    />
  );
}
