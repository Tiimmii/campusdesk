// Client-safe (no "server-only" import) so the exam workspace (a Client
// Component) can fetch and refetch after mutations via the browser Supabase
// client, mirroring examinations/assessment-list-query.ts's exact pattern.
// Unpaginated on purpose - a tenant's admissions exam count is expected to
// be small, matching assessments' own precedent. No subject/academicLevel/
// department/reviewStatus/resultsPublishedAt fields - admissions_exams
// carries none of those (see 000091's header comment).
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type AdmissionsExamStatus =
  | "draft"
  | "scheduled"
  | "active"
  | "completed"
  | "archived";

export type AdmissionsExamRow = {
  id: string;
  tenantId: string;
  title: string;
  durationMinutes: number;
  status: AdmissionsExamStatus;
  scheduledOpensAt: string | null;
  scheduledClosesAt: string | null;
  passingScore: number | null;
  updatedAt: string;
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  questionPickCount: number | null;
  enableProctoring: boolean;
  revealResultsImmediately: boolean;
  createdByProfileId: string | null;
  createdByDisplayName: string | null;
};

export const ADMISSIONS_EXAM_STATUS_LABELS: Record<
  AdmissionsExamRow["status"],
  string
> = {
  draft: "Draft",
  scheduled: "Scheduled",
  active: "Active",
  completed: "Completed",
  archived: "Archived",
};

export function isAdmissionsExamEditable(status: AdmissionsExamRow["status"]) {
  return status === "draft" || status === "scheduled";
}

type AdmissionsExamRawRow = {
  id: string;
  tenant_id: string;
  title: string;
  duration_minutes: number;
  status: AdmissionsExamRow["status"];
  scheduled_opens_at: string | null;
  scheduled_closes_at: string | null;
  passing_score: number | null;
  updated_at: string;
  randomize_questions: boolean;
  randomize_options: boolean;
  question_pick_count: number | null;
  enable_proctoring: boolean;
  reveal_results_immediately: boolean;
  created_by_profile_id: string | null;
  user_profiles: { display_name: string } | null;
};

const ADMISSIONS_EXAM_SELECT_COLUMNS =
  "id, tenant_id, title, duration_minutes, status, scheduled_opens_at, scheduled_closes_at, passing_score, updated_at, randomize_questions, randomize_options, question_pick_count, enable_proctoring, reveal_results_immediately, created_by_profile_id, user_profiles(display_name)";

function mapAdmissionsExamRow(row: AdmissionsExamRawRow): AdmissionsExamRow {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    title: row.title,
    durationMinutes: row.duration_minutes,
    status: row.status,
    scheduledOpensAt: row.scheduled_opens_at,
    scheduledClosesAt: row.scheduled_closes_at,
    passingScore: row.passing_score,
    updatedAt: row.updated_at,
    randomizeQuestions: row.randomize_questions,
    randomizeOptions: row.randomize_options,
    questionPickCount: row.question_pick_count,
    enableProctoring: row.enable_proctoring,
    revealResultsImmediately: row.reveal_results_immediately,
    createdByProfileId: row.created_by_profile_id,
    createdByDisplayName: row.user_profiles?.display_name ?? null,
  };
}

export async function fetchAdmissionsExams(
  supabase: SupabaseClientLike,
  tenantId: string,
): Promise<AdmissionsExamRow[]> {
  const { data, error } = await supabase
    .from("admissions_exams")
    .select(ADMISSIONS_EXAM_SELECT_COLUMNS)
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });
  if (error) throw new Error("ADMISSIONS_EXAMS_LIST_FAILED");
  return ((data ?? []) as unknown as AdmissionsExamRawRow[]).map(
    mapAdmissionsExamRow,
  );
}
