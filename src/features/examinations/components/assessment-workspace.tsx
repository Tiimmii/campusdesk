"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";

import { AdminRowActions } from "@/components/admin/admin-row-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { initialExaminationActionState } from "@/features/examinations/action-states";
import { submitAssessmentForReview } from "@/features/examinations/assessment-actions";
import {
  AssessmentArchiveDialog,
  AssessmentCreateDialog,
  AssessmentDeleteDialog,
  AssessmentEditDialog,
} from "@/features/examinations/components/assessment-dialogs";
import { AssessmentAccessCodeDialog } from "@/features/examinations/components/assessment-access-code-dialog";
import { AssessmentSessionSupportSheet } from "@/features/examinations/components/assessment-session-support-sheet";
import { AssessmentPublishDialog } from "@/features/examinations/components/assessment-publish-dialog";
import { AssessmentReviewDialog } from "@/features/examinations/components/assessment-review-dialog";
import {
  ASSESSMENT_STATUS_LABELS,
  REVIEW_STATUS_LABELS,
  fetchAssessments,
  isAssessmentEditable,
} from "@/features/examinations/assessment-list-query";
import type { AssessmentRow } from "@/features/examinations/assessment-list-query";
import type { ExaminationAcademicOptions } from "@/features/examinations/examination-queries";

const REVIEW_BADGE_VARIANT: Record<
  Exclude<AssessmentRow["reviewStatus"], "not_submitted">,
  "outline" | "success" | "destructive"
> = {
  pending_review: "outline",
  approved: "success",
  changes_requested: "destructive",
};

function scopeSummary(assessment: AssessmentRow) {
  const parts = [
    assessment.subjectName,
    assessment.academicLevelName,
    assessment.departmentName,
  ].filter(Boolean);
  return parts.join(" · ");
}

// A Teacher may only mutate an assessment's own record (edit/archive/
// delete/submit-for-review) if they created it, or if they hold
// examinations.assessment.approve (HOD/School Administrator keep override
// authority - e.g. covering for an absent colleague). created_by_profile_id
// is null for any assessment created before this feature shipped -
// treated as "unclaimed", permitting any in-scope manager, matching the
// pre-existing behavior for that historical data exactly.
function canEditAssessmentRecord(
  assessment: AssessmentRow,
  currentProfileId: string,
  canApprove: boolean,
) {
  return (
    canApprove ||
    assessment.createdByProfileId === null ||
    assessment.createdByProfileId === currentProfileId
  );
}

export function AssessmentWorkspace({
  tenantId,
  tenantSlug,
  academicOptions,
  initialAssessments,
  canManage,
  canSupportSessions,
  canGrade,
  canPublish,
  canApprove,
  currentProfileId,
}: {
  tenantId: string;
  tenantSlug: string;
  academicOptions: ExaminationAcademicOptions;
  initialAssessments: AssessmentRow[];
  canManage: boolean;
  canSupportSessions: boolean;
  canGrade: boolean;
  canPublish: boolean;
  canApprove: boolean;
  currentProfileId: string;
}) {
  const [assessments, setAssessments] = useState(initialAssessments);
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<AssessmentRow | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<AssessmentRow | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<AssessmentRow | null>(null);
  const [sessionsTarget, setSessionsTarget] = useState<AssessmentRow | null>(
    null,
  );
  const [accessCodesTarget, setAccessCodesTarget] =
    useState<AssessmentRow | null>(null);
  const [publishTarget, setPublishTarget] = useState<AssessmentRow | null>(
    null,
  );
  const [reviewTarget, setReviewTarget] = useState<AssessmentRow | null>(null);

  async function refetch() {
    const supabase = createBrowserSupabaseClient();
    setAssessments(await fetchAssessments(supabase, tenantId));
  }

  // No-dialog direct action (mirrors remove_assessment_question's "no
  // confirmation ceremony" precedent, and assessment-session-runtime.tsx's
  // established pattern of calling a Server Action imperatively rather
  // than through useActionState + a full form submit).
  async function handleSubmitForReview(assessment: AssessmentRow) {
    const formData = new FormData();
    formData.set("tenantId", tenantId);
    formData.set("tenantSlug", tenantSlug);
    formData.set("id", assessment.id);
    formData.set("expectedUpdatedAt", assessment.updatedAt);
    const result = await submitAssessmentForReview(
      initialExaminationActionState,
      formData,
    );
    if (result.ok) {
      toast.success(result.message ?? "Submitted for review.");
      refetch();
    } else {
      toast.error(result.error.message);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border">
        <div className="flex flex-col justify-between gap-2 border-b p-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-semibold">Assessments</h2>
            <p className="text-sm text-muted-foreground">
              Assessments built from question banks, scoped to a subject and
              optionally an academic level or department.
            </p>
          </div>
          {canManage ? (
            <Button onClick={() => setCreateOpen(true)} type="button">
              Add assessment
            </Button>
          ) : null}
        </div>

        {assessments.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No assessments yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Title</TableHead>
                  <TableHead>Scope</TableHead>
                  <TableHead>Created by</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {assessments.map((assessment) => (
                  <TableRow key={assessment.id}>
                    <TableCell className="font-medium">
                      <Link
                        className="underline-offset-4 hover:underline"
                        href={`/${tenantSlug}/examinations/assessments/${assessment.id}/questions`}
                      >
                        {assessment.title}
                      </Link>
                      {assessment.reviewStatus === "changes_requested" &&
                      assessment.reviewNotes ? (
                        <p className="mt-1 max-w-xs text-xs text-destructive">
                          {assessment.reviewNotes}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {scopeSummary(assessment)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {assessment.createdByDisplayName ?? "—"}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {assessment.durationMinutes} min
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant={
                            assessment.status === "archived"
                              ? "muted"
                              : "default"
                          }
                        >
                          {ASSESSMENT_STATUS_LABELS[assessment.status]}
                        </Badge>
                        {assessment.resultsPublishedAt ? (
                          <Badge variant="outline">Results published</Badge>
                        ) : null}
                        {assessment.reviewStatus !== "not_submitted" ? (
                          <Badge
                            variant={
                              REVIEW_BADGE_VARIANT[assessment.reviewStatus]
                            }
                          >
                            {REVIEW_STATUS_LABELS[assessment.reviewStatus]}
                          </Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <AdminRowActions
                        actions={[
                          {
                            label: "Manage questions",
                            href: `/${tenantSlug}/examinations/assessments/${assessment.id}/questions`,
                          },
                          {
                            label: "Submit for review",
                            available:
                              canManage &&
                              !canApprove &&
                              canEditAssessmentRecord(
                                assessment,
                                currentProfileId,
                                canApprove,
                              ) &&
                              assessment.status === "draft" &&
                              assessment.reviewStatus !== "pending_review",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  handleSubmitForReview(assessment);
                                }}
                              >
                                Submit for review
                              </DropdownMenuItem>
                            ),
                          },
                          {
                            label: "Review",
                            available:
                              canApprove &&
                              assessment.reviewStatus === "pending_review",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setReviewTarget(assessment);
                                }}
                              >
                                Review
                              </DropdownMenuItem>
                            ),
                          },
                          {
                            label: "Edit",
                            available:
                              canManage &&
                              canEditAssessmentRecord(
                                assessment,
                                currentProfileId,
                                canApprove,
                              ) &&
                              isAssessmentEditable(assessment.status),
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setEditTarget(assessment);
                                }}
                              >
                                Edit
                              </DropdownMenuItem>
                            ),
                          },
                          {
                            label: "Archive",
                            available:
                              canManage &&
                              canEditAssessmentRecord(
                                assessment,
                                currentProfileId,
                                canApprove,
                              ) &&
                              assessment.status !== "archived",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setArchiveTarget(assessment);
                                }}
                              >
                                Archive
                              </DropdownMenuItem>
                            ),
                          },
                          {
                            label: "Delete",
                            available:
                              canManage &&
                              canEditAssessmentRecord(
                                assessment,
                                currentProfileId,
                                canApprove,
                              ) &&
                              assessment.status === "draft",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setDeleteTarget(assessment);
                                }}
                                variant="destructive"
                              >
                                Delete
                              </DropdownMenuItem>
                            ),
                          },
                          {
                            label: "Access codes",
                            available:
                              canManage && assessment.status !== "archived",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setAccessCodesTarget(assessment);
                                }}
                              >
                                Access codes
                              </DropdownMenuItem>
                            ),
                          },
                          {
                            label: "Manage sessions",
                            available: canSupportSessions,
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setSessionsTarget(assessment);
                                }}
                              >
                                Manage sessions
                              </DropdownMenuItem>
                            ),
                          },
                          {
                            label: "Grade submissions",
                            available:
                              canGrade && assessment.status !== "draft",
                            href: `/${tenantSlug}/examinations/assessments/${assessment.id}/grading`,
                          },
                          {
                            // Code review fix (AC2 - "the UI explains the
                            // required owner"): previously hidden entirely
                            // for a .grade-only actor via `available`, so a
                            // teacher never saw why they couldn't publish.
                            // Shown whenever the assessment is completed,
                            // disabled with an explanation when the actor
                            // lacks .publish specifically.
                            label: "Publish results",
                            available: assessment.status === "completed",
                            disabledReason: canPublish
                              ? undefined
                              : "Only a School Administrator can publish results.",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setPublishTarget(assessment);
                                }}
                              >
                                Publish results
                              </DropdownMenuItem>
                            ),
                          },
                        ]}
                        label={`${assessment.title} actions`}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <AssessmentCreateDialog
        academicOptions={academicOptions}
        onMutated={refetch}
        onOpenChange={setCreateOpen}
        open={createOpen}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
      {editTarget ? (
        <AssessmentEditDialog
          academicOptions={academicOptions}
          assessment={editTarget}
          onMutated={refetch}
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          open={Boolean(editTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {archiveTarget ? (
        <AssessmentArchiveDialog
          assessment={archiveTarget}
          onMutated={refetch}
          onOpenChange={(open) => {
            if (!open) setArchiveTarget(null);
          }}
          open={Boolean(archiveTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {deleteTarget ? (
        <AssessmentDeleteDialog
          assessment={deleteTarget}
          onMutated={refetch}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
          open={Boolean(deleteTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {accessCodesTarget ? (
        <AssessmentAccessCodeDialog
          assessment={accessCodesTarget}
          onOpenChange={(open) => {
            if (!open) setAccessCodesTarget(null);
          }}
          open={Boolean(accessCodesTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {sessionsTarget ? (
        <AssessmentSessionSupportSheet
          assessment={sessionsTarget}
          canGrantRetake={canApprove || canSupportSessions}
          onOpenChange={(open) => {
            if (!open) setSessionsTarget(null);
          }}
          open={Boolean(sessionsTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {publishTarget ? (
        <AssessmentPublishDialog
          assessment={publishTarget}
          onMutated={refetch}
          onOpenChange={(open) => {
            if (!open) setPublishTarget(null);
          }}
          open={Boolean(publishTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {reviewTarget ? (
        <AssessmentReviewDialog
          assessment={reviewTarget}
          onMutated={refetch}
          onOpenChange={(open) => {
            if (!open) setReviewTarget(null);
          }}
          open={Boolean(reviewTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </div>
  );
}
