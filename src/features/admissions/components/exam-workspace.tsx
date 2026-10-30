"use client";

import { useState } from "react";

import { AdminRowActions } from "@/components/admin/admin-row-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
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
import {
  AdmissionsExamArchiveDialog,
  AdmissionsExamCreateDialog,
  AdmissionsExamEditDialog,
} from "@/features/admissions/components/exam-dialogs";
import { ExamQuestionPicker } from "@/features/admissions/components/exam-question-picker";
import { AdmissionsExamSessionSupportSheet } from "@/features/admissions/components/admissions-exam-session-support-sheet";
import {
  ADMISSIONS_EXAM_STATUS_LABELS,
  fetchAdmissionsExams,
  isAdmissionsExamEditable,
  type AdmissionsExamRow,
} from "@/features/admissions/exam-list-query";

function formatDate(value: string | null) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function ExamWorkspace({
  tenantId,
  tenantSlug,
  initialExams,
  canManage,
}: {
  tenantId: string;
  tenantSlug: string;
  initialExams: AdmissionsExamRow[];
  canManage: boolean;
}) {
  const [exams, setExams] = useState(initialExams);
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<AdmissionsExamRow | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<AdmissionsExamRow | null>(
    null,
  );
  const [questionsTarget, setQuestionsTarget] =
    useState<AdmissionsExamRow | null>(null);
  const [sessionsTarget, setSessionsTarget] =
    useState<AdmissionsExamRow | null>(null);

  async function refetch() {
    const supabase = createBrowserSupabaseClient();
    setExams(await fetchAdmissionsExams(supabase, tenantId));
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border">
        <div className="flex flex-col justify-between gap-2 border-b p-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-semibold">Entrance exams</h2>
            <p className="text-sm text-muted-foreground">
              Real online entrance exams for prospects, built from Examinations
              question banks.
            </p>
          </div>
          {canManage ? (
            <Button onClick={() => setCreateOpen(true)} type="button">
              Add exam
            </Button>
          ) : null}
        </div>

        {exams.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No entrance exams yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Title</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead>Schedule window</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {exams.map((exam) => (
                  <TableRow key={exam.id}>
                    <TableCell className="font-medium">
                      <button
                        className="text-left underline-offset-4 hover:underline"
                        onClick={() => setQuestionsTarget(exam)}
                        type="button"
                      >
                        {exam.title}
                      </button>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {exam.durationMinutes} min
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {exam.scheduledOpensAt || exam.scheduledClosesAt ? (
                        <>
                          <p>Opens: {formatDate(exam.scheduledOpensAt)}</p>
                          <p>Closes: {formatDate(exam.scheduledClosesAt)}</p>
                        </>
                      ) : (
                        "Not scheduled"
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          exam.status === "archived" ? "muted" : "default"
                        }
                      >
                        {ADMISSIONS_EXAM_STATUS_LABELS[exam.status]}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <AdminRowActions
                        actions={[
                          {
                            label: "Manage questions",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setQuestionsTarget(exam);
                                }}
                              >
                                Manage questions
                              </DropdownMenuItem>
                            ),
                          },
                          {
                            label: "Manage sessions",
                            available: canManage,
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setSessionsTarget(exam);
                                }}
                              >
                                Manage sessions
                              </DropdownMenuItem>
                            ),
                          },
                          {
                            label: "Grade submissions",
                            href: `/${tenantSlug}/admissions/exams/${exam.id}/grading`,
                          },
                          {
                            label: "Edit",
                            available:
                              canManage &&
                              isAdmissionsExamEditable(exam.status),
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setEditTarget(exam);
                                }}
                              >
                                Edit
                              </DropdownMenuItem>
                            ),
                          },
                          {
                            label: "Archive",
                            available: canManage && exam.status !== "archived",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setArchiveTarget(exam);
                                }}
                              >
                                Archive
                              </DropdownMenuItem>
                            ),
                          },
                        ]}
                        label={`${exam.title} actions`}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <AdmissionsExamCreateDialog
        onMutated={refetch}
        onOpenChange={setCreateOpen}
        open={createOpen}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
      {editTarget ? (
        <AdmissionsExamEditDialog
          exam={editTarget}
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
        <AdmissionsExamArchiveDialog
          exam={archiveTarget}
          onMutated={refetch}
          onOpenChange={(open) => {
            if (!open) setArchiveTarget(null);
          }}
          open={Boolean(archiveTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {questionsTarget ? (
        <Sheet
          onOpenChange={(open) => {
            if (!open) setQuestionsTarget(null);
          }}
          open={Boolean(questionsTarget)}
        >
          <SheetContent className="w-full overflow-y-auto sm:max-w-3xl">
            <SheetHeader>
              <SheetTitle>{questionsTarget.title}</SheetTitle>
              <SheetDescription>
                Pick questions from your Examinations question banks for this
                exam.
              </SheetDescription>
            </SheetHeader>
            <div className="space-y-4 px-4 pb-6">
              <ExamQuestionPicker
                editable={
                  canManage && isAdmissionsExamEditable(questionsTarget.status)
                }
                exam={questionsTarget}
                tenantId={tenantId}
                tenantSlug={tenantSlug}
              />
            </div>
          </SheetContent>
        </Sheet>
      ) : null}
      {sessionsTarget ? (
        <AdmissionsExamSessionSupportSheet
          admissionsExamId={sessionsTarget.id}
          canGrantRetake={canManage}
          examTitle={sessionsTarget.title}
          onOpenChange={(open) => {
            if (!open) setSessionsTarget(null);
          }}
          open={Boolean(sessionsTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </div>
  );
}
