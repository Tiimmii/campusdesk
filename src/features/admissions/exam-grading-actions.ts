"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import {
  authorizeMutation,
  formValue,
  mapAdmissionsExamRpcError,
} from "@/features/admissions/exam-action-helpers";
import {
  getAdmissionsExamSessionForGradingSchema,
  gradeAdmissionsExamSessionAnswerSchema,
  listAdmissionsExamSubmissionsForGradingSchema,
} from "@/features/admissions/exam-grading-schemas";

// Deliberately NOT the shared validationFailure from exam-action-helpers.ts
// - that helper is hardcoded to AdmissionsExamActionState's {id: string}
// success shape (every other admissions exam write action returns just an
// id), but grading returns {id, score}. Mirrors examinations/assessment-
// grading-actions.ts's own local generic validationFailure<T> for the same
// reason.
function validationFailure<T>(
  fieldErrors: Record<string, string[]>,
): ActionResult<T> {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

// Mirrors examinations/assessment-grading-actions.ts's exact shape/naming
// convention, pointed at the 000094 admissions RPCs instead (Phase 3:
// grading queue, per-submission grading detail, grade a single answer).
// Unlike the examinations version, every function here goes through
// authorizeMutation first - the established admissions-domain convention
// every admissions exam action helper already follows (see
// exam-package-actions.ts / exam-assignment-actions.ts), since
// admissions.exam.manage additionally requires the Examinations module
// active, a check requirePermission alone doesn't make - the RPCs
// themselves (resolve_admissions_exam_actor) are still the real
// authorization boundary either way.

export type GradeAdmissionsExamAnswerData = { id: string; score: number };
export type GradeAdmissionsExamAnswerState =
  ActionResult<GradeAdmissionsExamAnswerData>;

export async function gradeAdmissionsExamSessionAnswer(
  _previousState: GradeAdmissionsExamAnswerState,
  formData: FormData,
): Promise<GradeAdmissionsExamAnswerState> {
  const parsed = gradeAdmissionsExamSessionAnswerSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    answerId: formValue(formData, "answerId"),
    score: formValue(formData, "score"),
    feedback: formValue(formData, "feedback") ?? undefined,
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "grade_admissions_exam_session_answer",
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
      mapAdmissionsExamRpcError(error.message, "answer"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id)
    return fail("INTERNAL_ERROR", "This answer could not be graded.");

  return ok({ id: row.id, score: row.score }, "Score saved.");
}

export type AdmissionsExamSubmissionForGrading = {
  sessionId: string;
  prospectId: string;
  prospectName: string;
  submittedAt: string | null;
  gradingStatus: string;
  totalScore: number | null;
  // Nullable, mirrors AssessmentSubmissionForGrading's own maxPossibleScore
  // (get_assessment_total_points-equivalent subquery can return NULL for an
  // exam with no scorable questions).
  maxPossibleScore: number | null;
  answeredCount: number;
  totalQuestions: number;
};

export async function listAdmissionsExamSubmissionsForGrading(
  tenantId: string,
  tenantSlug: string,
  admissionsExamId: string,
): Promise<
  ActionResult<{ submissions: AdmissionsExamSubmissionForGrading[] }>
> {
  const parsed = listAdmissionsExamSubmissionsForGradingSchema.safeParse({
    tenantId,
    tenantSlug,
    admissionsExamId,
  });
  if (!parsed.success)
    return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
      fieldErrors: parsed.error?.flatten().fieldErrors,
    });

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "list_admissions_exam_submissions_for_grading",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_admissions_exam_id: parsed.data.admissionsExamId,
    },
  );
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam"),
      error.message,
    );

  const rows = (data ?? []) as {
    session_id: string;
    prospect_id: string;
    prospect_name: string;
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
      prospectId: row.prospect_id,
      prospectName: row.prospect_name,
      submittedAt: row.submitted_at,
      gradingStatus: row.grading_status,
      totalScore: row.total_score,
      maxPossibleScore: row.max_possible_score,
      answeredCount: row.answered_count,
      totalQuestions: row.total_questions,
    })),
  });
}

export type AdmissionsExamGradingQuestion = {
  answerId: string | null;
  // Field kept as `assessmentQuestionId` deliberately, not renamed - the
  // live, already-pushed get_admissions_exam_session_for_grading (000094)
  // builds this jsonb key verbatim (matches AdmissionsExamSessionQuestion's
  // own precedent in exam-session-actions.ts for the same reason: editing
  // the migration is off-limits here).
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

export type AdmissionsExamSessionForGrading = {
  sessionId: string;
  prospectId: string;
  prospectName: string;
  status: string;
  gradingStatus: string;
  totalScore: number | null;
  submittedAt: string | null;
  examTitle: string;
  questions: AdmissionsExamGradingQuestion[];
};

export async function getAdmissionsExamSessionForGrading(
  tenantId: string,
  tenantSlug: string,
  sessionId: string,
): Promise<ActionResult<AdmissionsExamSessionForGrading>> {
  const parsed = getAdmissionsExamSessionForGradingSchema.safeParse({
    tenantId,
    tenantSlug,
    sessionId,
  });
  if (!parsed.success)
    return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
      fieldErrors: parsed.error?.flatten().fieldErrors,
    });

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_admissions_exam_session_for_grading",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_session_id: parsed.data.sessionId,
    },
  );
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam session"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return fail("VALIDATION_FAILED", "Choose a valid exam session.");

  return ok({
    sessionId: row.session_id,
    prospectId: row.prospect_id,
    prospectName: row.prospect_name,
    status: row.status,
    gradingStatus: row.grading_status,
    totalScore: row.total_score,
    submittedAt: row.submitted_at,
    examTitle: row.exam_title,
    questions: (row.questions ?? []) as AdmissionsExamGradingQuestion[],
  });
}
