import { readdirSync, readFileSync } from "node:fs";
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

// S17-4 (Epic 13, Story 13.4): mini fingerprint scanner enrollment and
// attendance. Two-tier convention (pgTAP for the migration/RPCs, this file
// for TS/JS wiring) - pgTAP already covers every RPC/permission/scope/
// idempotency/roster-scoping property in
// supabase/tests/mini_fingerprint_scanner_attendance.sql.

const intakeSource = read("supabase/functions/attendance-intake/index.ts");
const actionsSource = read("src/features/attendance/actions.ts");
const enrollmentActionsSource = read(
  "src/features/attendance/fingerprint-enrollment-actions.ts",
);
const enrollmentDialogSource = read(
  "src/features/attendance/components/fingerprint-enrollment-dialog.tsx",
);
const removeButtonSource = read(
  "src/features/attendance/components/revoke-student-fingerprint-enrollment-button.tsx",
);
const scanPanelSource = read(
  "src/features/attendance/components/attendance-fingerprint-scan-panel.tsx",
);
const devSimSource = read(
  "src/features/attendance/dev-fingerprint-simulation.ts",
);
const modeToggleSource = read(
  "src/features/attendance/components/attendance-mode-toggle.tsx",
);
const fingerprintSectionSource = read(
  "src/features/attendance/components/attendance-fingerprint-section.tsx",
);
const pageSource = read("src/app/(tenant)/[tenantSlug]/attendance/page.tsx");

// Scope Decision 2: this story EXTENDS attendance-intake (a new action),
// it does not create a parallel Edge Function the way 13.3 did.
assert(
  intakeSource.includes('case "record-fingerprint-scan"') &&
    intakeSource.includes('.rpc("record_fingerprint_attendance"'),
  "attendance-intake routes record-fingerprint-scan to record_fingerprint_attendance",
);
assert(
  !readdirSync(path.join(root, "supabase/functions")).some((name) =>
    name.includes("fingerprint"),
  ),
  "no separate fingerprint-specific Edge Function was created - attendance-intake was extended instead",
);

// recordFingerprintAttendance (Subtask 3.3) mirrors recordQrAttendance's
// shape, including surfacing matched:false as a distinct non-error
// outcome rather than folding it into the error-toast path.
assert(
  actionsSource.includes("export async function recordFingerprintAttendance") &&
    actionsSource.includes('action: "record-fingerprint-scan"'),
  "recordFingerprintAttendance calls attendance-intake with the record-fingerprint-scan action",
);
assert(
  /if \(!scanned\.matched\)[\s\S]{0,400}"No match found\."/.test(actionsSource),
  "recordFingerprintAttendance surfaces matched:false as a distinct ok() outcome, not an error",
);

// Subtask 4.1 - Server Actions live in src/features/attendance/ (gated by
// attendance.record.manage, not a Records permission - a deliberate
// judgment call documented in Completion Notes).
assert(
  enrollmentActionsSource.includes('"enroll_student_fingerprint"') &&
    enrollmentActionsSource.includes("p_consent_confirmed:"),
  "enrollStudentFingerprint calls enroll_student_fingerprint with p_consent_confirmed",
);
assert(
  enrollmentActionsSource.includes('"revoke_student_fingerprint_enrollment"'),
  "revokeStudentFingerprintEnrollment calls revoke_student_fingerprint_enrollment",
);
assert(
  enrollmentActionsSource.includes('"list_fingerprint_enrollment_candidates"'),
  "listFingerprintEnrollmentCandidates calls list_fingerprint_enrollment_candidates",
);

// AC3 - the consent checkbox gates the submit button client-side, not
// just a server-side rejection after the fact.
assert(
  /disabled=\{!consentConfirmed \|\| !capture \|\| isPending\}/.test(
    enrollmentDialogSource,
  ),
  "the enroll submit button stays disabled until consent is confirmed and a capture is present",
);
assert(
  enrollmentDialogSource.includes('name="consentConfirmed"'),
  "the consent checkbox participates in form submission as consentConfirmed",
);

// Subtask 4.3 - removal goes through CriticalActionDialog, explicit about
// the hard-delete/non-recoverable nature (Scope Decision 9).
assert(
  removeButtonSource.includes("CriticalActionDialog") &&
    removeButtonSource.includes("destructive"),
  "RevokeStudentFingerprintEnrollmentButton uses CriticalActionDialog in its destructive form",
);
assert(
  removeButtonSource.includes("cannot be recovered"),
  "the remove action is explicit that this cannot be recovered",
);

// Subtask 5.1 - a fingerprint scan panel with no camera/video element,
// just a capture-submission step, wired into a third mode toggle option.
assert(
  scanPanelSource.includes("recordFingerprintAttendance({") &&
    !scanPanelSource.includes("Html5Qrcode"),
  "AttendanceFingerprintScanPanel calls recordFingerprintAttendance directly, with no camera dependency",
);
assert(
  modeToggleSource.includes('"fingerprint"') &&
    modeToggleSource.includes("Fingerprint"),
  "AttendanceModeToggle offers a fingerprint mode alongside manual/scan",
);
// Live follow-up (2026-10-03): fingerprint capture deferred entirely (see
// deferred-work.md's "s17-4 live follow-up" entry) - the page no longer
// wires AttendanceFingerprintScanPanel into its render tree at all, and
// ?mode=fingerprint downgrades to manual unconditionally rather than
// activating a real panel.
assert(
  !pageSource.includes("AttendanceFingerprintScanPanel"),
  "the attendance page no longer imports or renders AttendanceFingerprintScanPanel - the mode is deferred",
);
assert(
  /rawMode === "fingerprint"\s*\n\s*\? "manual"/.test(pageSource),
  "?mode=fingerprint downgrades to manual unconditionally (deferred for everyone, not just non-managers)",
);

// Code review fix: this used to be a single fixed constant shared by
// every student, which could only ever satisfy "matches itself" - not
// Scope Decision 10's "reliably fails to match a DIFFERENT student's"
// half of the same requirement. Now derived per-student.
assert(
  devSimSource.includes(
    "export function devSimulatedFingerprintCapture(studentId: string): string",
  ) && devSimSource.includes("`dev-simulated-finger-${studentId}`"),
  "the dev-only simulated capture is derived per-student, not a single shared constant",
);
assert(
  enrollmentDialogSource.includes(
    "devSimulatedFingerprintCapture(selected.studentId)",
  ),
  "the enrollment dialog's dev capture button derives its value from the selected student's own id",
);
assert(
  scanPanelSource.includes("devSimulatedFingerprintCapture(studentId)") &&
    !scanPanelSource.includes("DEV_SIMULATED_FINGERPRINT_CAPTURE"),
  "the scan panel's dev simulate button derives each roster student's own simulated capture from their id, not a shared constant",
);
assert(
  enrollmentDialogSource.includes('process.env.NODE_ENV === "production"') &&
    scanPanelSource.includes('process.env.NODE_ENV === "production"'),
  "the dev-only simulation UI is gated by NODE_ENV in both the enrollment dialog and the scan panel - production shows an honest 'not set up yet' state instead (live user follow-up, 2026-10-03: real hardware capture was never built)",
);

// Code review fixes below.

// The Fingerprint tab/panel used to be visible to any user who could
// merely READ attendance (canRead), contradicting this diff's own new
// human-smoke-test check #13 ("do not appear at all for a user who lacks
// attendance.record.manage"). Still gated on canManage even in its new
// disabled/"coming soon" form - a .read-only user shouldn't see a
// disabled tab for a feature they could never have used anyway.
assert(
  modeToggleSource.includes("canUseFingerprint") &&
    /\{canUseFingerprint \? \(/.test(modeToggleSource),
  "AttendanceModeToggle only renders the (now-disabled) Fingerprint tab when canUseFingerprint is true",
);
assert(
  pageSource.includes("canUseFingerprint={canManage}"),
  "the attendance page still gates the Fingerprint tab's visibility on canManage",
);

// Live follow-up (2026-10-03): the Fingerprint tab is now permanently
// disabled with a "Coming soon" label, not a clickable mode - deferred
// entirely until a scanner vendor is chosen (deferred-work.md).
assert(
  /\bdisabled\b[\s\S]{0,500}Coming soon/.test(modeToggleSource),
  "the Fingerprint tab is disabled and labeled 'Coming soon', not clickable",
);
assert(
  !/onClick=\{.*setMode\("fingerprint"\)/.test(modeToggleSource),
  "the Fingerprint tab no longer has a click handler that activates it",
);
assert(
  fingerprintSectionSource.includes("Coming soon") &&
    !fingerprintSectionSource.includes("FingerprintEnrollmentDialog"),
  "the Fingerprint enrollment section is now a static 'coming soon' card, not the interactive enrollment picker",
);

// A held/rapid click used to be able to bypass the in-flight guard -
// handleSimulate (live follow-up, 2026-10-03: replaced the old free-text
// capture input with one "Simulate scan" button per roster student) must
// still guard itself, not just rely on each button's own disabled state.
assert(
  scanPanelSource.includes("if (submittingStudentId) return;"),
  "handleSimulate itself guards against a concurrent submission, not just each row's disabled state",
);

// Clears the in-flight marker unconditionally so a later click isn't
// permanently blocked by one stuck submission - no capture input exists
// anymore to conditionally clear (see above).
assert(
  /\} finally \{\s*setSubmittingStudentId\(null\);\s*\}/.test(scanPanelSource),
  "AttendanceFingerprintScanPanel always clears submittingStudentId in finally",
);

// The Edge Function's own capture length cap - the Zod schema's
// .max(2048) only runs inside the Server Action, not at this separate
// trust boundary.
assert(
  intakeSource.includes("capture.length > 2048"),
  "attendance-intake re-enforces a capture length cap on the fingerprint-scan path, not just the Zod schema",
);

// A scheduled-but-not-yet-fired debounced search must not survive a
// dialog close/reset and overwrite results for a search term no longer
// shown.
assert(
  (() => {
    const resetStart = enrollmentDialogSource.indexOf("function reset()");
    const resetBody = enrollmentDialogSource.slice(
      resetStart,
      resetStart + 600,
    );
    return (
      resetBody.includes("window.clearTimeout(searchDebounceRef.current)") &&
      resetBody.includes('setSearch("")')
    );
  })(),
  "the enrollment dialog's reset() cancels any pending debounced search",
);

console.log(
  "Mini fingerprint scanner enrollment and attendance wiring verified.",
);
