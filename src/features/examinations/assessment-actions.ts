"use server";

import { revalidatePath } from "next/cache";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { attachDebugDetail, fail, ok } from "@/lib/errors/action-result";
import {
  triggerAssessmentRevoked,
  triggerAssessmentScheduled,
} from "@/lib/inngest/functions/assessment-status-transitions";
import { triggerPendingNotificationEmails } from "@/features/notifications/trigger";
import {
  authorizeMutation,
  formValue,
  mapExaminationRpcError,
  rpcRow,
  validationFailure,
  type ExaminationActionState,
} from "@/features/examinations/examination-action-helpers";
import {
  addAssessmentQuestionSchema,
  addAssessmentQuestionsSchema,
  archiveAssessmentSchema,
  createAssessmentSchema,
  deleteAssessmentSchema,
  removeAssessmentQuestionSchema,
  reviewAssessmentSchema,
  submitAssessmentForReviewSchema,
  updateAssessmentQuestionSchema,
  updateAssessmentSchema,
} from "@/features/examinations/examination-schemas";

export type { ExaminationActionState } from "@/features/examinations/examination-action-helpers";

const PERMISSION_CODE = "examinations.assessment.manage";

function assessmentsPath(tenantSlug: string) {
  return `/${tenantSlug}/examinations/assessments`;
}

// S11-3 (Story 7.3): best-effort - a failure to schedule/cancel the
// background status-transition workflow must never fail the assessment
// save itself (the assessment is already persisted in the DB regardless).
// triggerAssessmentRevoked is sent unconditionally on every update/archive/
// delete (cancels any prior pending run, a harmless no-op if none exists)
// before conditionally starting a fresh one - this correctly handles every
// transition (draft->scheduled, scheduled->draft, or a reschedule with
// different dates) without needing the RPC to report the previous status.
async function syncAssessmentStatusWorkflow(input: {
  assessmentId: string;
  tenantId: string;
  status: string;
  scheduledOpensAt?: string;
  scheduledClosesAt?: string;
  revokeFirst: boolean;
}) {
  try {
    if (input.revokeFirst) {
      await triggerAssessmentRevoked(input.assessmentId, input.tenantId);
    }
    if (
      input.status === "scheduled" &&
      input.scheduledOpensAt &&
      input.scheduledClosesAt
    ) {
      await triggerAssessmentScheduled({
        assessmentId: input.assessmentId,
        tenantId: input.tenantId,
        scheduledOpensAt: input.scheduledOpensAt,
        scheduledClosesAt: input.scheduledClosesAt,
      });
    }
  } catch (error) {
    console.error(
      `[examinations] assessment status workflow sync failed for assessment ${input.assessmentId}:`,
      error,
    );
  }
}

// ---------------------------------------------------------------------------
// Assessments
// ---------------------------------------------------------------------------

export async function createAssessment(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsed = createAssessmentSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    title: formValue(formData, "title"),
    subjectId: formValue(formData, "subjectId"),
    academicLevelId: formValue(formData, "academicLevelId"),
    departmentId: formValue(formData, "departmentId"),
    durationMinutes: formValue(formData, "durationMinutes"),
    status: formValue(formData, "status"),
    scheduledOpensAt: formValue(formData, "scheduledOpensAt"),
    scheduledClosesAt: formValue(formData, "scheduledClosesAt"),
    passingScore: formValue(formData, "passingScore"),
    randomizeQuestions: formValue(formData, "randomizeQuestions"),
    randomizeOptions: formValue(formData, "randomizeOptions"),
    questionPickCount: formValue(formData, "questionPickCount"),
    enableProctoring: formValue(formData, "enableProctoring"),
    revealResultsImmediately: formValue(formData, "revealResultsImmediately"),
    accessCodeOnly: formValue(formData, "accessCodeOnly"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE,
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("create_assessment", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_payload: {
      title: parsed.data.title,
      subject_id: parsed.data.subjectId,
      academic_level_id: parsed.data.academicLevelId,
      department_id: parsed.data.departmentId,
      duration_minutes: parsed.data.durationMinutes,
      status: parsed.data.status,
      scheduled_opens_at: parsed.data.scheduledOpensAt ?? null,
      scheduled_closes_at: parsed.data.scheduledClosesAt ?? null,
      passing_score: parsed.data.passingScore ?? null,
      randomize_questions: parsed.data.randomizeQuestions,
      randomize_options: parsed.data.randomizeOptions,
      question_pick_count: parsed.data.questionPickCount ?? null,
      enable_proctoring: parsed.data.enableProctoring,
      reveal_results_immediately: parsed.data.revealResultsImmediately,
      access_code_only: parsed.data.accessCodeOnly,
    },
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "The assessment could not be saved.");

  await syncAssessmentStatusWorkflow({
    assessmentId: row.id,
    tenantId: parsed.data.tenantId,
    status: parsed.data.status,
    scheduledOpensAt: parsed.data.scheduledOpensAt,
    scheduledClosesAt: parsed.data.scheduledClosesAt,
    revokeFirst: false,
  });

  revalidatePath(assessmentsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Assessment created.");
}

export async function updateAssessment(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsed = updateAssessmentSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    title: formValue(formData, "title"),
    subjectId: formValue(formData, "subjectId"),
    academicLevelId: formValue(formData, "academicLevelId"),
    departmentId: formValue(formData, "departmentId"),
    durationMinutes: formValue(formData, "durationMinutes"),
    status: formValue(formData, "status"),
    scheduledOpensAt: formValue(formData, "scheduledOpensAt"),
    scheduledClosesAt: formValue(formData, "scheduledClosesAt"),
    passingScore: formValue(formData, "passingScore"),
    randomizeQuestions: formValue(formData, "randomizeQuestions"),
    randomizeOptions: formValue(formData, "randomizeOptions"),
    questionPickCount: formValue(formData, "questionPickCount"),
    enableProctoring: formValue(formData, "enableProctoring"),
    revealResultsImmediately: formValue(formData, "revealResultsImmediately"),
    accessCodeOnly: formValue(formData, "accessCodeOnly"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE,
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_assessment", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
    p_payload: {
      title: parsed.data.title,
      subject_id: parsed.data.subjectId,
      academic_level_id: parsed.data.academicLevelId,
      department_id: parsed.data.departmentId,
      duration_minutes: parsed.data.durationMinutes,
      status: parsed.data.status,
      scheduled_opens_at: parsed.data.scheduledOpensAt ?? null,
      scheduled_closes_at: parsed.data.scheduledClosesAt ?? null,
      passing_score: parsed.data.passingScore ?? null,
      randomize_questions: parsed.data.randomizeQuestions,
      randomize_options: parsed.data.randomizeOptions,
      question_pick_count: parsed.data.questionPickCount ?? null,
      enable_proctoring: parsed.data.enableProctoring,
      reveal_results_immediately: parsed.data.revealResultsImmediately,
      access_code_only: parsed.data.accessCodeOnly,
    },
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "The assessment could not be saved.");

  await syncAssessmentStatusWorkflow({
    assessmentId: row.id,
    tenantId: parsed.data.tenantId,
    status: parsed.data.status,
    scheduledOpensAt: parsed.data.scheduledOpensAt,
    scheduledClosesAt: parsed.data.scheduledClosesAt,
    revokeFirst: true,
  });

  revalidatePath(assessmentsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Assessment updated.");
}

export async function archiveAssessment(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsed = archiveAssessmentSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    confirmation: formValue(formData, "confirmation"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE,
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("archive_assessment", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The assessment could not be archived.");

  await syncAssessmentStatusWorkflow({
    assessmentId: row.id,
    tenantId: parsed.data.tenantId,
    status: "archived",
    revokeFirst: true,
  });

  revalidatePath(assessmentsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Assessment archived.");
}

export async function deleteAssessment(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsed = deleteAssessmentSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    confirmation: formValue(formData, "confirmation"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE,
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("delete_assessment", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The assessment could not be deleted.");

  await syncAssessmentStatusWorkflow({
    assessmentId: row.id,
    tenantId: parsed.data.tenantId,
    status: "deleted",
    revokeFirst: true,
  });

  revalidatePath(assessmentsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Assessment deleted.");
}

// ---------------------------------------------------------------------------
// Review
//
// Neither RPC changes `status` (both only operate on a still-draft
// assessment), so unlike archive/delete/update above, there is no
// syncAssessmentStatusWorkflow call here - nothing about the Inngest
// scheduling workflow needs to react to a review-status-only change.
// ---------------------------------------------------------------------------

export async function submitAssessmentForReview(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsed = submitAssessmentForReviewSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE,
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("submit_assessment_for_review", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail(
      "INTERNAL_ERROR",
      "The assessment could not be submitted for review.",
    );

  revalidatePath(assessmentsPath(parsed.data.tenantSlug));

  // Post-launch enhancement: submit_assessment_for_review (000165) now
  // creates an in-app 'examination' notification for every other active
  // school_administrator/hod inside its own transaction - this finds and
  // sends the email half, mirroring publishAssessmentResults' own
  // established call-site pattern exactly.
  await triggerPendingNotificationEmails(
    supabase,
    parsed.data.tenantId,
    "examination",
    row.id,
  );

  return ok({ id: row.id }, "Submitted for review.");
}

export async function reviewAssessment(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsed = reviewAssessmentSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    decision: formValue(formData, "decision"),
    notes: formValue(formData, "notes"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  // Deliberately not the shared PERMISSION_CODE const - review requires
  // examinations.assessment.approve specifically, a narrower permission
  // than .manage (granted to school_administrator/hod, not teacher).
  const permission = await authorizeMutation(
    parsed.data.tenantId,
    "examinations.assessment.approve",
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("review_assessment", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
    p_decision: parsed.data.decision,
    p_notes: parsed.data.notes ?? null,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The review decision could not be saved.");

  revalidatePath(assessmentsPath(parsed.data.tenantSlug));

  // Live user follow-up (2026-09-05): review_assessment (000167) now also
  // creates an in-app 'examination' notification for the assessment's
  // creator on both outcomes - trigger its email half the same way
  // submitAssessmentForReview already does below.
  await triggerPendingNotificationEmails(
    supabase,
    parsed.data.tenantId,
    "examination",
    row.id,
  );

  return ok(
    { id: row.id },
    parsed.data.decision === "approved"
      ? "Assessment approved."
      : "Changes requested.",
  );
}

// ---------------------------------------------------------------------------
// Assessment questions
// ---------------------------------------------------------------------------

export async function addAssessmentQuestion(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsed = addAssessmentQuestionSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    assessmentId: formValue(formData, "assessmentId"),
    questionId: formValue(formData, "questionId"),
    sequence: formValue(formData, "sequence"),
    pointsOverride: formValue(formData, "pointsOverride"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE,
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("add_assessment_question", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_payload: {
      assessment_id: parsed.data.assessmentId,
      question_id: parsed.data.questionId,
      sequence: parsed.data.sequence,
      points_override: parsed.data.pointsOverride ?? null,
    },
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment question"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The question could not be attached.");

  revalidatePath(assessmentsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Question added.");
}

// Batch variant for the question-picker page - attaches many questions in
// one add_assessment_questions RPC call instead of one addAssessmentQuestion
// round trip per question. The client sends one hidden `questionsJson`
// field (mirrors question-form-dialog.tsx's established optionsJson/
// correctAnswerJson convention for variable-length form data).
export async function addAssessmentQuestions(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const questionsRaw = formValue(formData, "questionsJson");
  let questions: unknown;
  try {
    questions =
      typeof questionsRaw === "string" ? JSON.parse(questionsRaw) : [];
  } catch {
    return validationFailure({
      questions: ["Selection data was corrupted. Reselect and try again."],
    });
  }

  const parsed = addAssessmentQuestionsSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    assessmentId: formValue(formData, "assessmentId"),
    questions,
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE,
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("add_assessment_questions", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_payload: {
      assessment_id: parsed.data.assessmentId,
      questions: parsed.data.questions.map((question) => ({
        question_id: question.questionId,
        points_override: question.pointsOverride,
      })),
    },
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment question"),
      error.message,
    );

  const rows = Array.isArray(data) ? data : [];
  const row = rpcRow(rows);
  if (!row)
    return fail("INTERNAL_ERROR", "The questions could not be attached.");

  revalidatePath(assessmentsPath(parsed.data.tenantSlug));
  return ok(
    { id: row.id },
    `${rows.length} question${rows.length === 1 ? "" : "s"} added.`,
  );
}

export async function updateAssessmentQuestion(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsed = updateAssessmentQuestionSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    sequence: formValue(formData, "sequence"),
    pointsOverride: formValue(formData, "pointsOverride"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE,
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_assessment_question", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
    p_payload: {
      sequence: parsed.data.sequence,
      points_override: parsed.data.pointsOverride ?? null,
    },
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment question"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "The question could not be updated.");

  revalidatePath(assessmentsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Question updated.");
}

export async function removeAssessmentQuestion(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsed = removeAssessmentQuestionSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE,
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("remove_assessment_question", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment question"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "The question could not be removed.");

  revalidatePath(assessmentsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Question removed.");
}
