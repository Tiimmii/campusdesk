"use server";

import { revalidatePath } from "next/cache";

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
  mapAttendanceRpcError,
} from "@/features/attendance/attendance-action-helpers";
import {
  enrollStudentFingerprintSchema,
  revokeStudentFingerprintEnrollmentSchema,
} from "@/features/attendance/schemas";

function attendancePath(tenantSlug: string) {
  return `/${tenantSlug}/attendance`;
}

export type EnrollStudentFingerprintActionData = {
  studentId: string;
  enrolledAt: string;
};
export type EnrollStudentFingerprintActionState =
  ActionResult<EnrollStudentFingerprintActionData>;

type EnrollRpcRow = { student_id: string; enrolled_at: string };

function enrollRpcRow(data: unknown): EnrollRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (
    row &&
    typeof (row as EnrollRpcRow).student_id === "string" &&
    typeof (row as EnrollRpcRow).enrolled_at === "string"
  ) {
    return row as EnrollRpcRow;
  }
  return null;
}

// Task 4, Subtask 4.1/4.2 - FormData-based (useActionState), matching this
// codebase's own dialog-form convention. p_consent_confirmed is a real
// boolean the RPC checks server-side (AC3) - the checkbox additionally
// gates the submit button client-side (Subtask 4.2's own instruction), so
// this is defense in depth, not the only gate.
export async function enrollStudentFingerprint(
  _previousState: EnrollStudentFingerprintActionState,
  formData: FormData,
): Promise<EnrollStudentFingerprintActionState> {
  const parsed = enrollStudentFingerprintSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    studentId: formValue(formData, "studentId"),
    consentConfirmed: formValue(formData, "consentConfirmed") === "on",
    capture: formValue(formData, "capture"),
  });
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
      fieldErrors,
    });
  }

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    "attendance.record.manage",
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("enroll_student_fingerprint", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_student_id: parsed.data.studentId,
    p_consent_confirmed: parsed.data.consentConfirmed,
    p_capture: parsed.data.capture,
  });

  if (error) {
    return attachDebugDetail(
      mapAttendanceRpcError(error.message),
      error.message,
    );
  }

  const row = enrollRpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "This could not be saved.");

  revalidatePath(attendancePath(parsed.data.tenantSlug));

  return ok(
    { studentId: row.student_id, enrolledAt: row.enrolled_at },
    "Fingerprint enrolled.",
  );
}

export type RevokeStudentFingerprintEnrollmentActionData = {
  studentId: string;
  deleted: boolean;
};
export type RevokeStudentFingerprintEnrollmentActionState =
  ActionResult<RevokeStudentFingerprintEnrollmentActionData>;

type RevokeRpcRow = { student_id: string; deleted: boolean };

function revokeRpcRow(data: unknown): RevokeRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (
    row &&
    typeof (row as RevokeRpcRow).student_id === "string" &&
    typeof (row as RevokeRpcRow).deleted === "boolean"
  ) {
    return row as RevokeRpcRow;
  }
  return null;
}

// Task 4, Subtask 4.3 - hard delete (Scope Decision 9), matching
// CriticalActionDialog's own explicit "this cannot be undone" framing.
export async function revokeStudentFingerprintEnrollment(
  _previousState: RevokeStudentFingerprintEnrollmentActionState,
  formData: FormData,
): Promise<RevokeStudentFingerprintEnrollmentActionState> {
  const parsed = revokeStudentFingerprintEnrollmentSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    studentId: formValue(formData, "studentId"),
  });
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid student.");
  }

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    "attendance.record.manage",
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "revoke_student_fingerprint_enrollment",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_student_id: parsed.data.studentId,
    },
  );

  if (error) {
    return attachDebugDetail(
      mapAttendanceRpcError(error.message),
      error.message,
    );
  }

  const row = revokeRpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "This could not be saved.");

  revalidatePath(attendancePath(parsed.data.tenantSlug));

  return ok(
    { studentId: row.student_id, deleted: row.deleted },
    "Fingerprint enrollment removed.",
  );
}

export type FingerprintEnrollmentCandidate = {
  studentId: string;
  firstName: string;
  lastName: string;
  admissionNumber: string | null;
  alreadyEnrolled: boolean;
};

type CandidateRow = {
  student_id: string;
  first_name: string;
  last_name: string;
  admission_number: string | null;
  already_enrolled: boolean;
};

// Task 4 support - not a Server Action wrapping a form, called directly
// from a debounced search input (same shape as examinations' own
// listAssessmentAccessCodeCandidates precedent).
export async function listFingerprintEnrollmentCandidates(
  tenantId: string,
  tenantSlug: string,
  search: string,
): Promise<ActionResult<FingerprintEnrollmentCandidate[]>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "list_fingerprint_enrollment_candidates",
    {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
      p_search: search,
    },
  );

  if (error) {
    return attachDebugDetail(
      mapAttendanceRpcError(error.message),
      error.message,
    );
  }

  return ok(
    ((data ?? []) as CandidateRow[]).map((row) => ({
      studentId: row.student_id,
      firstName: row.first_name,
      lastName: row.last_name,
      admissionNumber: row.admission_number,
      alreadyEnrolled: row.already_enrolled,
    })),
  );
}
