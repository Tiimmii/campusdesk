"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialAccountManagementActionState } from "@/features/records/account-management-action-states";
import { removeGuardianAccount } from "@/features/records/account-management-actions";

// Full removal, not revocation - see RevokeGuardianAccountAccessButton for
// the "keep the link, just disable it" alternative. Only reachable when the
// tenant's parent account policy is 'optional' (server-enforced too).
export function RemoveGuardianAccountButton({
  tenantId,
  tenantSlug,
  guardianId,
  guardianName,
  hideTrigger,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  guardianId: string;
  guardianName: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    removeGuardianAccount,
    initialAccountManagementActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Remove account"
      confirmationPhrase={guardianName}
      destructive
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, guardianId }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={guardianName}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Removing"
      sideEffect="Permanently deletes this guardian's login - email, password, and the account link. The guardian record itself is not affected, and a new account can be created for them again later if needed."
      successMessage={state.ok ? state.message : null}
      title="Remove account"
      triggerAriaLabel={`Remove account for ${guardianName}`}
      triggerLabel="Remove account"
    />
  );
}
