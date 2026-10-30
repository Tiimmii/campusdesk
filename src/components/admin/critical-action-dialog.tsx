"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";

// Reusable "critical workflow panel" (epics.md UX-DR9): names the record,
// scope, and side effect of an irreversible/sensitive mutation before the
// actual Server Action submits. Modeled directly on the one existing
// precedent in this codebase (the tenant suspension dialog in
// platform-tenant-detail.tsx) - this component only owns the confirmation
// chrome (open state, auto-close on a fresh success transition); the caller
// still owns its own useActionState/formAction exactly as it did before this
// dialog wrapped it.
//
// s12-3: dropped the per-caller auditConsequence prop (every one of its 14
// call sites just spelled out a raw internal audit-event key, e.g.
// "Recorded as records.staff.status_changed..." - meaningless, jargon-y
// text for a school administrator) in favor of one fixed, short line baked
// in here. UX-DR9 only requires the panel communicate that an action is
// audited, not which internal event key records it.
export function CriticalActionDialog({
  triggerLabel,
  triggerAriaLabel,
  title,
  objectLabel,
  scopeLabel,
  sideEffect,
  confirmLabel,
  pendingLabel,
  formAction,
  hiddenFields,
  isPending,
  isSuccess,
  errorMessage,
  successMessage,
  hideTrigger = false,
  open: controlledOpen,
  onOpenChange: setControlledOpen,
  confirmationPhrase,
  destructive = false,
}: {
  triggerLabel: string;
  triggerAriaLabel: string;
  title: string;
  objectLabel: string;
  scopeLabel?: string;
  sideEffect: string;
  confirmLabel: string;
  pendingLabel: string;
  formAction: (formData: FormData) => void;
  hiddenFields: Record<string, string>;
  isPending: boolean;
  isSuccess: boolean;
  errorMessage?: string | null;
  successMessage?: string | null;
  // When this dialog is triggered from somewhere else (e.g. a dropdown menu
  // item), the caller owns open state and suppresses this component's own
  // trigger button - avoids nesting a self-opening trigger inside a Radix
  // DropdownMenuItem, which closes/unmounts before the nested dialog can
  // take over.
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  // When set, the confirm button stays disabled until the admin types this
  // exact string (e.g. the record's name) into a confirmation field - an
  // extra deliberate-action gate for actions with no undo (hard delete),
  // on top of the dialog itself.
  confirmationPhrase?: string;
  destructive?: boolean;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = setControlledOpen ?? setUncontrolledOpen;
  const [typedConfirmation, setTypedConfirmation] = useState("");

  // Toast + close on a fresh isPending -> settled transition only, so
  // reopening the dialog later - when isSuccess/errorMessage are still
  // stale from a prior submission - does not immediately re-fire.
  const previousPendingRef = useRef(isPending);
  useEffect(() => {
    const justSettled = previousPendingRef.current && !isPending;
    previousPendingRef.current = isPending;
    if (!justSettled) return;

    if (isSuccess) {
      toast.success(successMessage ?? "Done.");
      setOpen(false);
    } else if (errorMessage) {
      toast.error(errorMessage);
    }
  }, [isPending, isSuccess, errorMessage, successMessage, setOpen]);

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      setTypedConfirmation("");
    }
    setOpen(nextOpen);
  }

  const confirmationSatisfied =
    !confirmationPhrase || typedConfirmation === confirmationPhrase;

  return (
    <>
      {hideTrigger ? null : (
        <Button
          aria-label={triggerAriaLabel}
          onClick={() => setOpen(true)}
          size="sm"
          type="button"
          variant={destructive ? "destructive" : "outline"}
        >
          {triggerLabel}
        </Button>
      )}

      <Dialog onOpenChange={handleOpenChange} open={open}>
        <DialogContent
          onEscapeKeyDown={(event) => {
            if (isPending) event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (isPending) event.preventDefault();
          }}
          showCloseButton={!isPending}
        >
          <form action={formAction}>
            {Object.entries(hiddenFields).map(([name, value]) => (
              <input key={name} name={name} type="hidden" value={value} />
            ))}

            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
            </DialogHeader>

            <div className="space-y-2 rounded-lg border bg-muted/50 p-4 text-sm">
              <p className="font-medium">{objectLabel}</p>
              {scopeLabel ? (
                <p className="text-muted-foreground">Scope: {scopeLabel}</p>
              ) : null}
              <p className="text-muted-foreground">{sideEffect}</p>
              <p className="text-muted-foreground">
                This is recorded in the activity log.
              </p>
            </div>

            {confirmationPhrase ? (
              <label className="grid gap-1 pt-3 text-sm font-medium">
                Type &quot;{confirmationPhrase}&quot; to confirm
                <input
                  autoComplete="off"
                  className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                  onChange={(event) => setTypedConfirmation(event.target.value)}
                  value={typedConfirmation}
                />
              </label>
            ) : null}

            <DialogFooter>
              <Button
                disabled={isPending}
                onClick={() => setOpen(false)}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <PendingButton
                disabled={!confirmationSatisfied}
                pendingLabel={pendingLabel}
                variant={destructive ? "destructive" : "default"}
              >
                {confirmLabel}
              </PendingButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
