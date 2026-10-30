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
import { initialResetAccountPasswordActionState } from "@/features/records/account-management-action-states";
import type { resetStudentAccountPassword } from "@/features/records/account-management-actions";

const inputClass =
  "h-10 flex-1 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function generatePassword() {
  const alphabet =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  const bytes = new Uint32Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (n) => alphabet[n % alphabet.length]).join("");
}

// Shared between students, guardians, and staff - the action prop and the
// hidden field name are the only things that differ between entity types,
// matching resetStudentAccountPassword/resetGuardianAccountPassword/
// resetStaffAccountPassword's identical signature. Deliberately does NOT
// auto-close on success (unlike
// CriticalActionDialog) - the whole point is to show the new password
// once before the dialog goes away.
export function ResetAccountPasswordDialog({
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
  targetFieldName: "studentId" | "guardianId" | "membershipId";
  targetId: string;
  action: typeof resetStudentAccountPassword;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    action,
    initialResetAccountPasswordActionState,
  );
  const error = state.ok === false ? state.error : null;
  const [password, setPassword] = useState("");
  const previousSuccessIdRef = useRef("");
  const revealedPassword =
    state.ok && state.data.id ? state.data.password : null;

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Password reset.");
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
  }, [state]);

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      setPassword("");
      previousSuccessIdRef.current = "";
    }
    onOpenChange(nextOpen);
  }

  function copyPassword() {
    if (!revealedPassword) return;
    navigator.clipboard.writeText(revealedPassword);
    toast.success("Copied.");
  }

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent showCloseButton={!isPending}>
        {revealedPassword ? (
          <>
            <DialogHeader>
              <DialogTitle>Password reset - {targetLabel}</DialogTitle>
              <DialogDescription>
                Shown once. Copy it now and deliver it securely - AMS does not
                store this password anywhere.
              </DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-2 rounded-lg border bg-muted/50 p-3">
              <code className="flex-1 font-mono text-sm">
                {revealedPassword}
              </code>
              <Button onClick={copyPassword} size="sm" type="button">
                Copy
              </Button>
            </div>
            <DialogFooter>
              <Button onClick={() => handleOpenChange(false)} type="button">
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form action={formAction}>
            <input name="tenantId" type="hidden" value={tenantId} />
            <input name="tenantSlug" type="hidden" value={tenantSlug} />
            <input name={targetFieldName} type="hidden" value={targetId} />
            <input name="password" type="hidden" value={password} />
            <DialogHeader>
              <DialogTitle>Reset password - {targetLabel}</DialogTitle>
              <DialogDescription>
                Type a new password or generate one, then relay it to{" "}
                {targetLabel} yourself - it will only be shown once, here.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2 py-4">
              <div className="flex items-center gap-2">
                <input
                  autoComplete="off"
                  className={inputClass}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="New password"
                  value={password}
                />
                <Button
                  onClick={() => setPassword(generatePassword())}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Generate
                </Button>
              </div>
              {error?.fieldErrors?.password?.[0] ? (
                <p className="text-xs text-destructive">
                  {error.fieldErrors.password[0]}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  At least 8 characters.
                </p>
              )}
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
              <PendingButton
                disabled={password.length < 8}
                pendingLabel="Resetting"
              >
                Reset password
              </PendingButton>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
