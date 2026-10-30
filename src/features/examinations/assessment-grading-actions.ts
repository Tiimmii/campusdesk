"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { mapExaminationRpcError } from "@/features/examinations/examination-action-helpers";
import { gradeAssessmentSessionAnswerSchema } from "@/features/examinations/assessment-grading-schemas";

function formValue(formData: FormData, key: string) {
  return formData.get(key);
}

function validationFailure<T>(
  fieldErrors: Record<string, string[]>,
): ActionResult<T> {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

export type GradeAssessmentAnswerData = { id: string; score: number };
export type GradeAssessmentAnswerState =
  ActionResult<GradeAssessmentAnswerData>;

// Staff-facing, gated by examinations.assessment.grade + has_assessment_scope
// (000062) - uses the normal authenticated-caller pattern every other
// staff-facing RPC in this domain uses, NOT the service_role pattern
// reserved for 7.3's participant-facing/system-triggered RPCs.
export async function gradeAssessmentSessionAnswer(
  _previousState: GradeAssessmentAnswerState,
  formData: FormData,
): Promise<GradeAssessmentAnswerState> {
  const parsed = gradeAssessmentSessionAnswerSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    answerId: formValue(formData, "answerId"),
    score: formValue(formData, "score"),
    feedback: formValue(formData, "feedback") ?? undefined,
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "grade_assessment_session_answer",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_answer_id: parsed.data.answerId,
      p_score: parsed.data.score,
      p_feedback: parsed.data.feedback || null,
    },
  );
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "answer"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id)
    return fail("INTERNAL_ERROR", "This answer could not be graded.");

  return ok({ id: row.id, score: row.score }, "Score saved.");
}

export type AssessmentSubmissionForGrading = {
  sessionId: string;
  studentId: string;
  studentName: string;
  academicLevelId: string | null;
  academicLevelName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  entryMethod: string;
  submittedAt: string | null;
  gradingStatus: string;
  totalScore: number | null;
  // Nullable (code review fix) - get_assessment_total_points can return
  // NULL for an assessment with no scorable questions.
  maxPossibleScore: number | null;
  answeredCount: number;
  totalQuestions: number;
};

export async function listAssessmentSubmissionsForGrading(
  tenantId: string,
  tenantSlug: string,
  assessmentId: string,
): Promise<ActionResult<{ submissions: AssessmentSubmissionForGrading[] }>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "list_assessment_submissions_for_grading",
    {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
      p_assessment_id: assessmentId,
    },
  );
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment"),
      error.message,
    );

  const rows = (data ?? []) as {
    session_id: string;
    student_id: string;
    student_name: string;
    academic_level_id: string | null;
    academic_level_name: string | null;
    department_id: string | null;
    department_name: string | null;
    entry_method: string;
    submitted_at: string | null;
    grading_status: string;
    total_score: number | null;
    max_possible_score: number | null;
    answered_count: number;
    total_questions: number;
  }[];

  return ok({
    submissions: rows.map((row) => ({
      sessionId: row.session_id,
      studentId: row.student_id,
      studentName: row.student_name,
      academicLevelId: row.academic_level_id,
      academicLevelName: row.academic_level_name,
      departmentId: row.department_id,
      departmentName: row.department_name,
      entryMethod: row.entry_method,
      submittedAt: row.submitted_at,
      gradingStatus: row.grading_status,
      totalScore: row.total_score,
      maxPossibleScore: row.max_possible_score,
      answeredCount: row.answered_count,
      totalQuestions: row.total_questions,
    })),
  });
}

export type AssessmentGradingQuestion = {
  answerId: string | null;
  assessmentQuestionId: string;
  sequence: number;
  type: "single_choice" | "multiple_choice" | "true_false" | "short_answer";
  prompt: string;
  mediaPath: string | null;
  options: { id: string; text: string; mediaPath?: string }[] | null;
  correctAnswer: string | boolean | string[] | null;
  answer: string | boolean | string[] | null;
  maxScore: number;
  score: number | null;
  feedback: string | null;
};

export type AssessmentSessionForGrading = {
  sessionId: string;
  studentId: string;
  studentName: string;
  status: string;
  gradingStatus: string;
  totalScore: number | null;
  submittedAt: string | null;
  assessmentTitle: string;
  questions: AssessmentGradingQuestion[];
};

export async function getAssessmentSessionForGrading(
  tenantId: string,
  tenantSlug: string,
  sessionId: string,
): Promise<ActionResult<AssessmentSessionForGrading>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_assessment_session_for_grading",
    {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
      p_session_id: sessionId,
    },
  );
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment session"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  if (!row)
    return fail("VALIDATION_FAILED", "Choose a valid assessment session.");

  return ok({
    sessionId: row.session_id,
    studentId: row.student_id,
    studentName: row.student_name,
    status: row.status,
    gradingStatus: row.grading_status,
    totalScore: row.total_score,
    submittedAt: row.submitted_at,
    assessmentTitle: row.assessment_title,
    questions: (row.questions ?? []) as AssessmentGradingQuestion[],
  });
}
