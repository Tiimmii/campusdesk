import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// User asked directly: "where do I manage sessions for an admission
// assessment" - this closes that gap. Backend (000095) already
// smoke-tested live (listed a real in_progress session, force-submitted
// it, confirmed status flip) before this UI was built on top of it.

test("exam-session-support-actions.ts calls list_admissions_exam_sessions_for_support/force_submit_admissions_exam_session/grant_admissions_exam_session_retake by their exact 000095/000092 RPC names, all via the caller's own authenticated client", () => {
  const actions = read(
    "src/features/admissions/exam-session-support-actions.ts",
  );
  assert(actions.includes('"list_admissions_exam_sessions_for_support"'));
  assert(actions.includes('"force_submit_admissions_exam_session"'));
  assert(actions.includes('"grant_admissions_exam_session_retake"'));
  assert(actions.includes("createServerSupabaseClient()"));
});

test("forceSubmitAdmissionsExamSession triggers a best-effort auto_grade_admissions_exam_session_answers follow-up via a SEPARATE service-role client, mirroring forceSubmitAssessmentSession's exact reasoning - a grading failure must never fail the submit that already succeeded", () => {
  const actions = read(
    "src/features/admissions/exam-session-support-actions.ts",
  );
  const start = actions.indexOf(
    "export async function forceSubmitAdmissionsExamSession(",
  );
  const end = actions.indexOf(
    "export async function grantAdmissionsExamSessionRetake(",
  );
  const body = actions.slice(start, end);
  assert(body.includes("createServiceRoleSupabaseClient()"));
  assert(body.includes('"auto_grade_admissions_exam_session_answers"'));
  assert(
    body.includes("if (gradingError) {") && body.includes("console.error("),
    "a grading error must be logged, not turned into a failed submit result",
  );
});

test("AdmissionsExamSessionSupportSheet is forked from assessment-session-support-sheet.tsx - drops Class/Department filters and entry_method (prospects have neither), keeps search/Force submit/Grant retake/Left-exam-badge logic", () => {
  const sheet = read(
    "src/features/admissions/components/admissions-exam-session-support-sheet.tsx",
  );
  assert(
    sheet.includes(
      "import {\n  forceSubmitAdmissionsExamSession,\n  grantAdmissionsExamSessionRetake,\n  listAdmissionsExamSessionsForSupport,",
    ),
  );
  assert(!sheet.includes("academicLevel"));
  assert(!sheet.includes("departmentId"));
  assert(!sheet.includes("entryMethod"));
  assert(sheet.includes("function hasLeftWithoutReturning("));
  assert(sheet.includes("Force submit"));
  assert(sheet.includes("Grant retake"));
  assert(sheet.includes('placeholder="Prospect name"'));
});

test("ExamWorkspace wires a 'Manage sessions' row action (gated on canManage, since Admissions has one flat permission, not Examinations' separate .support tier) to AdmissionsExamSessionSupportSheet", () => {
  const workspace = read(
    "src/features/admissions/components/exam-workspace.tsx",
  );
  assert(
    workspace.includes(
      'import { AdmissionsExamSessionSupportSheet } from "@/features/admissions/components/admissions-exam-session-support-sheet";',
    ),
  );
  assert(workspace.includes('label: "Manage sessions"'));
  assert(workspace.includes("available: canManage,"));
  assert(workspace.includes("setSessionsTarget(exam)"));
  assert(workspace.includes("<AdmissionsExamSessionSupportSheet"));
  assert(workspace.includes("canGrantRetake={canManage}"));
});
