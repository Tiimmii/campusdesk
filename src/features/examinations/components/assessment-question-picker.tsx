"use client";

import { startTransition, useActionState, useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { initialExaminationActionState } from "@/features/examinations/action-states";
import { addAssessmentQuestions } from "@/features/examinations/assessment-actions";
import {
  fetchAssessmentQuestions,
  fetchAssessmentTotalPoints,
  type AssessmentQuestionRow,
} from "@/features/examinations/assessment-question-list-query";
import type { AssessmentRow } from "@/features/examinations/assessment-list-query";
import { getExaminationMediaSignedUrls } from "@/features/examinations/examination-media-upload";
import {
  QUESTION_DIFFICULTIES,
  QUESTION_TYPES,
} from "@/features/examinations/examination-schemas";
import type { QuestionBankRow } from "@/features/examinations/question-bank-list-query";
import {
  fetchQuestionsForBanks,
  type QuestionRow,
} from "@/features/examinations/question-list-query";
import { AssessmentQuestionEditDialog } from "@/features/examinations/components/assessment-question-edit-dialog";
import { AssessmentQuestionRow as AssessmentQuestionRowView } from "@/features/examinations/components/assessment-question-row";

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

// A bank is compatible with the assessment's own scope when null on either
// side (unrestricted for that dimension) or both sides match - mirrors
// add_assessment_question(s)'s server-side cross-check exactly.
function isBankCompatible(
  bank: QuestionBankRow,
  assessmentAcademicLevelId: string | null,
  assessmentDepartmentId: string | null,
) {
  const levelCompatible =
    assessmentAcademicLevelId === null ||
    bank.academicLevelId === null ||
    bank.academicLevelId === assessmentAcademicLevelId;
  const departmentCompatible =
    assessmentDepartmentId === null ||
    bank.departmentId === null ||
    bank.departmentId === assessmentDepartmentId;
  return levelCompatible && departmentCompatible;
}

export function AssessmentQuestionPicker({
  tenantId,
  tenantSlug,
  assessment,
  banks,
  editable,
  initialQuestions,
  initialTotalPoints,
}: {
  tenantId: string;
  tenantSlug: string;
  assessment: AssessmentRow;
  banks: QuestionBankRow[];
  editable: boolean;
  initialQuestions: AssessmentQuestionRow[];
  initialTotalPoints: number;
}) {
  const canManage = editable;

  const compatibleBanks = banks.filter(
    (bank) =>
      bank.status === "active" &&
      isBankCompatible(
        bank,
        assessment.academicLevelId,
        assessment.departmentId,
      ),
  );

  const [attachedQuestions, setAttachedQuestions] =
    useState<AssessmentQuestionRow[]>(initialQuestions);
  const [totalPoints, setTotalPoints] = useState(initialTotalPoints);
  const [editTarget, setEditTarget] = useState<AssessmentQuestionRow | null>(
    null,
  );

  const [browseQuestions, setBrowseQuestions] = useState<QuestionRow[]>([]);
  const [browseLoading, setBrowseLoading] = useState(true);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});

  const [bankFilter, setBankFilter] = useState<Set<string>>(
    () => new Set(compatibleBanks.map((bank) => bank.id)),
  );
  const [difficultyFilter, setDifficultyFilter] = useState(ALL_VALUE);
  const [typeFilter, setTypeFilter] = useState(ALL_VALUE);
  const [search, setSearch] = useState("");

  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [stagedPoints, setStagedPoints] = useState<Record<string, number>>({});
  const [distributeTotal, setDistributeTotal] = useState("");

  const [autoPickCount, setAutoPickCount] = useState("5");
  const [autoPickDifficulty, setAutoPickDifficulty] = useState(ALL_VALUE);

  const [addState, addFormAction, isAdding] = useActionState(
    addAssessmentQuestions,
    initialExaminationActionState,
  );

  async function refetchAttached() {
    const supabase = createBrowserSupabaseClient();
    const [rows, total] = await Promise.all([
      fetchAssessmentQuestions(supabase, tenantId, assessment.id),
      fetchAssessmentTotalPoints(supabase, tenantId, tenantSlug, assessment.id),
    ]);
    setAttachedQuestions(rows);
    setTotalPoints(total);
  }

  // Loaded once for every compatible bank - filtering below is entirely
  // client-side, matching this domain's established "small dataset, filter
  // locally" convention (question-editor-sheet.tsx, AssessmentPerformanceTable).
  useEffect(() => {
    const bankIds = compatibleBanks.map((bank) => bank.id);
    if (bankIds.length === 0) {
      setBrowseLoading(false);
      return;
    }
    setBrowseLoading(true);
    const supabase = createBrowserSupabaseClient();
    fetchQuestionsForBanks(supabase, tenantId, bankIds).then((rows) => {
      setBrowseQuestions(rows.filter((row) => row.status === "active"));
      setBrowseLoading(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, assessment.id]);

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
    formData.set("assessmentId", assessment.id);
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
        {assessment.passingScore !== null ? (
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">Passing score</span>
            <span className="text-sm font-semibold">
              {assessment.passingScore}
            </span>
          </div>
        ) : null}
      </div>

      {assessment.passingScore !== null &&
      totalPoints < assessment.passingScore ? (
        <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          The attached questions total {totalPoints} point
          {totalPoints === 1 ? "" : "s"}, which is below the passing score of{" "}
          {assessment.passingScore}.{" "}
          {assessment.questionPickCount
            ? "Since each participant only receives a subset of these questions, their own possible score could be even lower - attach more points to be safe."
            : "No participant can pass until more points are attached."}
        </p>
      ) : null}

      {assessment.questionPickCount ? (
        <p className="text-xs text-muted-foreground">
          This total reflects the full pool. Each participant receives a random{" "}
          {assessment.questionPickCount} of these questions, so a
          participant&apos;s own possible score may differ from this total.
        </p>
      ) : null}

      {!editable ? (
        <p className="rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
          This assessment is {assessment.status} and its questions can no longer
          be edited.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Browse pane */}
        <div className="space-y-3 rounded-lg border p-4">
          <h2 className="text-sm font-semibold">Browse questions</h2>

          {compatibleBanks.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No question banks share this assessment&apos;s academic scope.
            </p>
          ) : (
            <>
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">
                  Banks
                </p>
                <div className="flex flex-wrap gap-3">
                  {compatibleBanks.map((bank) => (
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
                  <AssessmentQuestionRowView
                    canManage={canManage}
                    key={row.id}
                    mediaUrl={
                      row.questionMediaPath
                        ? mediaUrls[row.questionMediaPath]
                        : undefined
                    }
                    onEdit={() => setEditTarget(row)}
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

      {editTarget ? (
        <AssessmentQuestionEditDialog
          assessmentQuestion={editTarget}
          onMutated={refetchAttached}
          onOpenChange={(next) => {
            if (!next) setEditTarget(null);
          }}
          open={Boolean(editTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </div>
  );
}
