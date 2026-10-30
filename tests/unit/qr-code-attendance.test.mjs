import { readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// S17-2 (Epic 13, Story 13.2): QR code attendance. This suite covers the
// TypeScript/JS wiring this codebase's own two-tier testing convention
// leaves to a .test.mjs file (pgTAP already covers every RPC/RLS/scope
// property in supabase/tests/qr_code_attendance.sql) - the shared Edge
// Function envelope/routing shape, the Server Actions' invoke() call
// shape, and the scan-mode/rotate UI's own wiring.

const attendanceIntakeSource = read(
  "supabase/functions/attendance-intake/index.ts",
);
const idCardsSource = read("supabase/functions/id-cards/index.ts");
const attendanceActionsSource = read("src/features/attendance/actions.ts");
const idCardActionsSource = read("src/features/records/id-card-actions.ts");
const scanPanelSource = read(
  "src/features/attendance/components/attendance-qr-scan-panel.tsx",
);
const rotateButtonSource = read(
  "src/features/records/components/rotate-student-qr-token-button.tsx",
);
const studentTableSource = read(
  "src/features/records/components/student-records-table.tsx",
);
const attendanceSchemasSource = read("src/features/attendance/schemas.ts");

// Both new Edge Functions follow the exact ApiResponse/ok/fail/jsonResponse
// envelope and action-routing-by-request-body shape already established by
// supabase/functions/paystack/index.ts (this story's Subtask 3.1/4.3).
for (const [name, source] of [
  ["attendance-intake", attendanceIntakeSource],
  ["id-cards", idCardsSource],
]) {
  assert(
    source.includes("type ApiResponse<T>") &&
      source.includes("function ok<T>") &&
      source.includes("function fail(") &&
      source.includes("function jsonResponse<T>"),
    `${name}/index.ts defines the same ApiResponse/ok/fail/jsonResponse envelope as paystack/index.ts`,
  );
  assert(
    source.includes("switch (body.action)") &&
      source.includes('case "UNKNOWN_ACTION"') === false &&
      source.includes('"UNKNOWN_ACTION"'),
    `${name}/index.ts routes by body.action with an UNKNOWN_ACTION fallback`,
  );
  assert(
    source.includes("Deno.serve(async (req: Request)") &&
      source.includes('if (req.method !== "POST")'),
    `${name}/index.ts only accepts POST, matching every other Edge Function here`,
  );
}

assert(
  attendanceIntakeSource.includes('case "record-qr-scan"') &&
    attendanceIntakeSource.includes('.rpc("record_qr_attendance"'),
  "attendance-intake routes record-qr-scan to the record_qr_attendance RPC",
);

// Code review fix: every other field in the guard clause was type-checked
// except departmentId, even though it's forwarded to record_qr_attendance
// as p_department_id.
assert(
  attendanceIntakeSource.includes('typeof departmentId !== "string"'),
  "attendance-intake type-checks departmentId in its request guard clause",
);

// This function forwards the caller's JWT and delegates the real
// authorization to the RPC itself (Scope Decision 1/2) - it must NOT
// duplicate a permission check of its own.
assert(
  attendanceIntakeSource.includes(
    "global: { headers: { Authorization: authHeader } }",
  ) && !attendanceIntakeSource.includes("has_tenant_permission"),
  "attendance-intake forwards the caller's JWT and does not itself call has_tenant_permission - record_qr_attendance owns authorization",
);

assert(
  idCardsSource.includes('case "generate-batch"') &&
    idCardsSource.includes("npm:qrcode@") &&
    idCardsSource.includes("npm:pdf-lib@"),
  "id-cards routes generate-batch and renders via qrcode + pdf-lib",
);

// Subtask 4.3's own trust-boundary requirement: the function must not
// blindly trust the caller's claimed studentIds - a row-count mismatch
// against the (deduped) request is a hard failure, not a silent partial
// batch.
assert(
  idCardsSource.includes("rows.length !== uniqueStudentIds.length") &&
    idCardsSource.includes("ID_CARDS_FORBIDDEN"),
  "id-cards rejects the whole batch if any requested student doesn't come back from the scoped read",
);

// Code review fix: the original version trusted RLS's records.student.read
// policy as its only gate, which meant a Teacher (read but not .manage)
// could call this function directly. It must now go through the
// security-definer get_students_for_id_cards RPC, which itself enforces
// records.student.manage, instead of a raw `.from("students").select(...)`.
assert(
  idCardsSource.includes('.rpc(\n    "get_students_for_id_cards"') &&
    !idCardsSource.includes('.from("students")'),
  "id-cards reads students via the get_students_for_id_cards RPC, not a raw RLS-gated select",
);

// Code review fix: a duplicate id in the request must not be mistaken for
// a student not found/out of scope.
assert(
  idCardsSource.includes("Array.from(new Set(studentIds))"),
  "id-cards dedupes studentIds before comparing counts",
);

// recordQrAttendance (Server Action) calls the attendance-intake Edge
// Function via supabase.functions.invoke, matching the online-payment
// precedent's own call shape - never called directly from a client
// component (Scope Decision 2).
assert(
  attendanceActionsSource.includes(
    'supabase.functions.invoke<\n      AttendanceIntakeFunctionResponse<RecordQrScanFunctionData>\n    >("attendance-intake"',
  ) && attendanceActionsSource.includes('action: "record-qr-scan"'),
  "recordQrAttendance invokes the attendance-intake Edge Function with the record-qr-scan action",
);

assert(
  attendanceActionsSource.includes(
    'authorizeMutation(\n    parsed.data.tenantId,\n    "attendance.record.manage",\n  )',
  ) || attendanceActionsSource.includes('"attendance.record.manage"'),
  "recordQrAttendance is gated on attendance.record.manage before invoking the Edge Function",
);

// bulkGenerateIdCards ensures every requested student has a token before
// invoking id-cards. Code review fix: this used to be a per-student loop
// of individual issue_or_rotate_student_qr_token(p_force_rotate: false)
// calls (up to 100 sequential round-trips, no rollback on partial
// failure) - now a single issue_or_rotate_student_qr_tokens_batch call,
// one transaction for the whole set.
assert(
  idCardActionsSource.includes("issue_or_rotate_student_qr_tokens_batch") &&
    !idCardActionsSource.includes(
      "for (const studentId of parsed.data.studentIds)",
    ) &&
    idCardActionsSource.includes(
      'supabase.functions.invoke<\n      IdCardsFunctionResponse<GenerateBatchFunctionData>\n    >("id-cards"',
    ),
  "bulkGenerateIdCards issues tokens via a single batch RPC call, then invokes the id-cards Edge Function",
);

// Code review fix: a validation failure used to always say "Select at
// least one student." even when the real problem was the 100-item max or
// an invalid id.
assert(
  idCardActionsSource.includes("parsed.error.issues[0]?.message"),
  "bulkGenerateIdCards surfaces the schema's own validation message instead of a single hardcoded string",
);

// rotateStudentQrToken (the UI-facing FormData action) always forces a
// rotation - AC2 is an explicit regenerate, never a silent "ensure issued".
assert(
  /rotateStudentQrToken[\s\S]*?forceRotate:\s*true/.test(idCardActionsSource),
  "rotateStudentQrToken always passes forceRotate: true",
);

// AttendanceQrScanPanel (Task 5, Subtask 5.2): distinct present vs.
// already-recorded vs. error feedback per scan (Scope Decision 10).
assert(
  scanPanelSource.includes(
    'toast[result.data.alreadyRecorded ? "message" : "success"]',
  ),
  "AttendanceQrScanPanel shows a different toast style for an already-recorded re-scan vs. a fresh present mark",
);
assert(
  scanPanelSource.includes("toast.error(result.error.message)"),
  "AttendanceQrScanPanel surfaces a scan failure (invalid token, out-of-roster, etc.) via a distinct error toast",
);
assert(
  scanPanelSource.includes("processingRef.current") &&
    scanPanelSource.includes("if (processingRef.current) return;"),
  "AttendanceQrScanPanel guards against overlapping decode callbacks while a previous scan is still being recorded",
);

// Code review fixes on AttendanceQrScanPanel:
assert(
  scanPanelSource.includes('status === "starting" || status === "running"'),
  "AttendanceQrScanPanel keeps the scan region visible from 'starting' (before scanner.start() is called), not only after it resolves - fixes a 0x0-container decode failure",
);
assert(
  scanPanelSource.includes(
    'disabled={status === "starting" || status === "stopping"}',
  ),
  "AttendanceQrScanPanel disables the toggle button during a pending start/stop, preventing a double-invoke that orphans a camera stream",
);
assert(
  scanPanelSource.includes("useId()") &&
    !scanPanelSource.includes("attendance-qr-scan-region"),
  "AttendanceQrScanPanel gives each mounted instance its own scan-region id instead of a shared static one",
);
assert(
  scanPanelSource.includes("mountedRef.current") &&
    scanPanelSource.includes("if (!mountedRef.current)"),
  "AttendanceQrScanPanel guards post-await state updates so a scanner.start() that resolves after unmount tears its camera stream back down",
);
assert(
  scanPanelSource.includes("RESCAN_COOLDOWN_MS") &&
    scanPanelSource.includes("lastDecodedRef"),
  "AttendanceQrScanPanel debounces an immediate repeat decode of the same token",
);
assert(
  /async function handleDecoded[\s\S]*?catch[\s\S]*?finally/.test(
    scanPanelSource,
  ),
  "AttendanceQrScanPanel's handleDecoded has a catch, not just try/finally",
);
assert(
  scanPanelSource.includes("function cameraErrorMessage") &&
    scanPanelSource.includes("NotAllowedError") &&
    scanPanelSource.includes("NotFoundError"),
  "AttendanceQrScanPanel distinguishes camera permission-denied from no-hardware/insecure-context failures",
);

// RotateStudentQrTokenButton (Subtask 5.3): every row-level mutation in
// this table (even a non-destructive resend-invitation) goes through
// CriticalActionDialog - regenerating a QR code, which immediately kills
// the previous card, must not be a bare unconfirmed button click.
assert(
  rotateButtonSource.includes("CriticalActionDialog") &&
    rotateButtonSource.includes("useActionState(\n    rotateStudentQrToken,"),
  "RotateStudentQrTokenButton confirms via CriticalActionDialog before calling rotateStudentQrToken",
);

// Row actions and the bulk toolbar (Subtask 5.3/5.4) are both wired into
// the existing students table, not a separate new page.
assert(
  studentTableSource.includes('"Regenerate QR code"') &&
    studentTableSource.includes('"Print ID card"'),
  "the students table's per-row actions include Regenerate QR code and Print ID card",
);
assert(
  studentTableSource.includes("handlePrintCards(bulkSelection.selectedIds") &&
    studentTableSource.includes('"Print ID cards"'),
  "the students table's existing bulk-selection toolbar gained a Print ID cards action reusing the same bulkGenerateIdCards call",
);

// Code review fix: a malformed base64 PDF payload throwing inside
// downloadIdCardsPdf must not leave the "Preparing..." button stuck with
// no feedback.
assert(
  /try\s*{\s*downloadIdCardsPdf\(/.test(studentTableSource) &&
    studentTableSource.includes(
      "The ID cards could not be downloaded. Try again.",
    ),
  "handlePrintCards wraps downloadIdCardsPdf in try/catch with a fallback error toast",
);

// Code review fix: the real token format is a fixed 48-hex-char string;
// this was previously uncapped.
assert(
  /qrToken:\s*z[\s\S]*?\.max\(/.test(attendanceSchemasSource),
  "recordQrAttendanceSchema's qrToken field has a maximum length bound",
);

console.log("QR code attendance wiring verified.");
