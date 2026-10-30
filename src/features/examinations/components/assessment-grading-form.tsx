"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { PendingButton } from "@/components/ui/pending-button";
import { Badge } from "@/components/ui/badge";
import {
  gradeAssessmentSessionAnswer,
  type AssessmentGradingQuestion,
  type AssessmentSessionForGrading,
  type GradeAssessmentAnswerState,
} from "@/features/examinations/assessment-grading-actions";

const initialGradeState: GradeAssessmentAnswerState = {
  ok: false,
  error: { code: "IDLE", message: "" },
};

function formatAnswer(
  question: Pick<AssessmentGradingQuestion, "type" | "options">,
  value: string | boolean | string[] | null,
) {
  if (value === null || value === undefined) return "No answer given";
  if (question.type === "true_false") return value ? "True" : "False";
  if (question.type === "single_choice") {
    const option = (question.options ?? []).find((o) => o.id === value);
    return option?.text ?? String(value);
  }
  if (question.type === "multiple_choice") {
    const ids = Array.isArray(value) ? value : [];
    if (ids.length === 0) return "No answer given";
    return ids
      .map(
        (id) => (question.options ?? []).find((o) => o.id === id)?.text ?? id,
      )
      .join(", ");
  }
  return String(value);
}

// Only meaningful for the three auto-gradable types - short_answer has no
// correctAnswer to compare against (returns null, callers must not render
// a Correct/Incorrect badge for it). Mirrors the exact equality logic
// auto_grade_assessment_session_answers itself uses server-side.
function isAutoGradedCorrect(
  question: Pick<
    AssessmentGradingQuestion,
    "type" | "answer" | "correctAnswer"
  >,
): boolean | null {
  if (question.type === "single_choice" || question.type === "true_false") {
    return question.answer === question.correctAnswer;
  }
  if (question.type === "multiple_choice") {
    const given = Array.isArray(question.answer)
      ? [...question.answer].sort()
      : [];
    const correct = Array.isArray(question.correctAnswer)
      ? [...question.correctAnswer].sort()
      : [];
    return (
      given.length === correct.length &&
      given.every((id, index) => id === correct[index])
    );
  }
  return null;
}

function GradingQuestionCard({
  tenantId,
  tenantSlug,
  question,
  index,
}: {
  tenantId: string;
  tenantSlug: string;
  question: AssessmentGradingQuestion;
  index: number;
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(
    gradeAssessmentSessionAnswer,
    initialGradeState,
  );

  useEffect(() => {
    if (state.ok) {
      toast.success(state.message ?? "Score saved.");
      // Code review fix: the per-submission total and the queue's
      // badge/score column previously went stale until a manual reload.
      router.refresh();
      // Code review fix: previously fired unconditionally, so an
      // out-of-range score produced a generic toast IN ADDITION to the
      // field-level error below - the story's own Dev Notes explicitly
      // require field-level only. Every other examinations component in
      // this codebase already guards on `!state.error.fieldErrors`.
    } else if (state.error.code !== "IDLE" && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
  }, [state, router]);

  // Auto-graded (single_choice/multiple_choice/true_false) questions that already have
  // a score still show the "Auto-graded" badge, but the score/feedback
  // form is always available (code review fix) - the backend
  // (grade_assessment_session_answer) explicitly supports correcting any
  // question type's score (Resolved Decisions 4/5: re-grading is
  // allowed, and this RPC is also the fallback path when the automatic
  // post-submit auto-grade call fails). Previously the form was hidden
  // entirely once an objective question had a score, with no way to
  // ever reach that already-supported correction path.
  const isAutoGraded = question.type !== "short_answer";
  // No assessment_session_answers row exists at all for this question
  // (the student never saved an answer to it) - nothing to grade.
  const hasNoAnswerRow = question.answerId === null;

  const errors = !state.ok ? state.error.fieldErrors : undefined;
  // null for short_answer (nothing to auto-compare) - only single_choice/
  // multiple_choice/true_false ever get a Correct/Incorrect badge.
  const autoGradedCorrect = isAutoGradedCorrect(question);

  return (
    <section
      className="space-y-3 rounded-lg border p-5"
      key={question.answerId}
    >
      <div className="flex items-start justify-between gap-4">
        <h2 className="text-sm font-semibold">
          Question {index + 1}
          <span className="ml-2 font-normal text-muted-foreground">
            ({question.maxScore} pt{question.maxScore === 1 ? "" : "s"})
          </span>
        </h2>
        <div className="flex items-center gap-2">
          {autoGradedCorrect !== null ? (
            <Badge variant={autoGradedCorrect ? "success" : "destructive"}>
              {autoGradedCorrect ? "Correct" : "Incorrect"}
            </Badge>
          ) : null}
          {isAutoGraded && question.score !== null ? (
            <Badge variant="outline">Auto-graded</Badge>
          ) : null}
        </div>
      </div>
      <p className="text-sm leading-6">{question.prompt}</p>

      {/* Every option shows both signals at once - a green check for the
          correct option and a "Student picked this" tag on whichever one
          they chose - so a mismatch (wrong pick) is visually obvious
          without cross-referencing the separate answer box below, and a
          match (right pick) shows both tags on the same line. */}
      {question.type === "single_choice" ? (
        <ul className="space-y-1 text-sm">
          {(question.options ?? []).map((option) => {
            const isCorrect = option.id === question.correctAnswer;
            const isStudentPick = option.id === question.answer;
            return (
              <li
                className={`rounded-md px-2 py-1 ${
                  isCorrect
                    ? "bg-emerald-500/10 font-medium text-emerald-700 dark:text-emerald-400"
                    : isStudentPick
                      ? "bg-destructive/10 font-medium text-destructive"
                      : "text-muted-foreground"
                }`}
                key={option.id}
              >
                {isCorrect ? "✓ " : isStudentPick ? "✗ " : ""}
                {option.text}
                {isCorrect ? " — correct answer" : ""}
                {isStudentPick ? " (student picked this)" : ""}
              </li>
            );
          })}
        </ul>
      ) : question.type === "multiple_choice" ? (
        <ul className="space-y-1 text-sm">
          {(question.options ?? []).map((option) => {
            const isCorrect =
              Array.isArray(question.correctAnswer) &&
              question.correctAnswer.includes(option.id);
            const isStudentPick =
              Array.isArray(question.answer) &&
              question.answer.includes(option.id);
            return (
              <li
                className={`rounded-md px-2 py-1 ${
                  isCorrect
                    ? "bg-emerald-500/10 font-medium text-emerald-700 dark:text-emerald-400"
                    : isStudentPick
                      ? "bg-destructive/10 font-medium text-destructive"
                      : "text-muted-foreground"
                }`}
                key={option.id}
              >
                {isCorrect ? "✓ " : isStudentPick ? "✗ " : ""}
                {option.text}
                {isCorrect ? " — correct answer" : ""}
                {isStudentPick ? " (student picked this)" : ""}
              </li>
            );
          })}
        </ul>
      ) : question.type === "true_false" ? (
        <ul className="space-y-1 text-sm">
          {[true, false].map((value) => {
            const isCorrect = question.correctAnswer === value;
            const isStudentPick = question.answer === value;
            return (
              <li
                className={`rounded-md px-2 py-1 ${
                  isCorrect
                    ? "bg-emerald-500/10 font-medium text-emerald-700 dark:text-emerald-400"
                    : isStudentPick
                      ? "bg-destructive/10 font-medium text-destructive"
                      : "text-muted-foreground"
                }`}
                key={String(value)}
              >
                {isCorrect ? "✓ " : isStudentPick ? "✗ " : ""}
                {value ? "True" : "False"}
                {isCorrect ? " — correct answer" : ""}
                {isStudentPick ? " (student picked this)" : ""}
              </li>
            );
          })}
        </ul>
      ) : null}

      <div className="grid gap-1 rounded-md bg-muted/40 p-3 text-sm">
        <span className="font-medium">Student&rsquo;s answer</span>
        <span>{formatAnswer(question, question.answer)}</span>
      </div>

      {hasNoAnswerRow ? (
        <p className="text-sm text-muted-foreground">
          No answer was saved for this question — nothing to grade.
        </p>
      ) : (
        <form action={formAction} className="space-y-3">
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input
            name="answerId"
            type="hidden"
            value={question.answerId ?? ""}
          />
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm font-medium">
              Score (0–{question.maxScore})
              <input
                aria-describedby={
                  errors?.score ? `score-error-${question.answerId}` : undefined
                }
                className="h-10 w-28 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                defaultValue={question.score ?? ""}
                max={question.maxScore}
                min={0}
                name="score"
                step="any"
                type="number"
              />
            </label>
            <PendingButton pendingLabel="Saving…">Save score</PendingButton>
          </div>
          {errors?.score?.[0] ? (
            <p
              className="text-xs text-destructive"
              id={`score-error-${question.answerId}`}
            >
              {errors.score[0]}
            </p>
          ) : null}
          <label className="grid gap-1 text-sm font-medium">
            Feedback (optional)
            <textarea
              className="min-h-20 rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
              defaultValue={question.feedback ?? ""}
              name="feedback"
            />
          </label>
        </form>
      )}
    </section>
  );
}

export function AssessmentGradingForm({
  tenantId,
  tenantSlug,
  session,
}: {
  tenantId: string;
  tenantSlug: string;
  session: AssessmentSessionForGrading;
}) {
  return (
    <div className="space-y-4">
      {session.questions.map((question, index) => (
        <GradingQuestionCard
          index={index}
          key={question.answerId ?? question.assessmentQuestionId}
          question={question}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ))}
    </div>
  );
}
