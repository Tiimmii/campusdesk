// Client-safe (no "server-only" import), same reasoning as
// assessment-list-query.ts. Total points is computed here at read time from
// the fetched rows (Resolved Decision 9) - never stored/denormalized on the
// assessments table.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type AssessmentQuestionRow = {
  id: string;
  tenantId: string;
  assessmentId: string;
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

type AssessmentQuestionRawRow = {
  id: string;
  tenant_id: string;
  assessment_id: string;
  question_id: string;
  sequence: number;
  points_override: number | null;
  updated_at: string;
  questions: {
    prompt: string;
    type: AssessmentQuestionRow["questionType"];
    points: number;
    difficulty: AssessmentQuestionRow["questionDifficulty"];
    media_path: string | null;
  } | null;
};

export async function fetchAssessmentQuestions(
  supabase: SupabaseClientLike,
  tenantId: string,
  assessmentId: string,
): Promise<AssessmentQuestionRow[]> {
  const { data, error } = await supabase
    .from("assessment_questions")
    .select(
      "id, tenant_id, assessment_id, question_id, sequence, points_override, updated_at, questions(prompt, type, points, difficulty, media_path)",
    )
    .eq("tenant_id", tenantId)
    .eq("assessment_id", assessmentId)
    .order("sequence");
  if (error) throw new Error("EXAMINATION_ASSESSMENT_QUESTIONS_LIST_FAILED");
  return ((data ?? []) as unknown as AssessmentQuestionRawRow[]).map((row) => ({
    id: row.id,
    tenantId: row.tenant_id,
    assessmentId: row.assessment_id,
    questionId: row.question_id,
    sequence: row.sequence,
    pointsOverride: row.points_override,
    updatedAt: row.updated_at,
    questionPrompt: row.questions?.prompt ?? "Deleted question",
    questionType: row.questions?.type ?? "short_answer",
    questionPoints: row.questions?.points ?? 0,
    questionDifficulty: row.questions?.difficulty ?? null,
    questionMediaPath: row.questions?.media_path ?? null,
  }));
}

export function computeTotalPoints(rows: AssessmentQuestionRow[]): number {
  return rows.reduce(
    (total, row) => total + (row.pointsOverride ?? row.questionPoints),
    0,
  );
}

// Code review follow-up: computeTotalPoints() over the RLS-joined rows
// silently undercounts (falls back to 0 per row) for any actor who can
// read the assessment but not the underlying question bank - e.g. an HOD
// who reviews assessments without authoring question content. This calls
// a dedicated security-definer RPC that computes the sum server-side,
// independent of question_bank RLS, so the displayed total stays accurate
// regardless of the viewer's question-bank access.
export async function fetchAssessmentTotalPoints(
  supabase: SupabaseClientLike,
  tenantId: string,
  tenantSlug: string,
  assessmentId: string,
): Promise<number> {
  const { data, error } = await supabase.rpc("get_assessment_total_points", {
    p_tenant_id: tenantId,
    p_tenant_slug: tenantSlug,
    p_assessment_id: assessmentId,
  });
  if (error) throw new Error("EXAMINATION_ASSESSMENT_TOTAL_POINTS_FAILED");
  const row = Array.isArray(data) ? data[0] : data;
  const total = (row as { total_points: number | string } | undefined)
    ?.total_points;
  return total != null ? Number(total) : 0;
}
