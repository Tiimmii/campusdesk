"use client";

import { useActionState, useEffect, useRef } from "react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import type { AdmissionsRequirementRow } from "@/features/admissions/queries";
import { initialAdmissionsRequirementActionState } from "@/features/admissions/action-states";
import { archiveAdmissionsRequirement } from "@/features/admissions/actions";

const KNOWN_ARCHIVE_FIELD_ERROR_KEYS = ["confirmation"];

export function AdmissionsRequirementArchiveDialog({
  tenantId,
  tenantSlug,
  admissionPeriodId,
  selectedPeriodTitle,
  requirement,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  admissionPeriodId: string;
  selectedPeriodTitle: string;
  requirement: AdmissionsRequirementRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    archiveAdmissionsRequirement,
    initialAdmissionsRequirementActionState,
  );

  const error = state.ok === false ? state.error : null;
  const confirmationError = error?.fieldErrors?.confirmation?.[0];
  const showTopLevelError = Boolean(error && !error.fieldErrors);
  const otherFieldErrorMessages = error?.fieldErrors
    ? Object.entries(error.fieldErrors)
        .filter(([key]) => !KNOWN_ARCHIVE_FIELD_ERROR_KEYS.includes(key))
        .flatMap(([, messages]) => messages)
    : [];

  const previousSuccessIdRef = useRef("");
  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Requirement archived.");
      onOpenChange(false);
    }
    if (!state.ok && showTopLevelError && error) {
      toast.error(error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onEscapeKeyDown={(e) => {
          if (isPending) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (isPending) e.preventDefault();
        }}
        showCloseButton={!isPending}
      >
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input
            name="admissionPeriodId"
            type="hidden"
            value={admissionPeriodId}
          />
          <input name="id" type="hidden" value={requirement.id} />

          <DialogHeader>
            <DialogTitle>Archive requirement</DialogTitle>
            <DialogDescription>
              {requirement.label} · This change affects only{" "}
              {selectedPeriodTitle}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-2 rounded-lg border bg-muted/50 p-4 text-sm">
              <p className="font-medium">What this changes</p>
              <p className="text-muted-foreground">
                This change affects only {selectedPeriodTitle}. Other admission
                periods keep their own requirement snapshots.
              </p>
              <p className="text-muted-foreground">
                This will stop requiring &ldquo;{requirement.label}&rdquo; on
                new applications; already-submitted applications are unaffected.
              </p>
              <p className="text-muted-foreground">
                Audit consequence: this change is recorded with the actor,
                tenant, and the archived requirement.
              </p>
            </div>

            {otherFieldErrorMessages.map((message) => (
              <p className="text-xs text-destructive" key={message}>
                {message}
              </p>
            ))}

            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value="confirm-admissions-requirement-archive"
              />
              I confirm this requirement should be archived.
            </label>
            {confirmationError ? (
              <p className="text-xs text-destructive">{confirmationError}</p>
            ) : null}
          </div>

          <DialogFooter>
            <Button
              disabled={isPending}
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <PendingButton pendingLabel="Archiving" variant="destructive">
              Archive requirement
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
