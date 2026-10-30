// Client-safe (no "server-only" import), same reasoning as
// question-bank-list-query.ts. Answer keys (correct_answer) are included -
// this query is only ever called by a Teacher/HOD/School Administrator
// already holding examinations.question_bank.read, the same actor who
// authored them. Never call this from a student-facing surface.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type {
  QuestionDifficulty,
  QuestionType,
} from "@/features/examinations/examination-schemas";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type QuestionOption = {
  id: string;
  text: string;
  mediaPath?: string;
};

export type QuestionRow = {
  id: string;
  tenantId: string;
  questionBankId: string;
  type: QuestionType;
  prompt: string;
  mediaPath: string | null;
  options: QuestionOption[] | null;
  correctAnswer: string | boolean | string[] | null;
  points: number;
  difficulty: QuestionDifficulty;
  status: "active" | "archived";
  updatedAt: string;
  createdByProfileId: string | null;
  createdByDisplayName: string | null;
};

type QuestionRawRow = {
  id: string;
  tenant_id: string;
  question_bank_id: string;
  type: QuestionType;
  prompt: string;
  media_path: string | null;
  options: QuestionOption[] | null;
  correct_answer: string | boolean | string[] | null;
  points: number;
  difficulty: QuestionDifficulty;
  status: "active" | "archived";
  updated_at: string;
  created_by_profile_id: string | null;
  user_profiles: { display_name: string } | null;
};

const QUESTION_SELECT_COLUMNS =
  "id, tenant_id, question_bank_id, type, prompt, media_path, options, correct_answer, points, difficulty, status, updated_at, created_by_profile_id, user_profiles(display_name)";

function mapQuestionRow(row: QuestionRawRow): QuestionRow {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    questionBankId: row.question_bank_id,
    type: row.type,
    prompt: row.prompt,
    mediaPath: row.media_path,
    options: row.options,
    correctAnswer: row.correct_answer,
    points: row.points,
    difficulty: row.difficulty,
    status: row.status,
    updatedAt: row.updated_at,
    createdByProfileId: row.created_by_profile_id,
    createdByDisplayName: row.user_profiles?.display_name ?? null,
  };
}

export async function fetchQuestions(
  supabase: SupabaseClientLike,
  tenantId: string,
  questionBankId: string,
): Promise<QuestionRow[]> {
  const { data, error } = await supabase
    .from("questions")
    .select(QUESTION_SELECT_COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("question_bank_id", questionBankId)
    .order("created_at");
  if (error) throw new Error("EXAMINATION_QUESTIONS_LIST_FAILED");
  return ((data ?? []) as unknown as QuestionRawRow[]).map(mapQuestionRow);
}

// Cross-bank variant for the assessment question-picker page - browsing
// questions across every bank compatible with an assessment's scope in one
// call, instead of one fetchQuestions call per bank.
export async function fetchQuestionsForBanks(
  supabase: SupabaseClientLike,
  tenantId: string,
  questionBankIds: string[],
): Promise<QuestionRow[]> {
  if (questionBankIds.length === 0) return [];
  const { data, error } = await supabase
    .from("questions")
    .select(QUESTION_SELECT_COLUMNS)
    .eq("tenant_id", tenantId)
    .in("question_bank_id", questionBankIds)
    .order("created_at");
  if (error) throw new Error("EXAMINATION_QUESTIONS_LIST_FAILED");
  return ((data ?? []) as unknown as QuestionRawRow[]).map(mapQuestionRow);
}
