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
import {
  ADMISSIONS_REQUIREMENT_FIELD_KEY_LABELS,
  ADMISSIONS_REQUIREMENT_FIELD_KEY_VALUES,
  type AdmissionsRequirementFieldKey,
} from "@/features/admissions/constants";
import { initialAdmissionsRequirementActionState } from "@/features/admissions/action-states";
import { createAdmissionsRequirement } from "@/features/admissions/actions";

type Kind = "field" | "document" | "question";

function impactSummary(kind: Kind, label: string, isRequired: boolean): string {
  const action =
    kind === "field" ? "provide" : kind === "document" ? "upload" : "answer";
  const lowerLabel = label.charAt(0).toLowerCase() + label.slice(1);
  const object = kind === "field" ? lowerLabel : `"${label}"`;
  if (!isRequired) {
    return `New applicants may optionally ${action} ${object}; it will not block submission.`;
  }
  return `New applicants will need to ${action} ${object} to submit an application.`;
}

const KNOWN_CREATE_FIELD_ERROR_KEYS = ["confirmation", "label", "fieldKey"];

export function AdmissionsRequirementCreateDialog({
  tenantId,
  tenantSlug,
  admissionPeriodId,
  selectedPeriodTitle,
  availableFieldKeys,
}: {
  tenantId: string;
  tenantSlug: string;
  admissionPeriodId: string;
  selectedPeriodTitle: string;
  availableFieldKeys: AdmissionsRequirementFieldKey[];
}) {
  const [state, formAction, isPending] = useActionState(
    createAdmissionsRequirement,
    initialAdmissionsRequirementActionState,
  );
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [kind, setKind] = useState<Kind>(
    availableFieldKeys.length > 0 ? "field" : "document",
  );
  const [fieldKey, setFieldKey] = useState<AdmissionsRequirementFieldKey | "">(
    availableFieldKeys[0] ?? "",
  );
  const [label, setLabel] = useState("");
  const [helperText, setHelperText] = useState("");
  const [isRequired, setIsRequired] = useState(true);

  const error = state.ok === false ? state.error : null;
  const confirmationError = error?.fieldErrors?.confirmation?.[0];
  const showTopLevelError = Boolean(error && !error.fieldErrors);
  // Any fieldErrors key without its own dedicated inline slot above still
  // needs to be shown somewhere - falling through silently (no toast, since
  // fieldErrors is present, and no inline text) is a real, previously-real
  // failure mode for e.g. a stale id or an unexpected key.
  const otherFieldErrorMessages = error?.fieldErrors
    ? Object.entries(error.fieldErrors)
        .filter(([key]) => !KNOWN_CREATE_FIELD_ERROR_KEYS.includes(key))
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
      toast.success(state.message ?? "Requirement added.");
      setIsDialogOpen(false);
      setLabel("");
      setHelperText("");
      setIsRequired(true);
    }
    if (!state.ok && showTopLevelError && error) {
      toast.error(error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const effectiveLabel =
    kind === "field"
      ? (fieldKey && ADMISSIONS_REQUIREMENT_FIELD_KEY_LABELS[fieldKey]) || ""
      : label;

  const canSubmit =
    kind === "field" ? Boolean(fieldKey) : label.trim().length >= 2;

  return (
    <>
      <Button onClick={() => setIsDialogOpen(true)} type="button">
        Add requirement
      </Button>

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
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
            <input name="kind" type="hidden" value={kind} />
            <input name="isRequired" type="hidden" value={String(isRequired)} />
            {kind === "field" ? (
              <input name="fieldKey" type="hidden" value={fieldKey} />
            ) : (
              <>
                <input name="label" type="hidden" value={label} />
                <input name="helperText" type="hidden" value={helperText} />
              </>
            )}

            <DialogHeader>
              <DialogTitle>Add admissions requirement</DialogTitle>
              <DialogDescription>
                This change affects only {selectedPeriodTitle}.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4">
              <label className="grid gap-1 text-sm font-medium">
                Requirement type
                <select
                  className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                  onChange={(event) => setKind(event.target.value as Kind)}
                  value={kind}
                >
                  {availableFieldKeys.length > 0 ? (
                    <option value="field">Applicant field</option>
                  ) : null}
                  <option value="document">Document upload</option>
                  <option value="question">Free-text question</option>
                </select>
              </label>

              {kind === "field" ? (
                <label className="grid gap-1 text-sm font-medium">
                  Field
                  <select
                    className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                    onChange={(event) =>
                      setFieldKey(
                        event.target.value as AdmissionsRequirementFieldKey,
                      )
                    }
                    value={fieldKey}
                  >
                    <option value="">Choose a field</option>
                    {availableFieldKeys.map((key) => (
                      <option key={key} value={key}>
                        {ADMISSIONS_REQUIREMENT_FIELD_KEY_LABELS[key]}
                      </option>
                    ))}
                  </select>
                  {ADMISSIONS_REQUIREMENT_FIELD_KEY_VALUES.length ===
                  availableFieldKeys.length ? null : (
                    <span className="text-xs text-muted-foreground">
                      Fields already required for this tenant are not listed
                      again.
                    </span>
                  )}
                  {error?.fieldErrors?.fieldKey?.[0] ? (
                    <span className="text-xs text-destructive">
                      {error.fieldErrors.fieldKey[0]}
                    </span>
                  ) : null}
                </label>
              ) : (
                <>
                  <label className="grid gap-1 text-sm font-medium">
                    {kind === "document" ? "Document name" : "Question"}
                    <input
                      className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                      onChange={(event) => setLabel(event.target.value)}
                      placeholder={
                        kind === "document"
                          ? "e.g. O'Level results"
                          : "e.g. Why do you want to attend this school?"
                      }
                      value={label}
                    />
                    {error?.fieldErrors?.label?.[0] ? (
                      <span className="text-xs text-destructive">
                        {error.fieldErrors.label[0]}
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
              )}

              <label className="flex items-center gap-2 text-sm font-medium">
                <input
                  checked={isRequired}
                  className="h-4 w-4"
                  onChange={(event) => setIsRequired(event.target.checked)}
                  type="checkbox"
                />
                Required to submit an application
              </label>

              {effectiveLabel ? (
                <div className="space-y-2 rounded-lg border bg-muted/50 p-4 text-sm">
                  <p className="font-medium">What this changes</p>
                  <p className="text-muted-foreground">
                    This change affects only {selectedPeriodTitle}. Other
                    admission periods keep their own requirement snapshots.
                  </p>
                  <p className="text-muted-foreground">
                    {impactSummary(kind, effectiveLabel, isRequired)}
                  </p>
                  <p className="text-muted-foreground">
                    Audit consequence: this change is recorded with the actor,
                    tenant, and the new requirement&apos;s details.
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
                  value="confirm-admissions-requirement-create"
                />
                I confirm this requirement should be added.
              </label>
              {confirmationError ? (
                <p className="text-xs text-destructive">{confirmationError}</p>
              ) : null}
            </div>

            <DialogFooter>
              <Button
                disabled={isPending}
                onClick={() => setIsDialogOpen(false)}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <PendingButton disabled={!canSubmit} pendingLabel="Adding">
                Add requirement
              </PendingButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
