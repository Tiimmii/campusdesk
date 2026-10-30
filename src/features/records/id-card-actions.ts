"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/authorization/permissions";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  bulkGenerateIdCardsSchema,
  issueOrRotateStudentQrTokenSchema,
  updateStudentPhotoSchema,
} from "@/features/records/schemas";

const PERMISSION_CODE = "records.student.manage";
const MODULE_SLUG = "records";

function studentsPath(tenantSlug: string) {
  return `/${tenantSlug}/records/students`;
}

async function authorize(tenantId: string) {
  const permission = await requirePermission({
    tenantId,
    permissionCode: PERMISSION_CODE,
    moduleSlug: MODULE_SLUG,
    allowSetupTenant: true,
  });
  if (!permission.ok) return permission;

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School tenant student records require a matching school tenant membership.",
    );
  }

  return permission;
}

// S17-2 (Story 13.2), Task 4, Subtask 4.2 - error codes are
// STUDENT_RECORD_* (000169's issue_or_rotate_student_qr_token), matching
// every other student-mutating RPC's error-code prefix in this codebase.
function mapStudentRecordRpcError(message: string): ActionResult<never> {
  if (message.includes("STUDENT_RECORD_NOT_FOUND")) {
    return fail("NOT_FOUND", "This student record could not be found.");
  }
  if (message.includes("STUDENT_RECORD_SCOPE_DENIED")) {
    return fail("FORBIDDEN", "This student is outside your assigned scope.");
  }
  if (message.includes("STUDENT_RECORD_STUDENT_NOT_ACTIVE")) {
    return fail(
      "VALIDATION_FAILED",
      "A QR code can only be issued for an active student.",
    );
  }
  if (message.includes("STUDENT_RECORD_TENANT_SUSPENDED")) {
    return fail("TENANT_SUSPENDED", "This school workspace is suspended.");
  }
  if (message.includes("STUDENT_RECORD_TENANT_NOT_ACTIVE")) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }
  if (message.includes("STUDENT_RECORD_MODULE_DISABLED")) {
    return fail("MODULE_DISABLED", "Records is not enabled for this tenant.");
  }
  if (message.includes("STUDENT_RECORD_INVALID_PHOTO_PATH")) {
    return fail(
      "VALIDATION_FAILED",
      "That photo upload didn't complete correctly - try uploading it again.",
    );
  }
  if (
    message.includes("STUDENT_RECORD_FORBIDDEN") ||
    message.includes("STUDENT_RECORD_PROFILE_REQUIRED")
  ) {
    return fail("FORBIDDEN", "You do not have permission for this action.");
  }
  return fail("INTERNAL_ERROR", "This could not be completed.");
}

type QrTokenRpcRow = { student_id: string; qr_token: string };

function qrTokenRpcRow(data: unknown): QrTokenRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (
    row &&
    typeof (row as QrTokenRpcRow).student_id === "string" &&
    typeof (row as QrTokenRpcRow).qr_token === "string"
  ) {
    return row as QrTokenRpcRow;
  }
  return null;
}

export type IssueOrRotateStudentQrTokenActionData = {
  studentId: string;
  qrToken: string;
};
export type IssueOrRotateStudentQrTokenActionState =
  ActionResult<IssueOrRotateStudentQrTokenActionData>;

// Shared core (not itself exported from this "use server" file - every
// export here must be an async Server Action, so the plain-object and
// FormData-based entry points below both delegate to this one
// implementation rather than duplicating it).
async function issueOrRotateQrTokenCore(input: {
  tenantId: string;
  tenantSlug: string;
  studentId: string;
  forceRotate: boolean;
}): Promise<IssueOrRotateStudentQrTokenActionState> {
  const parsed = issueOrRotateStudentQrTokenSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid student.");
  }

  const permission = await authorize(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "issue_or_rotate_student_qr_token",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_student_id: parsed.data.studentId,
      p_force_rotate: parsed.data.forceRotate,
    },
  );

  if (error) {
    return attachDebugDetail(
      mapStudentRecordRpcError(error.message),
      error.message,
    );
  }

  const row = qrTokenRpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "This could not be completed.");

  revalidatePath(studentsPath(parsed.data.tenantSlug));

  return ok(
    { studentId: row.student_id, qrToken: row.qr_token },
    parsed.data.forceRotate
      ? "QR code regenerated. The old card no longer works."
      : "QR code issued.",
  );
}

// Plain-object entry point - used internally by bulkGenerateIdCards below
// (forceRotate: false, "ensure issued" without disturbing an existing
// token/card).
export async function issueOrRotateStudentQrToken(input: {
  tenantId: string;
  tenantSlug: string;
  studentId: string;
  forceRotate: boolean;
}): Promise<IssueOrRotateStudentQrTokenActionState> {
  return issueOrRotateQrTokenCore(input);
}

// FormData-based entry point (useActionState shape) for
// RotateStudentQrTokenButton's CriticalActionDialog (Subtask 5.3, AC2) -
// always a forced rotate, matching this codebase's own convention of every
// row-level mutation (even a "resend invitation") running through the same
// confirm-dialog pattern.
export async function rotateStudentQrToken(
  _previousState: IssueOrRotateStudentQrTokenActionState,
  formData: FormData,
): Promise<IssueOrRotateStudentQrTokenActionState> {
  return issueOrRotateQrTokenCore({
    tenantId: String(formData.get("tenantId") ?? ""),
    tenantSlug: String(formData.get("tenantSlug") ?? ""),
    studentId: String(formData.get("studentId") ?? ""),
    forceRotate: true,
  });
}

export type BulkGenerateIdCardsActionData = {
  pdfBase64: string;
  cardCount: number;
};
export type BulkGenerateIdCardsActionState =
  ActionResult<BulkGenerateIdCardsActionData>;

type IdCardsFunctionResponse<T> =
  | { ok: true; data: T; message?: string; requestId: string }
  | {
      ok: false;
      error: { code: string; message: string; details?: unknown };
      requestId: string;
    };

type GenerateBatchFunctionData = { pdfBase64: string; cardCount: number };

// AC3 - accepts an explicit studentIds list rather than a cohort filter,
// so the SAME action serves both the students table's existing bulk-
// selection toolbar (Subtask 5.4) and a single-student "Print this card"
// action (Subtask 5.3) with no separate code path.
export async function bulkGenerateIdCards(input: {
  tenantId: string;
  tenantSlug: string;
  studentIds: string[];
}): Promise<BulkGenerateIdCardsActionState> {
  const parsed = bulkGenerateIdCardsSchema.safeParse(input);
  if (!parsed.success) {
    // Code review fix: this used to always say "Select at least one
    // student." even when the real problem was exceeding the 100-item max
    // or an invalid id - surface the schema's own per-field message.
    const message = parsed.error.issues[0]?.message ?? "Select valid students.";
    return fail("VALIDATION_FAILED", message);
  }

  const permission = await authorize(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();

  // Ensure every selected student has a token before rendering cards -
  // non-forced, so an already-issued token (and its already-printed
  // cards) is left untouched (Scope Decision 4). Code review fix: this
  // was originally a per-student loop of individual RPC calls (up to 100
  // sequential round-trips, and no rollback if a later student failed
  // partway through, leaving earlier students with a durably-issued token
  // and no card produced). issue_or_rotate_student_qr_tokens_batch does
  // the whole set in one call/one transaction - a failure on any student
  // rolls back the entire batch.
  const { error } = await supabase.rpc(
    "issue_or_rotate_student_qr_tokens_batch",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_student_ids: parsed.data.studentIds,
    },
  );
  if (error) {
    return attachDebugDetail(
      mapStudentRecordRpcError(error.message),
      error.message,
    );
  }

  let invokeResult;
  try {
    invokeResult = await supabase.functions.invoke<
      IdCardsFunctionResponse<GenerateBatchFunctionData>
    >("id-cards", {
      body: {
        action: "generate-batch",
        tenantId: parsed.data.tenantId,
        tenantSlug: parsed.data.tenantSlug,
        studentIds: parsed.data.studentIds,
      },
    });
  } catch {
    return fail(
      "INTERNAL_ERROR",
      "Could not reach the card generator. Try again.",
    );
  }

  if (invokeResult.error || !invokeResult.data) {
    return fail(
      "INTERNAL_ERROR",
      "Could not reach the card generator. Try again.",
    );
  }

  if (!invokeResult.data.ok) {
    return attachDebugDetail(
      fail("INTERNAL_ERROR", "Could not generate the ID cards. Try again."),
      invokeResult.data.error.message,
    );
  }

  return ok({
    pdfBase64: invokeResult.data.data.pdfBase64,
    cardCount: invokeResult.data.data.cardCount,
  });
}

export type UpdateStudentPhotoActionData = {
  studentId: string;
  photoPath: string | null;
};
export type UpdateStudentPhotoActionState =
  ActionResult<UpdateStudentPhotoActionData>;

type PhotoRpcRow = { student_id: string; photo_path: string | null };

function photoRpcRow(data: unknown): PhotoRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as PhotoRpcRow).student_id === "string") {
    return row as PhotoRpcRow;
  }
  return null;
}

// Photos feature (ID card follow-up): the client already uploaded the file
// directly to the student-photos bucket (browser Supabase client, same
// upload-then-persist-the-path shape BrandingForm's logo upload already
// uses) before calling this - this action's only job is validating and
// persisting the resulting path, or clearing it (photoPath: null).
export async function updateStudentPhoto(input: {
  tenantId: string;
  tenantSlug: string;
  studentId: string;
  photoPath: string | null;
}): Promise<UpdateStudentPhotoActionState> {
  const parsed = updateStudentPhotoSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid student.");
  }

  const permission = await authorize(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_student_photo", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_student_id: parsed.data.studentId,
    p_photo_path: parsed.data.photoPath,
  });

  if (error) {
    return attachDebugDetail(
      mapStudentRecordRpcError(error.message),
      error.message,
    );
  }

  const row = photoRpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "This could not be completed.");

  revalidatePath(studentsPath(parsed.data.tenantSlug));

  return ok(
    { studentId: row.student_id, photoPath: row.photo_path },
    row.photo_path ? "Photo updated." : "Photo removed.",
  );
}
