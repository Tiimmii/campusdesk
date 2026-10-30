"use client";

import { useActionState, useEffect, useRef, useState } from "react";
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
import { updateAdmissionsRequirement } from "@/features/admissions/actions";

const KNOWN_EDIT_FIELD_ERROR_KEYS = ["confirmation", "label"];

export function AdmissionsRequirementEditDialog({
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
    updateAdmissionsRequirement,
    initialAdmissionsRequirementActionState,
  );
  const [label, setLabel] = useState(requirement.label);
  const [helperText, setHelperText] = useState(requirement.helperText ?? "");
  const [isRequired, setIsRequired] = useState(requirement.isRequired);

  useEffect(() => {
    setLabel(requirement.label);
    setHelperText(requirement.helperText ?? "");
    setIsRequired(requirement.isRequired);
  }, [requirement]);

  const error = state.ok === false ? state.error : null;
  const confirmationError = error?.fieldErrors?.confirmation?.[0];
  const labelError = error?.fieldErrors?.label?.[0];
  const showTopLevelError = Boolean(error && !error.fieldErrors);
  const otherFieldErrorMessages = error?.fieldErrors
    ? Object.entries(error.fieldErrors)
        .filter(([key]) => !KNOWN_EDIT_FIELD_ERROR_KEYS.includes(key))
        .flatMap(([, messages]) => messages)
    : [];
  const isEditableContent = requirement.kind !== "field";

  const labelChanged = isEditableContent && label !== requirement.label;
  const helperTextChanged =
    isEditableContent && helperText !== (requirement.helperText ?? "");
  const isRequiredChanged = isRequired !== requirement.isRequired;
  const hasChanges = labelChanged || helperTextChanged || isRequiredChanged;

  const changeDescriptions: string[] = [];
  if (isRequiredChanged) {
    changeDescriptions.push(
      isRequired
        ? `New applicants will now need to provide "${requirement.label}" to submit an application; already-submitted applications are unaffected.`
        : `New applicants will no longer need to provide "${requirement.label}" to submit an application; already-submitted applications are unaffected.`,
    );
  }
  if (labelChanged) {
    changeDescriptions.push(
      `Label changes from "${requirement.label}" to "${label}".`,
    );
  }
  if (helperTextChanged) {
    changeDescriptions.push(
      helperText
        ? `Helper text changes to "${helperText}".`
        : "Helper text is removed.",
    );
  }

  const previousSuccessIdRef = useRef("");
  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Requirement updated.");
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
          <input name="label" type="hidden" value={label} />
          <input name="helperText" type="hidden" value={helperText} />
          <input name="isRequired" type="hidden" value={String(isRequired)} />

          <DialogHeader>
            <DialogTitle>Edit requirement</DialogTitle>
            <DialogDescription>
              {requirement.label} · This change affects only{" "}
              {selectedPeriodTitle}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            {isEditableContent ? (
              <>
                <label className="grid gap-1 text-sm font-medium">
                  Label
                  <input
                    className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                    onChange={(event) => setLabel(event.target.value)}
                    value={label}
                  />
                  {labelError ? (
                    <span className="text-xs text-destructive">
                      {labelError}
                    </span>
                  ) : null}
                </label>
                <label className="grid gap-1 text-sm font-medium">
                  Helper text (optional)
                  <input
                    className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                    onChange={(event) => setHelperText(event.target.value)}
                    value={helperText}
                  />
                </label>
              </>
            ) : null}

            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                checked={isRequired}
                className="h-4 w-4"
                onChange={(event) => setIsRequired(event.target.checked)}
                type="checkbox"
              />
              Required to submit an application
            </label>

            {hasChanges ? (
              <div className="space-y-2 rounded-lg border bg-muted/50 p-4 text-sm">
                <p className="font-medium">What this changes</p>
                <p className="text-muted-foreground">
                  This change affects only {selectedPeriodTitle}. Other
                  admission periods keep their own requirement snapshots.
                </p>
                {changeDescriptions.map((description) => (
                  <p className="text-muted-foreground" key={description}>
                    {description}
                  </p>
                ))}
                <p className="text-muted-foreground">
                  Audit consequence: this change is recorded with the actor,
                  tenant, previous value, and new value.
                </p>
              </div>
            ) : null}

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
                value="confirm-admissions-requirement-update"
              />
              I confirm this change.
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
            <PendingButton disabled={!hasChanges} pendingLabel="Saving">
              Save changes
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
