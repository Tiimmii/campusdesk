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
  validationFailure,
} from "@/features/attendance/attendance-action-helpers";
import {
  recordAttendanceSchema,
  recordFingerprintAttendanceSchema,
  recordQrAttendanceSchema,
} from "@/features/attendance/schemas";
import { triggerPendingNotificationEmails } from "@/features/notifications/trigger";

export type RecordAttendanceActionData = {
  attendanceSessionId: string;
  recordedCount: number;
};
export type RecordAttendanceActionState =
  ActionResult<RecordAttendanceActionData>;

function attendancePath(tenantSlug: string) {
  return `/${tenantSlug}/attendance`;
}

type RecordAttendanceRpcRow = {
  attendance_session_id: string;
  recorded_count: number;
};

function rpcRow(data: unknown): RecordAttendanceRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (
    row &&
    typeof (row as RecordAttendanceRpcRow).attendance_session_id === "string" &&
    typeof (row as RecordAttendanceRpcRow).recorded_count === "number"
  ) {
    return row as RecordAttendanceRpcRow;
  }
  return null;
}

export async function recordAttendance(
  _previousState: RecordAttendanceActionState,
  formData: FormData,
): Promise<RecordAttendanceActionState> {
  let entries: unknown;
  try {
    entries = JSON.parse(String(formValue(formData, "entries") ?? "[]"));
  } catch {
    return fail(
      "VALIDATION_FAILED",
      "Something about this submission wasn't valid - refresh and try again.",
    );
  }

  const parsed = recordAttendanceSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    subjectId: formValue(formData, "subjectId"),
    academicLevelId: formValue(formData, "academicLevelId") || null,
    departmentId: formValue(formData, "departmentId") || null,
    sessionDate: formValue(formData, "sessionDate"),
    entries,
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    "attendance.record.manage",
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("record_attendance", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_subject_id: parsed.data.subjectId,
    p_academic_level_id: parsed.data.academicLevelId,
    p_department_id: parsed.data.departmentId,
    p_session_date: parsed.data.sessionDate,
    p_entries: parsed.data.entries.map((entry) => ({
      studentId: entry.studentId,
      status: entry.status,
    })),
  });

  if (error) {
    return attachDebugDetail(
      mapAttendanceRpcError(error.message),
      error.message,
    );
  }

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "This could not be saved.");

  // S17-6: record_attendance already created every "marked absent"/
  // "pattern alert" notification row inside its own transaction (scoped
  // to this session id) - this just finds and sends the email half,
  // mirroring recordPayment's own identical trigger call.
  await triggerPendingNotificationEmails(
    supabase,
    parsed.data.tenantId,
    "attendance",
    row.attendance_session_id,
  );

  revalidatePath(attendancePath(parsed.data.tenantSlug));

  return ok(
    {
      attendanceSessionId: row.attendance_session_id,
      recordedCount: row.recorded_count,
    },
    "Attendance saved.",
  );
}

// Task 3, Subtask 3.3 - one call per successful camera decode (Task 5's
// scan-mode UI), not a form submit, so this takes a plain object rather
// than FormData like recordAttendance above.
export type RecordQrAttendanceInput = {
  tenantId: string;
  tenantSlug: string;
  subjectId: string;
  academicLevelId: string | null;
  departmentId: string | null;
  sessionDate: string;
  qrToken: string;
};

export type RecordQrAttendanceActionData = {
  attendanceSessionId: string;
  studentId: string;
  studentFirstName: string;
  studentLastName: string;
  alreadyRecorded: boolean;
};
export type RecordQrAttendanceActionState =
  ActionResult<RecordQrAttendanceActionData>;

type AttendanceIntakeFunctionResponse<T> =
  | { ok: true; data: T; message?: string; requestId: string }
  | {
      ok: false;
      error: { code: string; message: string; details?: unknown };
      requestId: string;
    };

type RecordQrScanFunctionData = {
  attendanceSessionId: string;
  studentId: string;
  studentFirstName: string;
  studentLastName: string;
  alreadyRecorded: boolean;
};

export async function recordQrAttendance(
  input: RecordQrAttendanceInput,
): Promise<RecordQrAttendanceActionState> {
  const parsed = recordQrAttendanceSchema.safeParse(input);
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    "attendance.record.manage",
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();

  let invokeResult;
  try {
    invokeResult = await supabase.functions.invoke<
      AttendanceIntakeFunctionResponse<RecordQrScanFunctionData>
    >("attendance-intake", {
      body: {
        action: "record-qr-scan",
        tenantId: parsed.data.tenantId,
        tenantSlug: parsed.data.tenantSlug,
        qrToken: parsed.data.qrToken,
        subjectId: parsed.data.subjectId,
        academicLevelId: parsed.data.academicLevelId,
        departmentId: parsed.data.departmentId,
        sessionDate: parsed.data.sessionDate,
      },
    });
  } catch {
    return fail(
      "INTERNAL_ERROR",
      "Could not reach the scanner service. Try again.",
    );
  }

  if (invokeResult.error || !invokeResult.data) {
    return fail(
      "INTERNAL_ERROR",
      "Could not reach the scanner service. Try again.",
    );
  }

  if (!invokeResult.data.ok) {
    return attachDebugDetail(
      mapAttendanceRpcError(invokeResult.data.error.message),
      invokeResult.data.error.message,
    );
  }

  revalidatePath(attendancePath(parsed.data.tenantSlug));

  const scanned = invokeResult.data.data;
  return ok(
    {
      attendanceSessionId: scanned.attendanceSessionId,
      studentId: scanned.studentId,
      studentFirstName: scanned.studentFirstName,
      studentLastName: scanned.studentLastName,
      alreadyRecorded: scanned.alreadyRecorded,
    },
    scanned.alreadyRecorded ? "Already recorded present." : "Marked present.",
  );
}

// S17-4 (Story 13.4), Task 3, Subtask 3.3 - mirrors recordQrAttendance's
// exact shape. matched:false is a distinct, expected outcome (no enrolled
// candidate's capture matched - e.g. an unenrolled visitor), not folded
// into the same error path a real rejection uses.
export type RecordFingerprintAttendanceInput = {
  tenantId: string;
  tenantSlug: string;
  subjectId: string;
  academicLevelId: string | null;
  departmentId: string | null;
  sessionDate: string;
  capture: string;
};

export type RecordFingerprintAttendanceActionData = {
  attendanceSessionId: string | null;
  studentId: string | null;
  studentFirstName: string | null;
  studentLastName: string | null;
  alreadyRecorded: boolean;
  matched: boolean;
};
export type RecordFingerprintAttendanceActionState =
  ActionResult<RecordFingerprintAttendanceActionData>;

type RecordFingerprintScanFunctionData = {
  attendanceSessionId: string | null;
  studentId: string | null;
  studentFirstName: string | null;
  studentLastName: string | null;
  alreadyRecorded: boolean;
  matched: boolean;
};

export async function recordFingerprintAttendance(
  input: RecordFingerprintAttendanceInput,
): Promise<RecordFingerprintAttendanceActionState> {
  const parsed = recordFingerprintAttendanceSchema.safeParse(input);
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    "attendance.record.manage",
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();

  let invokeResult;
  try {
    invokeResult = await supabase.functions.invoke<
      AttendanceIntakeFunctionResponse<RecordFingerprintScanFunctionData>
    >("attendance-intake", {
      body: {
        action: "record-fingerprint-scan",
        tenantId: parsed.data.tenantId,
        tenantSlug: parsed.data.tenantSlug,
        capture: parsed.data.capture,
        subjectId: parsed.data.subjectId,
        academicLevelId: parsed.data.academicLevelId,
        departmentId: parsed.data.departmentId,
        sessionDate: parsed.data.sessionDate,
      },
    });
  } catch {
    return fail(
      "INTERNAL_ERROR",
      "Could not reach the scanner service. Try again.",
    );
  }

  if (invokeResult.error || !invokeResult.data) {
    return fail(
      "INTERNAL_ERROR",
      "Could not reach the scanner service. Try again.",
    );
  }

  if (!invokeResult.data.ok) {
    return attachDebugDetail(
      mapAttendanceRpcError(invokeResult.data.error.message),
      invokeResult.data.error.message,
    );
  }

  const scanned = invokeResult.data.data;

  if (!scanned.matched) {
    return ok(
      {
        attendanceSessionId: null,
        studentId: null,
        studentFirstName: null,
        studentLastName: null,
        alreadyRecorded: false,
        matched: false,
      },
      "No match found.",
    );
  }

  revalidatePath(attendancePath(parsed.data.tenantSlug));

  return ok(
    {
      attendanceSessionId: scanned.attendanceSessionId,
      studentId: scanned.studentId,
      studentFirstName: scanned.studentFirstName,
      studentLastName: scanned.studentLastName,
      alreadyRecorded: scanned.alreadyRecorded,
      matched: true,
    },
    scanned.alreadyRecorded ? "Already recorded present." : "Marked present.",
  );
}
