"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialStaffRecordActionState } from "@/features/records/staff-action-states";
import { inviteStaffMember } from "@/features/records/staff-invitation-actions";

// inviteStaffMember is already idempotent - it distinguishes a first send
// from a retry (previousInvitationStatus === "not_sent") and audits them as
// MEMBERSHIP_INVITATION_SENT vs MEMBERSHIP_INVITATION_RETRIED - so resending
// just re-submits the same action with the membership's current invite
// details, no separate resend endpoint needed. See claim_staff_invitation_attempt
// (000022) for the retry-window rules this defers to server-side.
export function ResendStaffInvitationButton({
  tenantId,
  tenantSlug,
  email,
  displayName,
  roleTemplateId,
  hideTrigger,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  email: string;
  displayName: string;
  roleTemplateId: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    inviteStaffMember,
    initialStaffRecordActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Resend invitation"
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{
        tenantId,
        tenantSlug,
        email,
        displayName,
        roleTemplateId,
      }}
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
