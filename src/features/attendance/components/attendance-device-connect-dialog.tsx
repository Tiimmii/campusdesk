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
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { registerAttendanceDevice } from "@/features/attendance/device-actions";
import { initialRegisterAttendanceDeviceState } from "@/features/attendance/action-states";

const inputClass =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

// Task 4, Subtask 4.3 - two-phase dialog (form, then a one-time key
// reveal), mirroring AssessmentAccessCodeDialog's own established shape
// for "generate a credential, show it once, it's gone after this" (the
// same underlying property this device key shares with an access
// code/PIN - neither is ever recoverable from what's actually stored).
export function AttendanceDeviceConnectDialog({
  tenantId,
  tenantSlug,
  subjects,
  academicLevels,
  departments,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  subjects: { id: string; name: string }[];
  academicLevels: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    registerAttendanceDevice,
    initialRegisterAttendanceDeviceState,
  );
  const [copied, setCopied] = useState(false);
  const error = state.ok === false ? state.error : null;
  const revealed = state.ok && state.data.deviceKey ? state.data : null;

  const previousStateRef = useRef(state);
  useEffect(() => {
    if (state === previousStateRef.current) return;
    previousStateRef.current = state;
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
  }, [state]);

  function handleClose() {
    onOpenChange(false);
    setCopied(false);
  }

  async function copyKey() {
    if (!revealed) return;
    // Code review fix: writeText() returns a promise that can reject
    // (permission denied, insecure context, some embedded browsers) - this
    // used to mark copied=true and say "Copied." unconditionally, which
    // also unlocks the Done button, so a silent failure here meant losing
    // the only copy of an unrecoverable secret while believing it was saved.
    try {
      await navigator.clipboard.writeText(revealed.deviceKey);
      setCopied(true);
      toast.success("Copied.");
    } catch {
      toast.error(
        "Could not copy automatically - select the key above and copy it manually.",
      );
    }
  }

  return (
    <Dialog
      onOpenChange={(next) => {
        // Code review fix: Escape/overlay-click used to fire this same
        // path unconditionally, discarding the one-time key (per the
        // dialog's own warning, gone forever) even though the copy-gated
        // Done button gives the impression that can't happen. Require the
        // explicit Done button while the key is still revealed.
        if (!next && revealed) return;
        if (!next) handleClose();
        else onOpenChange(next);
      }}
      open={open}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Connect a device</DialogTitle>
          <DialogDescription>
            {revealed
              ? "Copy this key into the device's own setup now - it will not be shown again."
              : "The subject, academic level, and department you choose here are fixed for this device - they can't be changed per scan."}
          </DialogDescription>
        </DialogHeader>

        {revealed ? (
          <div className="space-y-3 py-2">
            <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 p-3">
              <code className="break-all text-sm">{revealed.deviceKey}</code>
              <Button
                onClick={copyKey}
                size="sm"
                type="button"
                variant="outline"
              >
                Copy
              </Button>
            </div>
            <FeedbackMessage tone="warning">
              This is the only time this key is shown. If it&apos;s lost, revoke
              this device and connect a new one.
            </FeedbackMessage>
          </div>
        ) : (
          <form action={formAction} className="space-y-4">
            <input name="tenantId" type="hidden" value={tenantId} />
            <input name="tenantSlug" type="hidden" value={tenantSlug} />

            {error ? (
              <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
            ) : null}

            <label className="grid gap-1 text-sm font-medium">
              Label
              <input
                className={inputClass}
                name="label"
                placeholder="e.g. Front gate scanner"
                required
              />
              {error?.fieldErrors?.label?.[0] ? (
                <span className="text-sm text-destructive">
                  {error.fieldErrors.label[0]}
                </span>
              ) : null}
            </label>

            <label className="grid gap-1 text-sm font-medium">
              Subject
              <select className={inputClass} name="subjectId" required>
                <option disabled value="">
                  Choose a subject
                </option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="grid gap-1 text-sm font-medium">
              Academic level
              <select className={inputClass} name="academicLevelId" required>
                <option disabled value="">
                  Choose a level
                </option>
                {academicLevels.map((level) => (
                  <option key={level.id} value={level.id}>
                    {level.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="grid gap-1 text-sm font-medium">
              Department (optional)
              <select className={inputClass} name="departmentId">
                <option value="">Every department</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>

            <DialogFooter>
              <Button onClick={handleClose} type="button" variant="outline">
                Cancel
              </Button>
              <PendingButton disabled={isPending} pendingLabel="Connecting">
                Connect
              </PendingButton>
            </DialogFooter>
          </form>
        )}

        {revealed ? (
          <DialogFooter>
            <Button disabled={!copied} onClick={handleClose} type="button">
              Done
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
