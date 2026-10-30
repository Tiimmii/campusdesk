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
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { initialAdmissionPeriodActionState } from "@/features/admissions/action-states";
import { deleteAdmissionPeriod } from "@/features/admissions/period-actions";
import {
  admissionPeriodRemovalImpactTotal,
  fetchAdmissionPeriodRemovalImpact,
  type AdmissionPeriodRemovalImpact,
} from "@/features/admissions/period-removal-impact-query";
import type { AdmissionPeriodRow } from "@/features/admissions/period-selection";

const impactLabel: Record<keyof AdmissionPeriodRemovalImpact, string> = {
  prospectCount: "applicant",
  answerCount: "submitted answer",
  requirementCount: "requirement",
  assessmentCount: "assessment",
  conversionCount: "conversion",
};

function plural(count: number, label: string) {
  return `${count} ${label}${count === 1 ? "" : "s"}`;
}

export function AdmissionPeriodDeleteDialog({
  tenantId,
  tenantSlug,
  period,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  period: AdmissionPeriodRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    deleteAdmissionPeriod,
    initialAdmissionPeriodActionState,
  );
  const error = state.ok === false ? state.error : null;
  const previousSuccessIdRef = useRef("");

  const [impact, setImpact] = useState<AdmissionPeriodRemovalImpact | null>(
    null,
  );
  const [impactFailed, setImpactFailed] = useState(false);
  const [confirmationTitle, setConfirmationTitle] = useState("");

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setImpact(null);
    setImpactFailed(false);
    setConfirmationTitle("");
    fetchAdmissionPeriodRemovalImpact(
      createBrowserSupabaseClient(),
      tenantId,
      tenantSlug,
      period.id,
    )
      .then((value) => {
        if (!cancelled) setImpact(value);
      })
      .catch(() => {
        if (!cancelled) setImpactFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, tenantId, tenantSlug, period.id]);

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Admission period deleted.");
      onOpenChange(false);
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
  }, [onOpenChange, state]);

  const total = impact ? admissionPeriodRemovalImpactTotal(impact) : null;
  const requiresTypedConfirmation = total !== null && total > 0;
  const titleMatches = confirmationTitle.trim() === period.title;
  const canSubmit =
    impact !== null &&
    !impactFailed &&
    (!requiresTypedConfirmation || titleMatches);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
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
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name="id" type="hidden" value={period.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={period.updatedAt}
          />
          {requiresTypedConfirmation ? (
            <input
              name="confirmationTitle"
              type="hidden"
              value={confirmationTitle}
            />
          ) : null}

          <DialogHeader>
            <DialogTitle>Delete admission period</DialogTitle>
            <DialogDescription>
              This permanently removes the period record and cannot be undone.
              Close/archive is the safe path for almost every case — only use
              this for a period that should never have existed.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4 text-sm">
            <div className="rounded-lg border bg-muted/50 p-4">
              <p className="font-medium">{period.title}</p>
              {impactFailed ? (
                <p className="mt-1 text-destructive">
                  The related-record impact could not be loaded. Try again
                  before deleting.
                </p>
              ) : impact === null ? (
                <p className="mt-1 text-muted-foreground">
                  Checking related records…
                </p>
              ) : total === 0 ? (
                <p className="mt-1 text-muted-foreground">
                  No applicants, answers, requirements, assessments, or
                  conversions are linked to this period.
                </p>
              ) : (
                <div className="mt-1 space-y-2 text-muted-foreground">
                  <p>This period has related records:</p>
                  <ul className="list-disc space-y-1 pl-5">
                    {(
                      Object.keys(impactLabel) as Array<
                        keyof AdmissionPeriodRemovalImpact
                      >
                    )
                      .filter((key) => impact[key] > 0)
                      .map((key) => (
                        <li key={key}>
                          {plural(impact[key], impactLabel[key])}
                        </li>
                      ))}
                  </ul>
                  <p>
                    Requirements will be deleted with this period. Applicants,
                    submitted answers, assessments, and conversions are
                    preserved but will no longer be linked to this period.
                  </p>
                </div>
              )}
            </div>

            {requiresTypedConfirmation ? (
              <label className="grid gap-1 font-medium">
                Type the period&apos;s exact title to confirm:{" "}
                <span className="font-normal text-muted-foreground">
                  {period.title}
                </span>
                <input
                  className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                  onChange={(event) => setConfirmationTitle(event.target.value)}
                  value={confirmationTitle}
                />
                {error?.fieldErrors?.confirmationTitle?.[0] ? (
                  <p className="text-xs text-destructive">
                    {error.fieldErrors.confirmationTitle[0]}
                  </p>
                ) : null}
              </label>
            ) : null}

            <label className="flex items-start gap-2 font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value="confirm-admission-period-delete"
              />
              I understand this permanently deletes the period and cannot be
              undone.
            </label>
            {error?.fieldErrors?.confirmation?.[0] ? (
              <p className="text-xs text-destructive">
                {error.fieldErrors.confirmation[0]}
              </p>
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
            <PendingButton
              disabled={!canSubmit}
              pendingLabel="Deleting"
              variant="destructive"
            >
              Delete period
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
