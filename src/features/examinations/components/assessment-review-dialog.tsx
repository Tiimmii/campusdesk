"use client";

import { useActionState, useEffect, useRef } from "react";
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
import { initialExaminationActionState } from "@/features/examinations/action-states";
import { reviewAssessment } from "@/features/examinations/assessment-actions";
import type { AssessmentRow } from "@/features/examinations/assessment-list-query";

const inputClass =
  "min-h-24 rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

// The submitter's name="decision" value="..." is what lands in FormData -
// no extra client state needed to track which of the two outcomes was
// chosen. Notes stay visible (not conditionally revealed) so the "Request
// changes" field error, when it fires, has somewhere to render inline
// rather than needing to first toggle a hidden section.
export function AssessmentReviewDialog({
  tenantId,
  tenantSlug,
  assessment,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  assessment: AssessmentRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    reviewAssessment,
    initialExaminationActionState,
  );
  const error = state.ok === false ? state.error : null;
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Review decision saved.");
      onOpenChange(false);
      onMutated();
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onOpenChange, state]);

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name="id" type="hidden" value={assessment.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={assessment.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Review — {assessment.title}</DialogTitle>
            <DialogDescription>
              Approve this assessment so it can be scheduled, or request changes
              and explain what needs to be fixed.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-4">
            <label className="grid gap-1 text-sm font-medium" htmlFor="notes">
              Notes
              <textarea
                className={inputClass}
                id="notes"
                name="notes"
                placeholder="Required if requesting changes"
              />
              {error?.fieldErrors?.notes?.[0] ? (
                <span className="text-xs text-destructive">
                  {error.fieldErrors.notes[0]}
                </span>
              ) : null}
            </label>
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
              disabled={isPending}
              name="decision"
              pendingLabel="Saving"
              type="submit"
              value="changes_requested"
              variant="outline"
            >
              Request changes
            </PendingButton>
            <PendingButton
              disabled={isPending}
              name="decision"
              pendingLabel="Approving"
              type="submit"
              value="approved"
            >
              Approve
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
