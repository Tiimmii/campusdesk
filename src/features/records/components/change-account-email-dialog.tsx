"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PendingButton } from "@/components/ui/pending-button";
import { initialAccountManagementActionState } from "@/features/records/account-management-action-states";
import type { changeStudentAccountEmail } from "@/features/records/account-management-actions";

const inputClass =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

// Shared between students and staff - see ResetAccountPasswordDialog's own
// header comment for why this is reasonable (pure UI chrome, no security
// logic) despite the RPC/Server Action layer beneath staying split per
// entity type.
export function ChangeAccountEmailDialog({
  tenantId,
  tenantSlug,
  targetLabel,
  targetFieldName,
  targetId,
  currentEmail,
  action,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  targetLabel: string;
  targetFieldName: "studentId" | "guardianId" | "membershipId";
  targetId: string;
  currentEmail: string | null;
  action: typeof changeStudentAccountEmail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    action,
    initialAccountManagementActionState,
  );
  const error = state.ok === false ? state.error : null;
  const [email, setEmail] = useState(currentEmail ?? "");
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Email changed.");
      onOpenChange(false);
      onMutated();
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      setEmail(currentEmail ?? "");
    }
    onOpenChange(nextOpen);
  }

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name={targetFieldName} type="hidden" value={targetId} />
          <DialogHeader>
            <DialogTitle>Change login email - {targetLabel}</DialogTitle>
            <DialogDescription>
              Sets the new email directly - no confirmation email is sent to
              either address.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-4">
            <label className="grid gap-1 text-sm font-medium" htmlFor="email">
              New login email
              <input
                autoComplete="off"
                className={inputClass}
                id="email"
                name="email"
                onChange={(event) => setEmail(event.target.value)}
                type="email"
                value={email}
              />
            </label>
            {error?.fieldErrors?.email?.[0] ? (
              <p className="text-xs text-destructive">
                {error.fieldErrors.email[0]}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              disabled={isPending}
              onClick={() => handleOpenChange(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <PendingButton disabled={!email} pendingLabel="Saving">
              Change email
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
