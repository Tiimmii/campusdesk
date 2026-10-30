"use client";

import { startTransition, useActionState, useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { PendingButton } from "@/components/ui/pending-button";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { initialAdmissionsExamActionState } from "@/features/admissions/action-states";
import {
  addAdmissionsExamQuestions,
  removeAdmissionsExamQuestion,
} from "@/features/admissions/exam-actions";
import type { AdmissionsExamRow } from "@/features/admissions/exam-list-query";
import {
  computeAdmissionsExamTotalPoints,
  fetchAdmissionsExamQuestions,
  type AdmissionsExamQuestionRow,
} from "@/features/admissions/exam-question-list-query";
import { getExaminationMediaSignedUrls } from "@/features/examinations/examination-media-upload";
import {
  QUESTION_DIFFICULTIES,
  QUESTION_TYPES,
} from "@/features/examinations/examination-schemas";
import {
  fetchQuestionBanks,
  type QuestionBankRow,
} from "@/features/examinations/question-bank-list-query";
import {
  fetchQuestionsForBanks,
  type QuestionRow,
} from "@/features/examinations/question-list-query";

const ALL_VALUE = "__all__";

const TYPE_LABELS: Record<QuestionRow["type"], string> = {
  single_choice: "Single choice",
  multiple_choice: "Multiple choice",
  true_false: "True / False",
  short_answer: "Short answer",
};

const DIFFICULTY_LABELS: Record<
  (typeof QUESTION_DIFFICULTIES)[number],
  string
> = {
  easy: "Easy",
  medium: "Medium",
  hard: "Hard",
};

const inputClass =
  "h-9 rounded-md border border-input bg-background px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

// Remove has no confirmation ceremony, mirroring assessment-question-row.tsx's
// established no-checkbox-dialog precedent - each row owns its own remove
// Server Action state directly. There is no per-question edit here (unlike
// AssessmentQuestionRow) because no update_admissions_exam_question RPC
// exists in 000091 - only add (batch) and remove (single).
function AdmissionsExamQuestionRowView({
  tenantId,
  tenantSlug,
  row,
  canManage,
  mediaUrl,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  row: AdmissionsExamQuestionRow;
  canManage: boolean;
  mediaUrl?: string;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    removeAdmissionsExamQuestion,
    initialAdmissionsExamActionState,
  );

  useEffect(() => {
    if (state.ok && state.data.id) {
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
        ) : null}
      </div>
    </li>
  );
}

export function ExamQuestionPicker({
  tenantId,
  tenantSlug,
  exam,
  editable,
}: {
  tenantId: string;
  tenantSlug: string;
  exam: AdmissionsExamRow;
  editable: boolean;
}) {
  const canManage = editable;

  const [banks, setBanks] = useState<QuestionBankRow[]>([]);
  const [attachedQuestions, setAttachedQuestions] = useState<
    AdmissionsExamQuestionRow[]
  >([]);
  const [totalPoints, setTotalPoints] = useState(0);

  const [browseQuestions, setBrowseQuestions] = useState<QuestionRow[]>([]);
  const [browseLoading, setBrowseLoading] = useState(true);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});

  const [bankFilter, setBankFilter] = useState<Set<string>>(new Set());
  const [difficultyFilter, setDifficultyFilter] = useState(ALL_VALUE);
  const [typeFilter, setTypeFilter] = useState(ALL_VALUE);
  const [search, setSearch] = useState("");

  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [stagedPoints, setStagedPoints] = useState<Record<string, number>>({});
  const [distributeTotal, setDistributeTotal] = useState("");

  const [autoPickCount, setAutoPickCount] = useState("5");
  const [autoPickDifficulty, setAutoPickDifficulty] = useState(ALL_VALUE);

  const [addState, addFormAction, isAdding] = useActionState(
    addAdmissionsExamQuestions,
    initialAdmissionsExamActionState,
  );

  async function refetchAttached() {
    const supabase = createBrowserSupabaseClient();
    const rows = await fetchAdmissionsExamQuestions(
      supabase,
      tenantId,
      exam.id,
    );
    setAttachedQuestions(rows);
    setTotalPoints(computeAdmissionsExamTotalPoints(rows));
  }

  // No academic-level/department bank-compatibility filtering here (unlike
  // AssessmentQuestionPicker) - admissions_exams carries no scope fields to
  // filter banks against, so every active bank the actor can see is
  // browsable (000091 gates that visibility via a narrow RLS policy).
  useEffect(() => {
    setBrowseLoading(true);
    const supabase = createBrowserSupabaseClient();
    fetchQuestionBanks(supabase, tenantId).then((allBanks) => {
      const active = allBanks.filter((bank) => bank.status === "active");
      setBanks(active);
      setBankFilter(new Set(active.map((bank) => bank.id)));
      if (active.length === 0) {
        setBrowseLoading(false);
        return;
      }
      fetchQuestionsForBanks(
        supabase,
        tenantId,
        active.map((bank) => bank.id),
      ).then((rows) => {
        setBrowseQuestions(rows.filter((row) => row.status === "active"));
        setBrowseLoading(false);
      });
    });
  }, [tenantId, exam.id]);

  useEffect(() => {
    refetchAttached();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, exam.id]);

  // Signed URLs for every thumbnail across both panes - the bucket is
  // private, batched into one request whenever the underlying question
  // sets change.
  useEffect(() => {
    const paths = new Set<string>();
    for (const row of attachedQuestions) {
      if (row.questionMediaPath) paths.add(row.questionMediaPath);
    }
    for (const row of browseQuestions) {
      if (row.mediaPath) paths.add(row.mediaPath);
    }
    if (paths.size === 0) return;
    const supabase = createBrowserSupabaseClient();
    getExaminationMediaSignedUrls(supabase, Array.from(paths)).then((urls) => {
      setMediaUrls((prev) => ({ ...prev, ...urls }));
    });
  }, [attachedQuestions, browseQuestions]);

  useEffect(() => {
    if (addState.ok && addState.data.id) {
      toast.success(addState.message ?? "Questions added.");
      setCheckedIds(new Set());
      setStagedPoints({});
      setDistributeTotal("");
      refetchAttached();
    }
    if (!addState.ok && addState.error.code !== "IDLE") {
      toast.error(addState.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addState]);

  const attachedQuestionIds = new Set(
    attachedQuestions.map((row) => row.questionId),
  );

  const filteredBrowseQuestions = browseQuestions.filter((question) => {
    if (attachedQuestionIds.has(question.id)) return false;
    if (!bankFilter.has(question.questionBankId)) return false;
    if (
      difficultyFilter !== ALL_VALUE &&
      question.difficulty !== difficultyFilter
    )
      return false;
    if (typeFilter !== ALL_VALUE && question.type !== typeFilter) return false;
    if (
      search.trim() &&
      !question.prompt.toLowerCase().includes(search.trim().toLowerCase())
    )
      return false;
    return true;
  });

  const allVisibleChecked =
    filteredBrowseQuestions.length > 0 &&
    filteredBrowseQuestions.every((question) => checkedIds.has(question.id));

  function toggleQuestion(questionId: string) {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(questionId)) {
        next.delete(questionId);
      } else {
        next.add(questionId);
      }
      return next;
    });
    setStagedPoints((prev) =>
      prev[questionId] !== undefined ? prev : { ...prev, [questionId]: 1 },
    );
  }

  function toggleSelectAllVisible() {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleChecked) {
        filteredBrowseQuestions.forEach((question) => next.delete(question.id));
      } else {
        filteredBrowseQuestions.forEach((question) => next.add(question.id));
      }
      return next;
    });
    setStagedPoints((prev) => {
      const next = { ...prev };
      filteredBrowseQuestions.forEach((question) => {
        if (next[question.id] === undefined) next[question.id] = 1;
      });
      return next;
    });
  }

  function handleAutoPick() {
    const count = parseInt(autoPickCount, 10);
    if (!Number.isFinite(count) || count <= 0) {
      toast.error("Enter a valid number of questions to auto-pick.");
      return;
    }
    const pool = filteredBrowseQuestions.filter(
      (question) =>
        !checkedIds.has(question.id) &&
        (autoPickDifficulty === ALL_VALUE ||
          question.difficulty === autoPickDifficulty),
    );
    const shuffled = [...pool].sort(() => 0.5 - Math.random());
    const picked = shuffled.slice(0, count);
    if (picked.length === 0) {
      toast.error("No questions match your filters to auto-pick from.");
      return;
    }
    setCheckedIds((prev) => {
      const next = new Set(prev);
      picked.forEach((question) => next.add(question.id));
      return next;
    });
    setStagedPoints((prev) => {
      const next = { ...prev };
      picked.forEach((question) => {
        if (next[question.id] === undefined) next[question.id] = 1;
      });
      return next;
    });
    toast.success(
      `Auto-picked ${picked.length} question${picked.length === 1 ? "" : "s"}.`,
    );
  }

  function handleDistribute() {
    const total = parseFloat(distributeTotal);
    const ids = Array.from(checkedIds);
    if (!Number.isFinite(total) || total <= 0) {
      toast.error("Enter a valid target total.");
      return;
    }
    if (ids.length === 0) {
      toast.error("Select at least one question first.");
      return;
    }
    const rounded = Math.round((total / ids.length) * 100) / 100;
    const next: Record<string, number> = {};
    let runningSum = 0;
    ids.forEach((id, index) => {
      if (index === ids.length - 1) {
        next[id] = Math.round((total - runningSum) * 100) / 100;
      } else {
        next[id] = rounded;
        runningSum += rounded;
      }
    });
    setStagedPoints((prev) => ({ ...prev, ...next }));
    toast.success(
      `Distributed ${total} points across ${ids.length} questions.`,
    );
  }

  function handleCommit() {
    const questions = Array.from(checkedIds).map((questionId) => ({
      questionId,
      pointsOverride: stagedPoints[questionId] ?? 1,
    }));
    const formData = new FormData();
    formData.set("tenantId", tenantId);
    formData.set("tenantSlug", tenantSlug);
    formData.set("admissionsExamId", exam.id);
    formData.set("questionsJson", JSON.stringify(questions));
    startTransition(() => {
      addFormAction(formData);
    });
  }

  const stagedIds = Array.from(checkedIds);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/50 p-3">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">Total points</span>
          <span className="text-sm font-semibold">{totalPoints}</span>
        </div>
        {exam.passingScore !== null ? (
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">Passing score</span>
            <span className="text-sm font-semibold">{exam.passingScore}</span>
          </div>
        ) : null}
      </div>

      {exam.passingScore !== null && totalPoints < exam.passingScore ? (
        <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          The attached questions total {totalPoints} point
          {totalPoints === 1 ? "" : "s"}, which is below the passing score of{" "}
          {exam.passingScore}.{" "}
          {exam.questionPickCount
            ? "Since each prospect only receives a subset of these questions, their own possible score could be even lower - attach more points to be safe."
            : "No prospect can pass until more points are attached."}
        </p>
      ) : null}

      {exam.questionPickCount ? (
        <p className="text-xs text-muted-foreground">
          This total reflects the full pool. Each prospect receives a random{" "}
          {exam.questionPickCount} of these questions, so a prospect&apos;s own
          possible score may differ from this total.
        </p>
      ) : null}

      {!editable ? (
        <p className="rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
          This exam is {exam.status} and its questions can no longer be edited.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Browse pane */}
        <div className="space-y-3 rounded-lg border p-4">
          <h2 className="text-sm font-semibold">Browse questions</h2>

          {!browseLoading && banks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No question banks are available to pull from yet.
            </p>
          ) : (
            <>
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">
                  Banks
                </p>
                <div className="flex flex-wrap gap-3">
                  {banks.map((bank) => (
                    <label
                      className="flex items-center gap-1.5 text-sm"
                      key={bank.id}
                    >
                      <Checkbox
                        checked={bankFilter.has(bank.id)}
                        onCheckedChange={() =>
                          setBankFilter((prev) => {
                            const next = new Set(prev);
                            if (next.has(bank.id)) next.delete(bank.id);
                            else next.add(bank.id);
                            return next;
                          })
                        }
                      />
                      {bank.name}
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  className={`${inputClass} flex-1`}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search prompt text..."
                  type="search"
                  value={search}
                />
                <select
                  className={inputClass}
                  onChange={(event) => setDifficultyFilter(event.target.value)}
                  value={difficultyFilter}
                >
                  <option value={ALL_VALUE}>Any difficulty</option>
                  {QUESTION_DIFFICULTIES.map((level) => (
                    <option key={level} value={level}>
                      {DIFFICULTY_LABELS[level]}
                    </option>
                  ))}
                </select>
                <select
                  className={inputClass}
                  onChange={(event) => setTypeFilter(event.target.value)}
                  value={typeFilter}
                >
                  <option value={ALL_VALUE}>Any type</option>
                  {QUESTION_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {TYPE_LABELS[type]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-end gap-2 rounded-md border bg-muted/30 p-2">
                <label className="grid gap-1 text-xs font-medium">
                  Auto-pick
                  <input
                    className={`${inputClass} w-20`}
                    min={1}
                    onChange={(event) => setAutoPickCount(event.target.value)}
                    type="number"
                    value={autoPickCount}
                  />
                </label>
                <label className="grid gap-1 text-xs font-medium">
                  Difficulty
                  <select
                    className={inputClass}
                    onChange={(event) =>
                      setAutoPickDifficulty(event.target.value)
                    }
                    value={autoPickDifficulty}
                  >
                    <option value={ALL_VALUE}>Mixture</option>
                    {QUESTION_DIFFICULTIES.map((level) => (
                      <option key={level} value={level}>
                        {DIFFICULTY_LABELS[level]}
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  disabled={!canManage}
                  onClick={handleAutoPick}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Auto-pick
                </Button>
              </div>

              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Checkbox
                  checked={allVisibleChecked}
                  onCheckedChange={toggleSelectAllVisible}
                />
                Select all visible ({filteredBrowseQuestions.length})
              </label>

              <div className="max-h-[28rem] space-y-2 overflow-y-auto">
                {browseLoading ? (
                  <p className="text-sm text-muted-foreground">Loading…</p>
                ) : filteredBrowseQuestions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No questions match these filters.
                  </p>
                ) : (
                  filteredBrowseQuestions.map((question) => (
                    <label
                      className="flex items-start gap-2 rounded-md border p-2 text-sm has-[:checked]:border-primary"
                      key={question.id}
                    >
                      <Checkbox
                        checked={checkedIds.has(question.id)}
                        disabled={!canManage}
                        onCheckedChange={() => toggleQuestion(question.id)}
                      />
                      {question.mediaPath && mediaUrls[question.mediaPath] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          alt=""
                          className="h-10 w-10 shrink-0 rounded border bg-muted/30 object-cover"
                          src={mediaUrls[question.mediaPath]}
                        />
                      ) : null}
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="outline">
                            {TYPE_LABELS[question.type]}
                          </Badge>
                          <Badge variant="outline">
                            {DIFFICULTY_LABELS[question.difficulty]}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {question.points} pt
                            {question.points === 1 ? "" : "s"}
                          </span>
                        </div>
                        <p>{question.prompt}</p>
                      </div>
                    </label>
                  ))
                )}
              </div>
            </>
          )}
        </div>

        {/* Selected pane */}
        <div className="space-y-4">
          <div className="space-y-3 rounded-lg border p-4">
            <h2 className="text-sm font-semibold">
              Staged ({stagedIds.length})
            </h2>

            {stagedIds.length > 0 ? (
              <div className="flex flex-wrap items-end gap-2 rounded-md border bg-muted/30 p-2">
                <label className="grid gap-1 text-xs font-medium">
                  Target total
                  <input
                    className={`${inputClass} w-24`}
                    onChange={(event) => setDistributeTotal(event.target.value)}
                    placeholder="e.g. 40"
                    type="number"
                    value={distributeTotal}
                  />
                </label>
                <Button
                  onClick={handleDistribute}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Distribute evenly
                </Button>
              </div>
            ) : null}

            {stagedIds.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Check questions on the left to stage them here.
              </p>
            ) : (
              <ul className="max-h-64 space-y-2 overflow-y-auto">
                {stagedIds.map((questionId) => {
                  const question = browseQuestions.find(
                    (row) => row.id === questionId,
                  );
                  if (!question) return null;
                  return (
                    <li
                      className="flex items-center justify-between gap-2 rounded-md border p-2 text-sm"
                      key={questionId}
                    >
                      <span className="truncate">{question.prompt}</span>
                      <div className="flex shrink-0 items-center gap-2">
                        <input
                          className={`${inputClass} w-16`}
                          min={0.01}
                          onChange={(event) =>
                            setStagedPoints((prev) => ({
                              ...prev,
                              [questionId]: Number(event.target.value),
                            }))
                          }
                          step="any"
                          type="number"
                          value={stagedPoints[questionId] ?? 1}
                        />
                        <button
                          className="text-xs text-destructive underline-offset-4 hover:underline"
                          onClick={() => toggleQuestion(questionId)}
                          type="button"
                        >
                          Remove
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <Button
              disabled={!canManage || stagedIds.length === 0 || isAdding}
              onClick={handleCommit}
              type="button"
            >
              {isAdding
                ? "Adding…"
                : `Add ${stagedIds.length} selected question${stagedIds.length === 1 ? "" : "s"}`}
            </Button>
          </div>

          <div className="space-y-3 rounded-lg border p-4">
            <h2 className="text-sm font-semibold">
              Already attached ({attachedQuestions.length})
            </h2>
            {attachedQuestions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No questions attached yet.
              </p>
            ) : (
              <ul className="max-h-[28rem] space-y-3 overflow-y-auto">
                {attachedQuestions.map((row) => (
                  <AdmissionsExamQuestionRowView
                    canManage={canManage}
                    key={row.id}
                    mediaUrl={
                      row.questionMediaPath
                        ? mediaUrls[row.questionMediaPath]
                        : undefined
                    }
                    onMutated={refetchAttached}
                    row={row}
                    tenantId={tenantId}
                    tenantSlug={tenantSlug}
                  />
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
