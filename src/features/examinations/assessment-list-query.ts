// Client-safe (no "server-only" import) so the assessment workspace (a
// Client Component) can fetch and refetch after mutations via the browser
// Supabase client, mirroring question-bank-list-query.ts's exact pattern.
// Unpaginated on purpose - no list RPC exists (Resolved Decision 15): a
// tenant's assessment count is expected to be small, matching
// question_banks' own precedent.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type {
  AssessmentStatus,
  ReviewDecision,
} from "@/features/examinations/examination-schemas";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type AssessmentReviewStatus =
  | "not_submitted"
  | "pending_review"
  | ReviewDecision;

export type AssessmentRow = {
  id: string;
  tenantId: string;
  title: string;
  subjectId: string;
  subjectName: string;
  academicLevelId: string | null;
  academicLevelName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  durationMinutes: number;
  status: AssessmentStatus | "active" | "completed" | "archived";
  scheduledOpensAt: string | null;
  scheduledClosesAt: string | null;
  passingScore: number | null;
  updatedAt: string;
  resultsPublishedAt: string | null;
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  questionPickCount: number | null;
  enableProctoring: boolean;
  revealResultsImmediately: boolean;
  accessCodeOnly: boolean;
  reviewStatus: AssessmentReviewStatus;
  reviewNotes: string | null;
  createdByProfileId: string | null;
  createdByDisplayName: string | null;
};

// Single shared source of truth for status display/editability (code
// review follow-up: assessment-dialogs.tsx and assessment-workspace.tsx
// previously each defined their own same-named STATUS_LABELS constant
// with different key sets - a "forgot to update the other one" trap).
export const ASSESSMENT_STATUS_LABELS: Record<AssessmentRow["status"], string> =
  {
    draft: "Draft",
    scheduled: "Scheduled",
    active: "Active",
    completed: "Completed",
    archived: "Archived",
  };

export const REVIEW_STATUS_LABELS: Record<AssessmentReviewStatus, string> = {
  not_submitted: "Not submitted",
  pending_review: "Pending review",
  approved: "Approved",
  changes_requested: "Changes requested",
};

export function isAssessmentEditable(status: AssessmentRow["status"]) {
  return status === "draft" || status === "scheduled";
}

type AssessmentRawRow = {
  id: string;
  tenant_id: string;
  title: string;
  subject_id: string;
  academic_level_id: string | null;
  department_id: string | null;
  duration_minutes: number;
  status: AssessmentRow["status"];
  scheduled_opens_at: string | null;
  scheduled_closes_at: string | null;
  passing_score: number | null;
  updated_at: string;
  results_published_at: string | null;
  randomize_questions: boolean;
  randomize_options: boolean;
  question_pick_count: number | null;
  enable_proctoring: boolean;
  reveal_results_immediately: boolean;
  access_code_only: boolean;
  review_status: AssessmentReviewStatus;
  review_notes: string | null;
  created_by_profile_id: string | null;
  subjects: { name: string } | null;
  academic_levels: { name: string } | null;
  departments: { name: string } | null;
  user_profiles: { display_name: string } | null;
};

const ASSESSMENT_SELECT_COLUMNS =
  "id, tenant_id, title, subject_id, academic_level_id, department_id, duration_minutes, status, scheduled_opens_at, scheduled_closes_at, passing_score, updated_at, results_published_at, randomize_questions, randomize_options, question_pick_count, enable_proctoring, reveal_results_immediately, access_code_only, review_status, review_notes, created_by_profile_id, subjects(name), academic_levels(name), departments(name), user_profiles(display_name)";

function mapAssessmentRow(row: AssessmentRawRow): AssessmentRow {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    title: row.title,
    subjectId: row.subject_id,
    subjectName: row.subjects?.name ?? "Unknown subject",
    academicLevelId: row.academic_level_id,
    academicLevelName: row.academic_levels?.name ?? null,
    departmentId: row.department_id,
    departmentName: row.departments?.name ?? null,
    durationMinutes: row.duration_minutes,
    status: row.status,
    scheduledOpensAt: row.scheduled_opens_at,
    scheduledClosesAt: row.scheduled_closes_at,
    passingScore: row.passing_score,
    updatedAt: row.updated_at,
    resultsPublishedAt: row.results_published_at,
    randomizeQuestions: row.randomize_questions,
    randomizeOptions: row.randomize_options,
    questionPickCount: row.question_pick_count,
    enableProctoring: row.enable_proctoring,
    revealResultsImmediately: row.reveal_results_immediately,
    accessCodeOnly: row.access_code_only,
    reviewStatus: row.review_status,
    reviewNotes: row.review_notes,
    createdByProfileId: row.created_by_profile_id,
    createdByDisplayName: row.user_profiles?.display_name ?? null,
  };
}

export async function fetchAssessments(
  supabase: SupabaseClientLike,
  tenantId: string,
): Promise<AssessmentRow[]> {
  const { data, error } = await supabase
    .from("assessments")
    .select(ASSESSMENT_SELECT_COLUMNS)
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });
  if (error) throw new Error("EXAMINATION_ASSESSMENTS_LIST_FAILED");
  return ((data ?? []) as unknown as AssessmentRawRow[]).map(mapAssessmentRow);
}

// Single-row variant for the question-picker page (a dedicated detail
// page, unlike the list-only workspace this file otherwise serves).
export async function fetchAssessmentById(
  supabase: SupabaseClientLike,
  tenantId: string,
  assessmentId: string,
): Promise<AssessmentRow | null> {
  const { data, error } = await supabase
    .from("assessments")
    .select(ASSESSMENT_SELECT_COLUMNS)
    .eq("tenant_id", tenantId)
    .eq("id", assessmentId)
    .maybeSingle();
  if (error) throw new Error("EXAMINATION_ASSESSMENTS_LIST_FAILED");
  return data ? mapAssessmentRow(data as unknown as AssessmentRawRow) : null;
}
