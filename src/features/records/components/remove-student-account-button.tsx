"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialAccountManagementActionState } from "@/features/records/account-management-action-states";
import { removeStudentAccount } from "@/features/records/account-management-actions";

// Full removal, not revocation - see RevokeStudentAccountAccessButton for
// the "keep the link, just disable it" alternative. This one permanently
// deletes the login (auth.users + user_profiles + student_accounts); the
// student record itself is never touched. Only reachable when the
// tenant's student account policy is 'optional' (server-enforced too).
export function RemoveStudentAccountButton({
  tenantId,
  tenantSlug,
  studentId,
  studentName,
  hideTrigger,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  studentId: string;
  studentName: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    removeStudentAccount,
    initialAccountManagementActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Remove account"
      confirmationPhrase={studentName}
      destructive
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, studentId }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={studentName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Removing"
      sideEffect="Permanently deletes this student's login - email, password, and the account link. The student record itself is not affected, and a new account can be created for them again later if needed."
      successMessage={state.ok ? state.message : null}
      title="Remove account"
      triggerAriaLabel={`Remove account for ${studentName}`}
      triggerLabel="Remove account"
    />
  );
}
