// S17-2 (Epic 13, Story 13.2): the shared vendor-agnostic attendance intake
// Edge Function that 13.1 deliberately deferred (see 000168's own header
// comment and this story's Scope Decision 1/2).
//
// Scoped to exactly what THIS story's AC needs: a caller already
// authenticated inside the web app (a teacher scanning "through the app"),
// not an anonymous/device-key caller - that's still 13.3/13.4's problem
// when a device with no per-user Supabase session shows up. This function
// forwards the caller's own JWT into record_qr_attendance (security
// definer, already fully gates on attendance.record.manage/
// has_attendance_scope via resolve_attendance_actor) - unlike paystack's
// create-subaccount, this action calls a security-definer RPC directly
// rather than proxying an external API, so there is no separate
// permission pre-check to duplicate here.
//
// Action-routed by request body (matching supabase/functions/paystack/
// index.ts exactly), not one function per action, so 13.3/13.4 can add new
// `action` values here later instead of creating new functions per
// hardware vendor - the entire point of "vendor-agnostic" (architecture.md
// SS5.4's "whatever hardware a school eventually buys only needs to reach
// this one door").
//
// Response envelope, ok()/fail()/jsonResponse() helpers, and the
// always-200-unless-genuinely-unexpected convention are all copied
// verbatim from supabase/functions/paystack/index.ts for consistency.

import { createClient } from "npm:@supabase/supabase-js@2";

type ApiResponse<T> =
  | { ok: true; data: T; message?: string; requestId: string }
  | {
      ok: false;
      error: { code: string; message: string; details?: unknown };
      requestId: string;
    };

function ok<T>(data: T, requestId: string): ApiResponse<T> {
  return { ok: true, data, requestId };
}

function fail(
  code: string,
  message: string,
  requestId: string,
  details?: unknown,
): ApiResponse<never> {
  return { ok: false, error: { code, message, details }, requestId };
}

function jsonResponse<T>(body: ApiResponse<T>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

type RecordQrAttendanceRow = {
  attendance_session_id: string;
  student_id: string;
  student_first_name: string;
  student_last_name: string;
  already_recorded: boolean;
};

type RecordQrScanResult = {
  attendanceSessionId: string;
  studentId: string;
  studentFirstName: string;
  studentLastName: string;
  alreadyRecorded: boolean;
};

// Extracts record_qr_attendance's own raised error code (e.g.
// ATTENDANCE_QR_TOKEN_INVALID) from a PostgREST/Supabase error message, and
// returns it as-is rather than re-mapping it into a user-facing message
// here - the calling Server Action's existing mapAttendanceRpcError
// already owns that presentation layer for every other ATTENDANCE_* code
// (record_attendance's own), and this function's job is only to
// authenticate the caller and route the action, not duplicate that
// mapping (Subtask 3.2).
function rpcErrorCode(message: string): string {
  const match = message.match(/ATTENDANCE_[A-Z_]+/);
  return match ? match[0] : "ATTENDANCE_QR_SCAN_FAILED";
}

async function recordQrScan(
  requestId: string,
  authHeader: string | null,
  tenantId: unknown,
  tenantSlug: unknown,
  qrToken: unknown,
  subjectId: unknown,
  academicLevelId: unknown,
  departmentId: unknown,
  sessionDate: unknown,
): Promise<ApiResponse<RecordQrScanResult>> {
  if (
    typeof tenantId !== "string" ||
    typeof tenantSlug !== "string" ||
    typeof qrToken !== "string" ||
    typeof subjectId !== "string" ||
    typeof sessionDate !== "string" ||
    // Story 3.6 (student-subject enrollment) - academicLevelId may now be
    // null/undefined for an enrollment-backed subject, same optional-
    // string shape departmentId already had. The RPC itself re-validates
    // that null is only accepted when the subject actually has enrollment
    // data - this trust boundary just needs to stop rejecting it outright.
    (academicLevelId !== null &&
      academicLevelId !== undefined &&
      typeof academicLevelId !== "string") ||
    (departmentId !== null &&
      departmentId !== undefined &&
      typeof departmentId !== "string")
  ) {
    return fail(
      "ATTENDANCE_QR_INVALID_REQUEST",
      "tenantId, tenantSlug, qrToken, subjectId, and sessionDate are required, and academicLevelId/departmentId (if provided) must be strings.",
      requestId,
    );
  }

  if (!authHeader) {
    return fail("ATTENDANCE_FORBIDDEN", "Authentication is required.", requestId);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) {
    throw new Error("SUPABASE_URL/SUPABASE_ANON_KEY are not configured");
  }

  // Forwards the caller's own JWT so record_qr_attendance's internal
  // auth.uid() (via resolve_attendance_actor) resolves to the actual
  // calling user, not this function's own identity - same shape as
  // paystack's callerHoldsSubaccountPermission/getOwnedTransactionStatus.
  const supabase = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });

  const { data, error } = await supabase
    .rpc("record_qr_attendance", {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
      p_qr_token: qrToken,
      p_subject_id: subjectId,
      p_academic_level_id: academicLevelId ?? null,
      p_department_id: departmentId ?? null,
      p_session_date: sessionDate,
    })
    .single<RecordQrAttendanceRow>();

  if (error || !data) {
    const message = error?.message ?? "Unknown error.";
    return fail(rpcErrorCode(message), message, requestId);
  }

  return ok(
    {
      attendanceSessionId: data.attendance_session_id,
      studentId: data.student_id,
      studentFirstName: data.student_first_name,
      studentLastName: data.student_last_name,
      alreadyRecorded: data.already_recorded,
    },
    requestId,
  );
}

// S17-4 (Story 13.4) - the "capture-only" mini scanner case: a peripheral
// on a logged-in staff member's own computer, not a standalone device
// (Scope Decision 2). Reuses this same JWT-forwarding shape as
// record-qr-scan above, calling record_fingerprint_attendance instead -
// no new auth pattern, this is exactly the extension point 13.2's own
// header comment anticipated.
type RecordFingerprintAttendanceRow = {
  attendance_session_id: string | null;
  student_id: string | null;
  student_first_name: string | null;
  student_last_name: string | null;
  already_recorded: boolean;
  matched: boolean;
};

type RecordFingerprintScanResult = {
  attendanceSessionId: string | null;
  studentId: string | null;
  studentFirstName: string | null;
  studentLastName: string | null;
  alreadyRecorded: boolean;
  matched: boolean;
};

function fingerprintRpcErrorCode(message: string): string {
  const match = message.match(/ATTENDANCE_[A-Z_]+/);
  return match ? match[0] : "ATTENDANCE_FINGERPRINT_SCAN_FAILED";
}

async function recordFingerprintScan(
  requestId: string,
  authHeader: string | null,
  tenantId: unknown,
  tenantSlug: unknown,
  subjectId: unknown,
  academicLevelId: unknown,
  departmentId: unknown,
  sessionDate: unknown,
  capture: unknown,
): Promise<ApiResponse<RecordFingerprintScanResult>> {
  if (
    typeof tenantId !== "string" ||
    typeof tenantSlug !== "string" ||
    typeof subjectId !== "string" ||
    typeof sessionDate !== "string" ||
    typeof capture !== "string" ||
    // Code review fix: recordFingerprintAttendanceSchema's own .max(2048)
    // only runs inside the Next.js Server Action before it calls this
    // function - a caller hitting this Edge Function URL directly
    // (bypassing the app, with just a valid staff JWT) had no cap
    // re-enforced at this trust boundary.
    capture.length > 2048 ||
    // Story 3.6 - same academicLevelId nullability relaxation as
    // record-qr-scan above.
    (academicLevelId !== null &&
      academicLevelId !== undefined &&
      typeof academicLevelId !== "string") ||
    (departmentId !== null &&
      departmentId !== undefined &&
      typeof departmentId !== "string")
  ) {
    return fail(
      "ATTENDANCE_FINGERPRINT_INVALID_REQUEST",
      "tenantId, tenantSlug, subjectId, sessionDate, and capture are required, and academicLevelId/departmentId (if provided) must be strings.",
      requestId,
    );
  }

  if (!authHeader) {
    return fail("ATTENDANCE_FORBIDDEN", "Authentication is required.", requestId);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) {
    throw new Error("SUPABASE_URL/SUPABASE_ANON_KEY are not configured");
  }

  const supabase = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });

  const { data, error } = await supabase
    .rpc("record_fingerprint_attendance", {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
      p_subject_id: subjectId,
      p_academic_level_id: academicLevelId ?? null,
      p_department_id: departmentId ?? null,
      p_session_date: sessionDate,
      p_capture: capture,
    })
    .single<RecordFingerprintAttendanceRow>();

  if (error || !data) {
    const message = error?.message ?? "Unknown error.";
    return fail(fingerprintRpcErrorCode(message), message, requestId);
  }

  return ok(
    {
      attendanceSessionId: data.attendance_session_id,
      studentId: data.student_id,
      studentFirstName: data.student_first_name,
      studentLastName: data.student_last_name,
      alreadyRecorded: data.already_recorded,
      matched: data.matched,
    },
    requestId,
  );
}

Deno.serve(async (req: Request) => {
  const requestId = crypto.randomUUID();

  if (req.method !== "POST") {
    return jsonResponse(fail("METHOD_NOT_ALLOWED", "Use POST.", requestId), 405);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse(
      fail("INVALID_JSON", "Request body must be valid JSON.", requestId),
      400,
    );
  }

  // Every branch below returns HTTP 200 regardless of the envelope's own
  // `ok` value, matching supabase/functions/paystack/index.ts's own
  // documented reasoning (functions.invoke() only populates `data` on a
  // 2xx response).
  try {
    switch (body.action) {
      case "record-qr-scan": {
        const result = await recordQrScan(
          requestId,
          req.headers.get("Authorization"),
          body.tenantId,
          body.tenantSlug,
          body.qrToken,
          body.subjectId,
          body.academicLevelId,
          body.departmentId,
          body.sessionDate,
        );
        return jsonResponse(result, 200);
      }
      case "record-fingerprint-scan": {
        const result = await recordFingerprintScan(
          requestId,
          req.headers.get("Authorization"),
          body.tenantId,
          body.tenantSlug,
          body.subjectId,
          body.academicLevelId,
          body.departmentId,
          body.sessionDate,
          body.capture,
        );
        return jsonResponse(result, 200);
      }
      default:
        return jsonResponse(
          fail("UNKNOWN_ACTION", `Unknown action: ${String(body.action)}`, requestId),
          400,
        );
    }
  } catch (error) {
    console.error(`[attendance-intake:${requestId}]`, error);
    return jsonResponse(
      fail("INTERNAL_ERROR", "Something went wrong recording attendance.", requestId),
      500,
    );
  }
});
