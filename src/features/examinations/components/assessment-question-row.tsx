"use client";

import { useActionState, useEffect, useRef } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { PendingButton } from "@/components/ui/pending-button";
import { initialExaminationActionState } from "@/features/examinations/action-states";
import { removeAssessmentQuestion } from "@/features/examinations/assessment-actions";
import type { AssessmentQuestionRow as AssessmentQuestionRowType } from "@/features/examinations/assessment-question-list-query";

const TYPE_LABELS: Record<AssessmentQuestionRowType["questionType"], string> = {
  single_choice: "Single choice",
  multiple_choice: "Multiple choice",
  true_false: "True / False",
  short_answer: "Short answer",
};

const DIFFICULTY_LABELS: Record<
  NonNullable<AssessmentQuestionRowType["questionDifficulty"]>,
  string
> = {
  easy: "Easy",
  medium: "Medium",
  hard: "Hard",
};

// Remove has no confirmation ceremony (Resolved Decision 14 in the story) -
// each row owns its own remove Server Action state directly, matching the
// no-checkbox-dialog precedent instead of routing through a modal.
export function AssessmentQuestionRow({
  tenantId,
  tenantSlug,
  row,
  canManage,
  mediaUrl,
  onMutated,
  onEdit,
}: {
  tenantId: string;
  tenantSlug: string;
  row: AssessmentQuestionRowType;
  canManage: boolean;
  mediaUrl?: string;
  onMutated: () => void;
  onEdit: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    removeAssessmentQuestion,
    initialExaminationActionState,
  );
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Question removed.");
      onMutated();
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const points = row.pointsOverride ?? row.questionPoints;

  return (
    <li className="rounded-lg border p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-3">
          {mediaUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              alt=""
              className="h-14 w-14 shrink-0 rounded-md border bg-muted/30 object-cover"
              src={mediaUrl}
            />
          ) : null}
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Badge variant="outline">#{row.sequence}</Badge>
              <Badge variant="outline">{TYPE_LABELS[row.questionType]}</Badge>
              {row.questionDifficulty ? (
                <Badge variant="outline">
                  {DIFFICULTY_LABELS[row.questionDifficulty]}
                </Badge>
              ) : null}
              <span className="text-xs text-muted-foreground">
                {points} pt{points === 1 ? "" : "s"}
                {row.pointsOverride !== null ? " (override)" : ""}
              </span>
            </div>
            <p className="text-sm">{row.questionPrompt}</p>
          </div>
        </div>
        {canManage ? (
          <div className="flex shrink-0 gap-2">
            <button
              className="text-xs font-medium underline-offset-4 hover:underline"
              onClick={onEdit}
              type="button"
            >
              Edit
            </button>
            <form action={formAction}>
              <input name="tenantId" type="hidden" value={tenantId} />
              <input name="tenantSlug" type="hidden" value={tenantSlug} />
              <input name="id" type="hidden" value={row.id} />
              <input
                name="expectedUpdatedAt"
                type="hidden"
                value={row.updatedAt}
              />
              <PendingButton
                disabled={isPending}
                pendingLabel="Removing"
                size="sm"
                type="submit"
                variant="ghost"
              >
                Remove
              </PendingButton>
            </form>
          </div>
        ) : null}
      </div>
    </li>
  );
}
