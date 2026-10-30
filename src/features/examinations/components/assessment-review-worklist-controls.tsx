"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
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
import { initialExaminationActionState } from "@/features/examinations/action-states";
import { reviewAssessment } from "@/features/examinations/assessment-actions";

const inputClass =
  "min-h-24 rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

// Story 12.5 (Approvals worklist): a dedicated inline reviewer for this
// page, not a reuse of AssessmentReviewDialog (assessment-review-
// dialog.tsx) - that dialog's own toast fires via useEffect on returned
// action state, and on THIS page (pending-only) a successful review
// removes the row from view exactly like CustomRoleResolutionControls'
// own pre-fix bug (see that component's own code review note) - the same
// direct-call-plus-synchronous-toast pattern is used here instead.
// reviewAssessment's own revalidatePath only targets /examinations/
// assessments, not this page, so a successful review also calls
// router.refresh() to pick up the change here.
export function AssessmentReviewWorklistControls({
  tenantId,
  tenantSlug,
  assessmentId,
  assessmentTitle,
  expectedUpdatedAt,
}: {
  tenantId: string;
  tenantSlug: string;
  assessmentId: string;
  assessmentTitle: string;
  expectedUpdatedAt: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<{
    message: string;
    fieldErrors?: Record<string, string[]>;
  } | null>(null);
  const [openDialog, setOpenDialog] = useState<
    "approved" | "changes_requested" | null
  >(null);
  const [isPending, setIsPending] = useState(false);

  async function handleSubmit(formData: FormData) {
    setIsPending(true);
    const result = await reviewAssessment(
      initialExaminationActionState,
      formData,
    );
    setIsPending(false);
    if (result.ok) {
      toast.success(result.message ?? "Review decision saved.");
      setOpenDialog(null);
      router.refresh();
    } else {
      setError(result.error);
      if (!result.error.fieldErrors) {
        toast.error(result.error.message);
      }
    }
  }

  return (
    <div className="flex items-center gap-2">
      <Button
        onClick={() => {
          setError(null);
          setOpenDialog("changes_requested");
        }}
        size="sm"
        type="button"
        variant="outline"
      >
        Request changes
      </Button>
      <Button
        onClick={() => {
          setError(null);
          setOpenDialog("approved");
        }}
        size="sm"
        type="button"
      >
        Approve
      </Button>

      <Dialog
        onOpenChange={(open) => !open && setOpenDialog(null)}
        open={openDialog !== null}
      >
        <DialogContent showCloseButton={!isPending}>
          <form action={handleSubmit}>
            <input name="tenantId" type="hidden" value={tenantId} />
            <input name="tenantSlug" type="hidden" value={tenantSlug} />
            <input name="id" type="hidden" value={assessmentId} />
            <input
              name="expectedUpdatedAt"
              type="hidden"
              value={expectedUpdatedAt}
            />
            <input name="decision" type="hidden" value={openDialog ?? ""} />

            <DialogHeader>
              <DialogTitle>
                {openDialog === "approved"
                  ? "Approve this assessment?"
                  : "Request changes?"}
              </DialogTitle>
              <DialogDescription>
                {assessmentTitle}.{" "}
                {openDialog === "approved"
                  ? "It can then be scheduled and taken by participants."
                  : "Explain what needs to be fixed before it can be approved."}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-2 py-4">
              <label className="grid gap-1 text-sm font-medium" htmlFor="notes">
                Notes
                <textarea
                  className={inputClass}
                  id="notes"
                  name="notes"
                  placeholder={
                    openDialog === "changes_requested" ? "Required" : "Optional"
                  }
                />
                {error?.fieldErrors?.notes?.[0] ? (
                  <span className="text-xs text-destructive">
                    {error.fieldErrors.notes[0]}
                  </span>
                ) : null}
              </label>
            </div>

            {error && !error.fieldErrors ? (
              <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
            ) : null}

            <DialogFooter>
              <Button
                disabled={isPending}
                onClick={() => setOpenDialog(null)}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <PendingButton
                pendingLabel={
                  openDialog === "approved" ? "Approving" : "Saving"
                }
                variant={
                  openDialog === "changes_requested" ? "outline" : "default"
                }
              >
                {openDialog === "approved"
                  ? "Confirm approval"
                  : "Confirm request"}
              </PendingButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
