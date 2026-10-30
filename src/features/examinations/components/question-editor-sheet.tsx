"use client";

import { useEffect, useState } from "react";

import { AdminRowActions } from "@/components/admin/admin-row-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  QuestionArchiveDialog,
  QuestionDeleteDialog,
  QuestionFormDialog,
} from "@/features/examinations/components/question-form-dialog";
import { getExaminationMediaSignedUrls } from "@/features/examinations/examination-media-upload";
import { QUESTION_DIFFICULTIES } from "@/features/examinations/examination-schemas";
import {
  fetchQuestions,
  type QuestionRow,
} from "@/features/examinations/question-list-query";
import type { QuestionBankRow } from "@/features/examinations/question-bank-list-query";

const TYPE_LABELS: Record<QuestionRow["type"], string> = {
  single_choice: "Single choice",
  multiple_choice: "Multiple choice",
  true_false: "True / False",
  short_answer: "Short answer",
};

const DIFFICULTY_LABELS: Record<QuestionRow["difficulty"], string> = {
  easy: "Easy",
  medium: "Medium",
  hard: "Hard",
};

// Not a plain "all" - a difficulty or type could never literally be named
// "All", but this mirrors AssessmentPerformanceTable's sentinel exactly
// for consistency with the rest of this domain's filter dropdowns.
const ALL_VALUE = "__all__";

// Mirrors question-bank-workspace.tsx's canEditQuestionBankRecord exactly -
// a question has its own, independent creator (the teacher who authored
// that specific question, not necessarily the same person who created the
// bank it lives in).
function canEditQuestionRecord(
  createdByProfileId: string | null,
  currentProfileId: string,
  canOverrideCreatorLock: boolean,
) {
  return (
    canOverrideCreatorLock ||
    createdByProfileId === null ||
    createdByProfileId === currentProfileId
  );
}

export function QuestionEditorSheet({
  tenantId,
  tenantSlug,
  questionBank,
  canManage,
  canOverrideCreatorLock,
  currentProfileId,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  questionBank: QuestionBankRow;
  canManage: boolean;
  canOverrideCreatorLock: boolean;
  currentProfileId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [questions, setQuestions] = useState<QuestionRow[]>([]);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<QuestionRow | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<QuestionRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<QuestionRow | null>(null);
  const [difficultyFilter, setDifficultyFilter] = useState(ALL_VALUE);
  const [typeFilter, setTypeFilter] = useState(ALL_VALUE);

  const filteredQuestions = questions.filter((question) => {
    if (
      difficultyFilter !== ALL_VALUE &&
      question.difficulty !== difficultyFilter
    ) {
      return false;
    }
    if (typeFilter !== ALL_VALUE && question.type !== typeFilter) {
      return false;
    }
    return true;
  });

  async function refetch() {
    setLoading(true);
    const supabase = createBrowserSupabaseClient();
    const rows = await fetchQuestions(supabase, tenantId, questionBank.id);
    setQuestions(rows);
    setLoading(false);

    const paths = rows
      .filter((row) => row.mediaPath)
      .map((row) => row.mediaPath!);
    if (paths.length > 0) {
      setMediaUrls(await getExaminationMediaSignedUrls(supabase, paths));
    }
  }

  useEffect(() => {
    if (!open) return;
    refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, questionBank.id]);

  return (
    <>
      <Sheet onOpenChange={onOpenChange} open={open}>
        <SheetContent className="w-full sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>{questionBank.name}</SheetTitle>
            <SheetDescription>
              Questions in this bank. Answer keys are only visible here, to
              actors with question bank access.
            </SheetDescription>
          </SheetHeader>

          <div className="space-y-4 px-4 pb-6">
            {canManage ? (
              <Button onClick={() => setCreateOpen(true)} type="button">
                Add question
              </Button>
            ) : null}

            {questions.length > 0 ? (
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <label className="flex items-center gap-2">
                  Difficulty
                  <select
                    className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                    onChange={(event) =>
                      setDifficultyFilter(event.target.value)
                    }
                    value={difficultyFilter}
                  >
                    <option value={ALL_VALUE}>All</option>
                    {QUESTION_DIFFICULTIES.map((level) => (
                      <option key={level} value={level}>
                        {DIFFICULTY_LABELS[level]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-2">
                  Type
                  <select
                    className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                    onChange={(event) => setTypeFilter(event.target.value)}
                    value={typeFilter}
                  >
                    <option value={ALL_VALUE}>All</option>
                    {(Object.keys(TYPE_LABELS) as QuestionRow["type"][]).map(
                      (questionType) => (
                        <option key={questionType} value={questionType}>
                          {TYPE_LABELS[questionType]}
                        </option>
                      ),
                    )}
                  </select>
                </label>
              </div>
            ) : null}

            {loading ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : questions.length === 0 ? (
              <p className="text-sm text-muted-foreground">No questions yet.</p>
            ) : filteredQuestions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No questions match these filters.
              </p>
            ) : (
              <ul className="space-y-3">
                {filteredQuestions.map((question) => {
                  const canEditRecord = canEditQuestionRecord(
                    question.createdByProfileId,
                    currentProfileId,
                    canOverrideCreatorLock,
                  );
                  return (
                    <li className="rounded-lg border p-3" key={question.id}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-3">
                          {question.mediaPath &&
                          mediaUrls[question.mediaPath] ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              alt=""
                              className="h-14 w-14 shrink-0 rounded-md border bg-muted/30 object-cover"
                              src={mediaUrls[question.mediaPath]}
                            />
                          ) : null}
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <Badge variant="outline">
                                {TYPE_LABELS[question.type]}
                              </Badge>
                              <Badge variant="outline">
                                {DIFFICULTY_LABELS[question.difficulty]}
                              </Badge>
                              <Badge
                                variant={
                                  question.status === "archived"
                                    ? "muted"
                                    : "default"
                                }
                              >
                                {question.status === "archived"
                                  ? "Archived"
                                  : "Active"}
                              </Badge>
                              <span className="text-xs text-muted-foreground">
                                {question.points} pt
                                {question.points === 1 ? "" : "s"}
                              </span>
                            </div>
                            <p className="text-sm">{question.prompt}</p>
                            <p className="text-xs text-muted-foreground">
                              Created by {question.createdByDisplayName ?? "—"}
                            </p>
                          </div>
                        </div>
                        {canManage ? (
                          <AdminRowActions
                            actions={[
                              {
                                label: "Edit",
                                available:
                                  canEditRecord &&
                                  question.status !== "archived",
                                element: (
                                  <DropdownMenuItem
                                    onSelect={(event) => {
                                      event.preventDefault();
                                      setEditTarget(question);
                                    }}
                                  >
                                    Edit
                                  </DropdownMenuItem>
                                ),
                              },
                              {
                                label: "Archive",
                                available:
                                  canEditRecord &&
                                  question.status !== "archived",
                                element: (
                                  <DropdownMenuItem
                                    onSelect={(event) => {
                                      event.preventDefault();
                                      setArchiveTarget(question);
                                    }}
                                  >
                                    Archive
                                  </DropdownMenuItem>
                                ),
                              },
                              {
                                label: "Delete",
                                available: canEditRecord,
                                element: (
                                  <DropdownMenuItem
                                    onSelect={(event) => {
                                      event.preventDefault();
                                      setDeleteTarget(question);
                                    }}
                                    variant="destructive"
                                  >
                                    Delete
                                  </DropdownMenuItem>
                                ),
                              },
                            ]}
                            label={`Question actions`}
                          />
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <QuestionFormDialog
        onMutated={refetch}
        onOpenChange={setCreateOpen}
        open={createOpen}
        questionBankId={questionBank.id}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
      {editTarget ? (
        <QuestionFormDialog
          existing={editTarget}
          onMutated={refetch}
          onOpenChange={(next) => {
            if (!next) setEditTarget(null);
          }}
          open={Boolean(editTarget)}
          questionBankId={questionBank.id}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {archiveTarget ? (
        <QuestionArchiveDialog
          onMutated={refetch}
          onOpenChange={(next) => {
            if (!next) setArchiveTarget(null);
          }}
          open={Boolean(archiveTarget)}
          question={archiveTarget}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {deleteTarget ? (
        <QuestionDeleteDialog
          onMutated={refetch}
          onOpenChange={(next) => {
            if (!next) setDeleteTarget(null);
          }}
          open={Boolean(deleteTarget)}
          question={deleteTarget}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </>
  );
}
