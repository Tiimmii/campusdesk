"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialAccountManagementActionState } from "@/features/records/account-management-action-states";
import type {
  resetGuardianAccountPassword,
  resetStaffAccountPassword,
} from "@/features/records/account-management-actions";

// Shared between guardians and staff - the action prop and the hidden
// field name are the only things that differ, mirroring
// ResetAccountPasswordDialog's original "shared across entity types"
// design. Deliberately NOT shared with students - resetStudentAccountPassword
// stays on the admin-sets-a-password-directly flow (see its own comment in
// account-management-actions.ts), so ResetAccountPasswordDialog stays
// student-only. Not destructive - auto-closes on success like
// RestoreStudentAccountAccessButton, since sending a reset link has no
// undo-worthy consequence to name.
export function SendPasswordResetLinkDialog({
  tenantId,
  tenantSlug,
  targetLabel,
  targetFieldName,
  targetId,
  action,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  targetLabel: string;
  targetFieldName: "guardianId" | "membershipId";
  targetId: string;
  action:
    | typeof resetGuardianAccountPassword
    | typeof resetStaffAccountPassword;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    action,
    initialAccountManagementActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Send reset link"
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, [targetFieldName]: targetId }}
      hideTrigger
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={targetLabel}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Sending"
      sideEffect={`Sends a password reset link to ${targetLabel}'s own login email. They set their own new password - AMS never sees or stores it.`}
      successMessage={state.ok ? state.message : null}
      title={`Send password reset link - ${targetLabel}`}
      triggerAriaLabel={`Send password reset link for ${targetLabel}`}
      triggerLabel="Send reset link"
    />
  );
}
