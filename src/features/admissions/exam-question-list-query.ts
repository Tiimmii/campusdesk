// Client-safe (no "server-only" import), same reasoning as
// exam-list-query.ts. Unlike examinations/assessment-question-list-query.ts,
// there is no get_admissions_exam_total_points RPC - admissions_exams has no
// analogue of that Examinations code-review follow-up yet, so the total is
// computed here at read time from the fetched rows, same as
// computeTotalPoints does for Examinations. Forward-fixable if an HOD-style
// actor who can read the exam but not its question banks ever needs an
// accurate total independent of question_bank RLS.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type AdmissionsExamQuestionRow = {
  id: string;
  tenantId: string;
  admissionsExamId: string;
  questionId: string;
  sequence: number;
  pointsOverride: number | null;
  updatedAt: string;
  questionPrompt: string;
  questionType:
    | "single_choice"
    | "multiple_choice"
    | "true_false"
    | "short_answer";
  questionPoints: number;
  questionDifficulty: "easy" | "medium" | "hard" | null;
  questionMediaPath: string | null;
};

type AdmissionsExamQuestionRawRow = {
  id: string;
  tenant_id: string;
  admissions_exam_id: string;
  question_id: string;
  sequence: number;
  points_override: number | null;
  updated_at: string;
  questions: {
    prompt: string;
    type: AdmissionsExamQuestionRow["questionType"];
    points: number;
    difficulty: AdmissionsExamQuestionRow["questionDifficulty"];
    media_path: string | null;
  } | null;
};

export async function fetchAdmissionsExamQuestions(
  supabase: SupabaseClientLike,
  tenantId: string,
  admissionsExamId: string,
): Promise<AdmissionsExamQuestionRow[]> {
  const { data, error } = await supabase
    .from("admissions_exam_questions")
    .select(
      "id, tenant_id, admissions_exam_id, question_id, sequence, points_override, updated_at, questions(prompt, type, points, difficulty, media_path)",
    )
    .eq("tenant_id", tenantId)
    .eq("admissions_exam_id", admissionsExamId)
    .order("sequence");
  if (error) throw new Error("ADMISSIONS_EXAM_QUESTIONS_LIST_FAILED");
  return ((data ?? []) as unknown as AdmissionsExamQuestionRawRow[]).map(
    (row) => ({
      id: row.id,
      tenantId: row.tenant_id,
      admissionsExamId: row.admissions_exam_id,
      questionId: row.question_id,
      sequence: row.sequence,
      pointsOverride: row.points_override,
      updatedAt: row.updated_at,
      questionPrompt: row.questions?.prompt ?? "Deleted question",
      questionType: row.questions?.type ?? "short_answer",
      questionPoints: row.questions?.points ?? 0,
      questionDifficulty: row.questions?.difficulty ?? null,
      questionMediaPath: row.questions?.media_path ?? null,
    }),
  );
}

export function computeAdmissionsExamTotalPoints(
  rows: AdmissionsExamQuestionRow[],
): number {
  return rows.reduce(
    (total, row) => total + (row.pointsOverride ?? row.questionPoints),
    0,
  );
}
