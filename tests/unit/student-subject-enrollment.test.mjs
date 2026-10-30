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

// S4-6 (Epic 3, Story 3.6): Manage student-subject enrollment. Two-tier
// convention (pgTAP for the migration/RPCs, this file for TS/JS wiring) -
// pgTAP already covers every RPC/permission/scope/roster-derivation
// property in supabase/tests/student_subject_enrollment.sql.

const schemasSource = read("src/features/academic-structure/schemas.ts");
const actionStatesSource = read(
  "src/features/academic-structure/action-states.ts",
);
const enrollmentActionsSource = read(
  "src/features/academic-structure/subject-enrollment-actions.ts",
);
const enrollmentDialogSource = read(
  "src/features/academic-structure/components/subject-enrollment-dialog.tsx",
);
const subjectsTableSource = read(
  "src/features/academic-structure/components/subjects-table.tsx",
);
const academicStructurePageSource = read(
  "src/app/(tenant)/[tenantSlug]/academic-structure/page.tsx",
);
const academicStructureNavSource = read(
  "src/features/academic-structure/components/academic-structure-nav.tsx",
);
const attendanceSchemasSource = read("src/features/attendance/schemas.ts");
const attendanceSlotPickerSource = read(
  "src/features/attendance/components/attendance-slot-picker.tsx",
);
const attendancePageSource = read(
  "src/app/(tenant)/[tenantSlug]/attendance/page.tsx",
);
const attendanceIntakeSource = read(
  "supabase/functions/attendance-intake/index.ts",
);

// Task 3, Subtask 3.2 - new Zod schemas exist.
assert(
  schemasSource.includes("export const enrollStudentInSubjectSchema") &&
    schemasSource.includes("export const unenrollStudentFromSubjectSchema") &&
    schemasSource.includes(
      "export const listSubjectEnrollmentCandidatesSchema",
    ) &&
    schemasSource.includes("export const listSubjectEnrolledStudentsSchema"),
  "all four new enrollment schemas are defined in academic-structure/schemas.ts",
);

// Task 3, Subtask 3.1 - Server Actions exist, mirroring
// enrollStudentFingerprint's ActionResult/FormData convention.
assert(
  enrollmentActionsSource.includes(
    "export async function enrollStudentInSubject",
  ) &&
    enrollmentActionsSource.includes(
      "export async function unenrollStudentFromSubject",
    ) &&
    enrollmentActionsSource.includes(
      "export async function listSubjectEnrollmentCandidates",
    ) &&
    enrollmentActionsSource.includes(
      "export async function listSubjectEnrolledStudents",
    ) &&
    enrollmentActionsSource.includes(
      "export async function getSubjectHasEnrollment",
    ),
  "all five enrollment Server Actions/queries are defined",
);

// The mutation RPCs must actually be gated by the enrollment permission,
// not academic_structure.manage (Scope Decision 3's whole point).
assert(
  enrollmentActionsSource.includes(
    'const PERMISSION_MANAGE = "academic_structure.enrollment.manage"',
  ) && !enrollmentActionsSource.includes('"academic_structure.manage"'),
  "subject-enrollment-actions.ts gates mutations on academic_structure.enrollment.manage, never the broader academic_structure.manage",
);

assert(
  actionStatesSource.includes("initialEnrollStudentInSubjectState") &&
    actionStatesSource.includes("initialUnenrollStudentFromSubjectState"),
  "action-states.ts exports the initial states both new forms need for useActionState",
);

// Task 4, Subtask 4.1 - the dialog shows a persistent "Currently enrolled"
// list alongside search-to-add (not FingerprintEnrollmentDialog's
// single-select-into-consent-flow shape).
assert(
  enrollmentDialogSource.includes("export function SubjectEnrollmentDialog") &&
    enrollmentDialogSource.includes("Currently enrolled (") &&
    enrollmentDialogSource.includes("listSubjectEnrolledStudents") &&
    enrollmentDialogSource.includes("listSubjectEnrollmentCandidates"),
  "SubjectEnrollmentDialog shows both the persistent enrolled list and the search-to-add candidate list",
);

// Task 4, Subtask 4.2 - a "Manage enrollment" row action on the existing
// Subjects table, not a new nav entry.
assert(
  subjectsTableSource.includes("Manage enrollment") &&
    subjectsTableSource.includes("SubjectEnrollmentDialog"),
  "SubjectsTable wires up a 'Manage enrollment' row action opening SubjectEnrollmentDialog",
);

// Dev-agent addition: the Academic Structure page's own access gate and
// nav were widened/restricted so an enrollment-only actor (no
// academic_structure.read/.manage) can reach the Subjects section, and
// ONLY that section - this was a real gap caught before shipping, not
// assumed from the start.
assert(
  academicStructurePageSource.includes("academic_structure.enrollment.read") &&
    academicStructurePageSource.includes(
      "academic_structure.enrollment.manage",
    ) &&
    academicStructurePageSource.includes("canReadEnrollmentOnly"),
  "the Academic Structure page's access gate accounts for an enrollment-only actor",
);
assert(
  academicStructurePageSource.includes('listParams.section = "subjects"'),
  "an enrollment-only actor is forced onto the Subjects section regardless of the ?section= query param",
);
assert(
  academicStructureNavSource.includes("sections = ACADEMIC_STRUCTURE_SECTIONS"),
  "AcademicStructureNav accepts a restricted sections list, defaulting to every section",
);

// Story 3.6, Scope Decision 7 - AttendanceSlotPicker's conditional level/
// department fields, driven by a lookup that MUST use useTransition (the
// exact bug class already fixed twice this session on this same
// component and on AttendanceReportFilters - a bare fetch-and-block must
// not reappear here).
assert(
  attendanceSlotPickerSource.includes("getSubjectHasEnrollment") &&
    attendanceSlotPickerSource.includes("startEnrollmentCheck") &&
    /const \[isCheckingEnrollment, startEnrollmentCheck\] = useTransition\(\)/.test(
      attendanceSlotPickerSource,
    ),
  "AttendanceSlotPicker's subject-enrollment lookup uses its own useTransition, not a bare fetch",
);
assert(
  attendanceSlotPickerSource.includes(
    "This subject uses its own enrolled roster.",
  ),
  "AttendanceSlotPicker shows the explanatory note and hides level/department fields for an enrollment-backed subject",
);

// academicLevelId is now nullable end to end - the shared slot schema,
// the picker's own submit (URL omits academicLevelId when enrollment-
// backed), and the attendance page's own hasSlot/loadAttendanceSession
// call must all agree, or a real class session's "level required" rule
// silently breaks for everyone else (Scope Decision 4's backward-
// compatibility requirement).
assert(
  /academicLevelId: z\.uuid\("Choose an academic level\."\)\.nullable\(\)/.test(
    attendanceSchemasSource,
  ),
  "attendanceSlotFields.academicLevelId is nullable",
);
assert(
  attendancePageSource.includes("getSubjectHasEnrollment") &&
    attendancePageSource.includes("subjectHasEnrollment") &&
    attendancePageSource.includes(
      "subjectId && sessionDate && (academicLevelId || subjectHasEnrollment)",
    ),
  "the attendance page's hasSlot computation accounts for an enrollment-backed subject with no chosen level",
);

// The Edge Function trust boundary (attendance-intake) must accept a
// null/undefined academicLevelId too, not just the Next.js-side schema -
// otherwise QR/fingerprint scanning for an enrollment-backed subject
// would be silently rejected at this boundary even though record_
// attendance itself (manual entry) now allows it.
assert(
  (
    attendanceIntakeSource.match(
      /academicLevelId !== null &&\s*\n\s*academicLevelId !== undefined &&\s*\n\s*typeof academicLevelId !== "string"/g,
    ) ?? []
  ).length === 2,
  "attendance-intake's academicLevelId validation is relaxed to optional-string in BOTH record-qr-scan and record-fingerprint-scan",
);

console.log("Student subject enrollment wiring verified.");
