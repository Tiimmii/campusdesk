"use server";

import { revalidatePath } from "next/cache";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { attachDebugDetail, fail, ok } from "@/lib/errors/action-result";
import {
  authorizeMutation,
  formValue,
  mapAdmissionsExamRpcError,
  rpcRow,
  validationFailure,
  type AdmissionsExamActionState,
} from "@/features/admissions/exam-action-helpers";
import {
  addAdmissionsExamQuestionsSchema,
  archiveAdmissionsExamSchema,
  createAdmissionsExamSchema,
  removeAdmissionsExamQuestionSchema,
  updateAdmissionsExamSchema,
} from "@/features/admissions/exam-schemas";

export type { AdmissionsExamActionState } from "@/features/admissions/exam-action-helpers";

function examsPath(tenantSlug: string) {
  return `/${tenantSlug}/admissions/exams`;
}

// ---------------------------------------------------------------------------
// Exams
// ---------------------------------------------------------------------------

export async function createAdmissionsExam(
  _previousState: AdmissionsExamActionState,
  formData: FormData,
): Promise<AdmissionsExamActionState> {
  const parsed = createAdmissionsExamSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    title: formValue(formData, "title"),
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
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("create_admissions_exam", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_payload: {
      title: parsed.data.title,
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
    },
  });
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "The exam could not be saved.");

  revalidatePath(examsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Exam created.");
}

export async function updateAdmissionsExam(
  _previousState: AdmissionsExamActionState,
  formData: FormData,
): Promise<AdmissionsExamActionState> {
  const parsed = updateAdmissionsExamSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    title: formValue(formData, "title"),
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
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_admissions_exam", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
    p_payload: {
      title: parsed.data.title,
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
    },
  });
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "The exam could not be saved.");

  revalidatePath(examsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Exam updated.");
}

export async function archiveAdmissionsExam(
  _previousState: AdmissionsExamActionState,
  formData: FormData,
): Promise<AdmissionsExamActionState> {
  const parsed = archiveAdmissionsExamSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    confirmation: formValue(formData, "confirmation"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("archive_admissions_exam", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
  });
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "The exam could not be archived.");

  revalidatePath(examsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Exam archived.");
}

// ---------------------------------------------------------------------------
// Exam questions
// ---------------------------------------------------------------------------

// Batch-only, mirroring addAssessmentQuestions - attaches many questions in
// one add_admissions_exam_questions RPC call. The client sends one hidden
// `questionsJson` field, mirroring assessment-question-picker.tsx's
// established convention for variable-length form data.
export async function addAdmissionsExamQuestions(
  _previousState: AdmissionsExamActionState,
  formData: FormData,
): Promise<AdmissionsExamActionState> {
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

  const parsed = addAdmissionsExamQuestionsSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    admissionsExamId: formValue(formData, "admissionsExamId"),
    questions,
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("add_admissions_exam_questions", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_payload: {
      admissions_exam_id: parsed.data.admissionsExamId,
      questions: parsed.data.questions.map((question) => ({
        question_id: question.questionId,
        points_override: question.pointsOverride,
      })),
    },
  });
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam question"),
      error.message,
    );

  const rows = Array.isArray(data) ? data : [];
  const row = rpcRow(rows);
  if (!row)
    return fail("INTERNAL_ERROR", "The questions could not be attached.");

  revalidatePath(examsPath(parsed.data.tenantSlug));
  return ok(
    { id: row.id },
    `${rows.length} question${rows.length === 1 ? "" : "s"} added.`,
  );
}

export async function removeAdmissionsExamQuestion(
  _previousState: AdmissionsExamActionState,
  formData: FormData,
): Promise<AdmissionsExamActionState> {
  const parsed = removeAdmissionsExamQuestionSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "remove_admissions_exam_question",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_id: parsed.data.id,
      p_expected_updated_at: parsed.data.expectedUpdatedAt,
    },
  );
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam question"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "The question could not be removed.");

  revalidatePath(examsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Question removed.");
}
