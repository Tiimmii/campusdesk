"use client";

import { useEffect, useState } from "react";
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
import { publishAssessmentResults } from "@/features/examinations/assessment-publication-actions";
import { listAssessmentSubmissionsForGrading } from "@/features/examinations/assessment-grading-actions";
import type { AssessmentRow } from "@/features/examinations/assessment-list-query";

// AC1 requires a pre-flight-checks + explicit confirm step (the prior-art
// "review before broadcast" UX, not a bare toggle) - reuses
// listAssessmentSubmissionsForGrading (7.4) directly for the submission/
// graded counts rather than adding a second RPC just to preview them.
export function AssessmentPublishDialog({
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
  const [loading, setLoading] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [submittedCount, setSubmittedCount] = useState(0);
  const [gradedCount, setGradedCount] = useState(0);
  const [fetchError, setFetchError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    // Code review fix: guards against a stale response overwriting state
    // if the dialog is closed and reopened for a different assessment
    // before the first request resolves.
    let cancelled = false;
    setLoading(true);
    setFetchError(null);
    listAssessmentSubmissionsForGrading(tenantId, tenantSlug, assessment.id)
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setSubmittedCount(result.data.submissions.length);
          setGradedCount(
            result.data.submissions.filter(
              (submission) => submission.gradingStatus === "graded",
            ).length,
          );
        } else {
          // Code review fix: previously a failed lookup silently left
          // counts at 0, showing the misleading "no submissions" message
          // instead of the actual error.
          setFetchError(result.error.message);
        }
        setLoading(false);
      })
      .catch(() => {
        // Code review fix: previously had no .catch() at all - a network
        // failure left the dialog stuck on "Checking grading status…"
        // forever with loading never reset.
        if (cancelled) return;
        setFetchError("Could not check grading status. Try again.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, tenantId, tenantSlug, assessment.id]);

  async function handlePublish() {
    setPublishing(true);
    const result = await publishAssessmentResults(
      tenantId,
      tenantSlug,
      assessment.id,
    );
    setPublishing(false);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    toast.success(result.message ?? "Results published.");
    onOpenChange(false);
    onMutated();
  }

  const allGraded =
    !loading &&
    !fetchError &&
    submittedCount > 0 &&
    gradedCount === submittedCount;

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent showCloseButton={!publishing}>
        <DialogHeader>
          <DialogTitle>Publish results — {assessment.title}</DialogTitle>
          <DialogDescription>
            Publishing makes every student&rsquo;s own result visible to them
            immediately. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 py-2 text-sm">
          {loading ? (
            <p className="text-muted-foreground">Checking grading status…</p>
          ) : fetchError ? (
            <p className="text-destructive">{fetchError}</p>
          ) : submittedCount === 0 ? (
            <p className="text-destructive">
              No submissions exist for this assessment yet — nothing to publish.
            </p>
          ) : (
            <p className={allGraded ? "" : "text-destructive"}>
              {gradedCount} of {submittedCount} submissions are fully graded.
              {allGraded
                ? ""
                : " Every submission must be fully graded before results can be published."}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button
            disabled={publishing}
            onClick={() => onOpenChange(false)}
            type="button"
            variant="outline"
          >
            Cancel
          </Button>
          <Button
            disabled={publishing || loading || !allGraded}
            onClick={handlePublish}
            type="button"
          >
            {publishing ? "Publishing…" : "Publish results"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
