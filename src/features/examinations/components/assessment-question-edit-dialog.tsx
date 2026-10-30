"use client";

import { useActionState, useEffect, useRef } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PendingButton } from "@/components/ui/pending-button";
import { initialExaminationActionState } from "@/features/examinations/action-states";
import { updateAssessmentQuestion } from "@/features/examinations/assessment-actions";
import type { AssessmentQuestionRow } from "@/features/examinations/assessment-question-list-query";

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

export function AssessmentQuestionEditDialog({
  tenantId,
  tenantSlug,
  assessmentQuestion,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  assessmentQuestion: AssessmentQuestionRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    updateAssessmentQuestion,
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
      toast.success(state.message ?? "Question updated.");
      onOpenChange(false);
      onMutated();
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onOpenChange, state]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name="id" type="hidden" value={assessmentQuestion.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={assessmentQuestion.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Edit question position</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="rounded-lg border bg-muted/50 p-4 text-sm">
              {assessmentQuestion.questionPrompt}
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="grid gap-1 text-sm font-medium">
                Position
                <input
                  className={inputClass}
                  defaultValue={assessmentQuestion.sequence}
                  min={1}
                  name="sequence"
                  required
                  type="number"
                />
                {error?.fieldErrors?.sequence?.[0] ? (
                  <span className="text-xs text-destructive">
                    {error.fieldErrors.sequence[0]}
                  </span>
                ) : null}
              </label>
              <label className="grid gap-1 text-sm font-medium">
                Points
                <input
                  className={inputClass}
                  defaultValue={assessmentQuestion.pointsOverride ?? ""}
                  min={0}
                  name="pointsOverride"
                  placeholder="e.g. 5"
                  required
                  step="any"
                  type="number"
                />
                {error?.fieldErrors?.pointsOverride?.[0] ? (
                  <span className="text-xs text-destructive">
                    {error.fieldErrors.pointsOverride[0]}
                  </span>
                ) : null}
              </label>
            </div>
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
            <PendingButton pendingLabel="Saving">Save changes</PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
