"use server";

import { revalidatePath } from "next/cache";

import { attachDebugDetail, fail, ok } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  authorizeMutation,
  formValue,
  mapExaminationRpcError,
  rpcRow,
  validationFailure,
  type ExaminationActionState,
} from "@/features/examinations/examination-action-helpers";
import {
  archiveQuestionBankSchema,
  archiveQuestionSchema,
  createQuestionBankSchema,
  createQuestionSchema,
  deleteQuestionBankSchema,
  deleteQuestionSchema,
  updateQuestionBankSchema,
  updateQuestionSchema,
} from "@/features/examinations/examination-schemas";

export type { ExaminationActionState } from "@/features/examinations/examination-action-helpers";

const PERMISSION_CODE = "examinations.question_bank.manage";

function questionBanksPath(tenantSlug: string) {
  return `/${tenantSlug}/examinations/question-banks`;
}

// ---------------------------------------------------------------------------
// Question banks
// ---------------------------------------------------------------------------

export async function createQuestionBank(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsed = createQuestionBankSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    name: formValue(formData, "name"),
    description: formValue(formData, "description"),
    subjectId: formValue(formData, "subjectId"),
    academicLevelId: formValue(formData, "academicLevelId"),
    departmentId: formValue(formData, "departmentId"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE,
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("create_question_bank", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_payload: {
      name: parsed.data.name,
      description: parsed.data.description,
      subject_id: parsed.data.subjectId,
      academic_level_id: parsed.data.academicLevelId,
      department_id: parsed.data.departmentId,
    },
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "question bank"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The question bank could not be saved.");

  revalidatePath(questionBanksPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Question bank created.");
}

export async function updateQuestionBank(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsed = updateQuestionBankSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    name: formValue(formData, "name"),
    description: formValue(formData, "description"),
    subjectId: formValue(formData, "subjectId"),
    academicLevelId: formValue(formData, "academicLevelId"),
    departmentId: formValue(formData, "departmentId"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE,
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_question_bank", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
    p_payload: {
      name: parsed.data.name,
      description: parsed.data.description,
      subject_id: parsed.data.subjectId,
      academic_level_id: parsed.data.academicLevelId,
      department_id: parsed.data.departmentId,
    },
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "question bank"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The question bank could not be saved.");

  revalidatePath(questionBanksPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Question bank updated.");
}

export async function archiveQuestionBank(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsed = archiveQuestionBankSchema.safeParse({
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
  const { data, error } = await supabase.rpc("archive_question_bank", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "question bank"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The question bank could not be archived.");

  revalidatePath(questionBanksPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Question bank archived.");
}

export async function deleteQuestionBank(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsed = deleteQuestionBankSchema.safeParse({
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
  const { data, error } = await supabase.rpc("delete_question_bank", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "question bank"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The question bank could not be deleted.");

  revalidatePath(questionBanksPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Question bank deleted.");
}

// ---------------------------------------------------------------------------
// Questions
//
// Multiple_choice's options array doesn't fit a flat FormData scalar, so
// the dialog serializes it as a JSON string (an `optionsJson` hidden
// input) and this action parses it back before handing off to the
// discriminated-union Zod schema — this keeps the established
// useActionState + <form action> + PendingButton pattern intact instead of
// switching to an ad-hoc object-argument Server Action for this one case.
// `correctAnswer` itself is always a plain (non-JSON) hidden field: a
// string option-id for multiple_choice, "true"/"false" for true_false.
// ---------------------------------------------------------------------------

type ParsedQuestionForm =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; field: string; error: string };

function parseQuestionFormData(formData: FormData): ParsedQuestionForm {
  const type = formValue(formData, "type");
  const base: Record<string, unknown> = {
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    questionBankId: formValue(formData, "questionBankId"),
    type,
    prompt: formValue(formData, "prompt"),
    mediaPath: formValue(formData, "mediaPath"),
    difficulty: formValue(formData, "difficulty"),
  };
  const id = formValue(formData, "id");
  if (id) base.id = id;
  const expectedUpdatedAt = formValue(formData, "expectedUpdatedAt");
  if (expectedUpdatedAt) base.expectedUpdatedAt = expectedUpdatedAt;

  if (type === "single_choice" || type === "multiple_choice") {
    const optionsRaw = formValue(formData, "optionsJson");
    try {
      base.options =
        typeof optionsRaw === "string" ? JSON.parse(optionsRaw) : [];
    } catch {
      return {
        ok: false,
        field: "options",
        error: "Options data was corrupted. Re-add the options and try again.",
      };
    }
    if (type === "single_choice") {
      base.correctAnswer = formValue(formData, "correctAnswer");
    } else {
      const correctAnswerRaw = formValue(formData, "correctAnswerJson");
      try {
        base.correctAnswer =
          typeof correctAnswerRaw === "string"
            ? JSON.parse(correctAnswerRaw)
            : [];
      } catch {
        return {
          ok: false,
          field: "correctAnswer",
          error:
            "Correct answer data was corrupted. Re-select the correct options and try again.",
        };
      }
    }
  } else if (type === "true_false") {
    const rawAnswer = formValue(formData, "correctAnswer");
    if (rawAnswer !== "true" && rawAnswer !== "false") {
      return {
        ok: false,
        field: "correctAnswer",
        error: "Choose True or False.",
      };
    }
    base.correctAnswer = rawAnswer === "true";
  }

  return { ok: true, data: base };
}

export async function createQuestion(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsedForm = parseQuestionFormData(formData);
  if (!parsedForm.ok) {
    return validationFailure({ [parsedForm.field]: [parsedForm.error] });
  }
  const parsed = createQuestionSchema.safeParse(parsedForm.data);
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE,
  );
  if (!permission.ok) return permission;

  // options/correct_answer are deliberately OMITTED (not set to a literal
  // null) when the type doesn't use them - a Postgres jsonb `null` stored
  // under a key is NOT the same as the key being absent. p_payload->'options'
  // (the jsonb-returning arrow, used by the RPC) returns a jsonb `null`
  // value for an explicit `options: null` key, and `is not null` is TRUE
  // for that jsonb null - it's only genuine SQL NULL when the key is
  // missing entirely. Setting `options: null` here previously made every
  // true_false/short_answer question fail EXAMINATION_QUESTION_INVALID_OPTIONS
  // unconditionally, since the RPC's `if v_options is not null then raise`
  // guard for those types always saw a non-SQL-NULL jsonb null.
  const payload: Record<string, unknown> = {
    question_bank_id: parsed.data.questionBankId,
    type: parsed.data.type,
    prompt: parsed.data.prompt,
    media_path: parsed.data.mediaPath ?? null,
    // Points are no longer authored on the question itself - always 1
    // internally; real per-assessment points come from the required
    // pointsOverride set when the question is attached to an assessment.
    points: 1,
    difficulty: parsed.data.difficulty,
  };
  if (
    parsed.data.type === "single_choice" ||
    parsed.data.type === "multiple_choice"
  ) {
    payload.options = parsed.data.options;
    payload.correct_answer = parsed.data.correctAnswer;
  } else if (parsed.data.type === "true_false") {
    payload.correct_answer = parsed.data.correctAnswer;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("create_question", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_payload: payload,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "question"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "The question could not be saved.");

  revalidatePath(questionBanksPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Question created.");
}

export async function updateQuestion(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsedForm = parseQuestionFormData(formData);
  if (!parsedForm.ok) {
    return validationFailure({ [parsedForm.field]: [parsedForm.error] });
  }
  const parsed = updateQuestionSchema.safeParse(parsedForm.data);
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    PERMISSION_CODE,
  );
  if (!permission.ok) return permission;

  // See the identical comment in createQuestion above - options/correct_answer
  // must be OMITTED, not set to a literal null, for types that don't use
  // them (a jsonb null stored under a key is not SQL NULL to `->`).
  const payload: Record<string, unknown> = {
    type: parsed.data.type,
    prompt: parsed.data.prompt,
    media_path: parsed.data.mediaPath ?? null,
    points: 1,
    difficulty: parsed.data.difficulty,
  };
  if (
    parsed.data.type === "single_choice" ||
    parsed.data.type === "multiple_choice"
  ) {
    payload.options = parsed.data.options;
    payload.correct_answer = parsed.data.correctAnswer;
  } else if (parsed.data.type === "true_false") {
    payload.correct_answer = parsed.data.correctAnswer;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_question", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
    p_payload: payload,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "question"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "The question could not be saved.");

  revalidatePath(questionBanksPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Question updated.");
}

export async function archiveQuestion(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsed = archiveQuestionSchema.safeParse({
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
  const { data, error } = await supabase.rpc("archive_question", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "question"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The question could not be archived.");

  revalidatePath(questionBanksPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Question archived.");
}

export async function deleteQuestion(
  _previousState: ExaminationActionState,
  formData: FormData,
): Promise<ExaminationActionState> {
  const parsed = deleteQuestionSchema.safeParse({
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
  const { data, error } = await supabase.rpc("delete_question", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "question"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "The question could not be deleted.");

  revalidatePath(questionBanksPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Question deleted.");
}
