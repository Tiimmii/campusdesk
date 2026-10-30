import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// Admissions <-> Examinations integration, Phase 3 UI: grading a
// submission, the per-package results grid, and the eligibility
// bulk-action. Backend (000094) is already live; these are static-
// guardrail assertions against file contents (grep-style), not live
// DB/rendering, mirroring tests/unit/admissions-exam-delivery-ui.test.mjs's
// established convention from Phase 2.

// ---------------------------------------------------------------------------
// Grading actions/schemas
// ---------------------------------------------------------------------------

test("exam-grading-actions.ts calls the exact 000094 grading RPC names/params, and every export goes through authorizeMutation (the admissions-domain convention, not the examinations bare-RPC pattern)", () => {
  const actions = read("src/features/admissions/exam-grading-actions.ts");
  assert(actions.includes('"grade_admissions_exam_session_answer"'));
  assert(actions.includes('"list_admissions_exam_submissions_for_grading"'));
  assert(actions.includes('"get_admissions_exam_session_for_grading"'));
  assert(
    actions.includes("p_admissions_exam_id: parsed.data.admissionsExamId"),
  );
  assert(actions.includes("p_session_id: parsed.data.sessionId"));
  assert(actions.includes("p_answer_id: parsed.data.answerId"));
  assert(
    (actions.match(/authorizeMutation\(parsed\.data\.tenantId\)/g) ?? [])
      .length === 3,
    "gradeAdmissionsExamSessionAnswer, listAdmissionsExamSubmissionsForGrading, and getAdmissionsExamSessionForGrading must each call authorizeMutation",
  );
  assert(actions.includes("mapAdmissionsExamRpcError"));
  assert(!actions.includes("function mapAdmissionsExamRpcError"));
});

test("exam-grading-actions.ts keeps the question wire field named assessmentQuestionId deliberately - get_admissions_exam_session_for_grading (000094) jsonb-builds that exact key and cannot be renamed without editing an off-limits migration", () => {
  const actions = read("src/features/admissions/exam-grading-actions.ts");
  assert(actions.includes("assessmentQuestionId: string;"));
});

test("exam-grading-schemas.ts validates score as a non-empty string before coercing to a number, matching examinations/assessment-grading-schemas.ts's own guard against Number('') silently saving as 0", () => {
  const schemas = read("src/features/admissions/exam-grading-schemas.ts");
  assert(schemas.includes('.min(1, "Enter a score.")'));
  assert(schemas.includes(".transform((value) => Number(value))"));
});

test("exam-action-helpers.ts's mapAdmissionsExamRpcError covers every new 000094 grading/results error code (matched the same way the function itself matches - via message.includes on the substring after the ADMISSIONS_EXAM_/ADMISSIONS_ prefix)", () => {
  const helpers = read("src/features/admissions/exam-action-helpers.ts");
  for (const fragment of [
    "ADMISSIONS_EXAM_ANSWER_NOT_FOUND",
    "SESSION_NOT_SUBMITTED",
    "ADMISSIONS_EXAM_SCORE_OUT_OF_RANGE",
    "ADMISSIONS_EXAM_PACKAGE_NOT_FOUND",
    "ADMISSIONS_PROSPECT_INVALID_ELIGIBILITY_STATUS",
    "ADMISSIONS_PROSPECT_IDS_REQUIRED",
  ]) {
    assert(
      helpers.includes(fragment),
      `mapAdmissionsExamRpcError must handle ${fragment}`,
    );
  }
});

// ---------------------------------------------------------------------------
// Grading queue table + form - forked from Examinations, not imported
// ---------------------------------------------------------------------------

test("admissions-exam-grading-queue-table.tsx and admissions-exam-grading-form.tsx are forked from Examinations - neither imports from the examinations feature domain", () => {
  for (const file of [
    "src/features/admissions/components/admissions-exam-grading-queue-table.tsx",
    "src/features/admissions/components/admissions-exam-grading-form.tsx",
  ]) {
    const contents = read(file);
    assert(
      !contents.includes("@/features/examinations/"),
      `${file} must not import from the examinations domain`,
    );
  }
});

test("admissions-exam-grading-form.tsx imports its Server Action from exam-grading-actions.ts, not assessment-grading-actions.ts - the exact reuse pitfall this story called out (a hardcoded top-of-file action import, not a prop)", () => {
  const form = read(
    "src/features/admissions/components/admissions-exam-grading-form.tsx",
  );
  assert(form.includes('from "@/features/admissions/exam-grading-actions"'));
  assert(form.includes("gradeAdmissionsExamSessionAnswer"));
  assert(
    !form.includes('from "@/features/examinations/assessment-grading-actions"'),
  );
});

test("admissions-exam-grading-queue-table.tsx searches by prospect name only - no Class/Department columns or filters, since prospects have neither", () => {
  const table = read(
    "src/features/admissions/components/admissions-exam-grading-queue-table.tsx",
  );
  assert(table.includes('"use client"'));
  assert(
    table.includes("submission.prospectName.toLowerCase().includes(query)"),
  );
  assert(!table.includes("academicLevelFilter"));
  assert(!table.includes("departmentFilter"));
  assert(!table.includes("<TableHead>Class</TableHead>"));
  assert(!table.includes("<TableHead>Department</TableHead>"));
  assert(table.includes('aria-label="Search submissions by prospect name"'));
  assert(
    table.includes(
      "/admissions/exams/${admissionsExamId}/grading/${submission.sessionId}",
    ),
  );
});

// ---------------------------------------------------------------------------
// Grading routes - queue then per-submission, mirroring the Examinations
// two-page pattern
// ---------------------------------------------------------------------------

test("the admissions grading queue route exists at admissions/exams/[examId]/grading and delegates to AdmissionsExamGradingQueueTable, gated on admissions.exam.manage + both modules active", () => {
  const page = read(
    "src/app/(tenant)/[tenantSlug]/admissions/exams/[examId]/grading/page.tsx",
  );
  assert(page.includes("listAdmissionsExamSubmissionsForGrading"));
  assert(page.includes("AdmissionsExamGradingQueueTable"));
  assert(page.includes('"admissions.exam.manage"'));
  assert(page.includes('"admissions"'));
  assert(page.includes('"examinations"'));
  assert(!page.includes("<Table>"));
});

test("the admissions per-submission grading route exists at admissions/exams/[examId]/grading/[sessionId] and delegates to AdmissionsExamGradingForm", () => {
  const page = read(
    "src/app/(tenant)/[tenantSlug]/admissions/exams/[examId]/grading/[sessionId]/page.tsx",
  );
  assert(page.includes("getAdmissionsExamSessionForGrading"));
  assert(page.includes("AdmissionsExamGradingForm"));
  assert(page.includes('"admissions.exam.manage"'));
});

test("exam-workspace.tsx wires a 'Grade submissions' row action into the grading queue route", () => {
  const workspace = read(
    "src/features/admissions/components/exam-workspace.tsx",
  );
  assert(workspace.includes("Grade submissions"));
  assert(workspace.includes("/admissions/exams/${exam.id}/grading"));
});

// ---------------------------------------------------------------------------
// Package results grid + eligibility bulk-action
// ---------------------------------------------------------------------------

test("exam-package-results-actions.ts calls get_admissions_exam_package_results and bulk_set_prospect_eligibility with the exact RPC names/params from 000094, both through authorizeMutation", () => {
  const actions = read(
    "src/features/admissions/exam-package-results-actions.ts",
  );
  assert(actions.includes('"get_admissions_exam_package_results"'));
  assert(actions.includes('"bulk_set_prospect_eligibility"'));
  assert(actions.includes("p_package_id: parsed.data.packageId"));
  assert(actions.includes("p_prospect_ids: parsed.data.prospectIds"));
  assert(
    actions.includes("p_eligibility_status: parsed.data.eligibilityStatus"),
  );
  assert(
    (actions.match(/authorizeMutation\(parsed\.data\.tenantId\)/g) ?? [])
      .length === 2,
    "both getAdmissionsExamPackageResults and bulkSetProspectEligibility must call authorizeMutation",
  );
});

test("exam-package-results-schemas.ts reuses PROSPECT_ELIGIBILITY_STATUS_VALUES from records/prospect-constants.ts rather than redefining the enum", () => {
  const schemas = read(
    "src/features/admissions/exam-package-results-schemas.ts",
  );
  assert(schemas.includes('from "@/features/records/prospect-constants"'));
  assert(schemas.includes("PROSPECT_ELIGIBILITY_STATUS_VALUES"));
});

test("bulkSetProspectEligibility is a plain Server Action taking explicit args (not wired to any effect/mount) - it only ever runs from a direct button click in ExamPackageResultsTable, matching the migration's 'seamless means easy, not automatic' design", () => {
  const actions = read(
    "src/features/admissions/exam-package-results-actions.ts",
  );
  assert(actions.includes("export async function bulkSetProspectEligibility("));
  assert(!actions.includes("useEffect"));

  const table = read(
    "src/features/admissions/components/exam-package-results-table.tsx",
  );
  assert(!table.includes("useEffect"));
  assert(table.includes("bulkSetProspectEligibility"));
  assert(table.includes("Mark eligible"));
  assert(table.includes("Mark ineligible"));
  // Only reachable via a button's onClick -> confirm dialog -> onConfirm,
  // never on mount/render.
  assert(table.includes("onClick={() => setConfirmAction("));
  assert(table.includes("onConfirm={handleBulkEligibility}"));
});

test("ExamPackageResultsTable derives its prospect rows and exam columns from the flat results list itself (no separate exam-list fetch), and renders one row per (prospect, exam) as a matrix", () => {
  const table = read(
    "src/features/admissions/components/exam-package-results-table.tsx",
  );
  assert(table.includes("row.prospectId"));
  assert(table.includes("row.admissionsExamId"));
  assert(table.includes("row.examTitle"));
  assert(table.includes("cellByProspectAndExam"));
  // No combined/aggregate score computed client-side either.
  assert(!table.includes("totalScore"));
  assert(!table.includes("combinedScore"));
});

test("ExamPackageResultsTable's pass/fail badge is green for passed===true, red for passed===false, and neutral/muted for passed===null (not graded yet or no passing_score set) - never coerced to a false Fail", () => {
  const table = read(
    "src/features/admissions/components/exam-package-results-table.tsx",
  );
  assert(table.includes("result.passed === true"));
  assert(table.includes("result.passed === false"));
  assert(table.includes('"success"'));
  assert(table.includes('"destructive"'));
  assert(table.includes('"muted"'));
  assert(table.includes("Not graded"));
});

test("ExamPackageResultsTable shows a distinct 'Not started' state when session_id is null, rather than a blank or zero score", () => {
  const table = read(
    "src/features/admissions/components/exam-package-results-table.tsx",
  );
  assert(table.includes("!result.sessionId"));
  assert(table.includes("Not started"));
});

test("the exam package results route exists at admissions/exam-packages/[packageId]/results and delegates to ExamPackageResultsTable", () => {
  const page = read(
    "src/app/(tenant)/[tenantSlug]/admissions/exam-packages/[packageId]/results/page.tsx",
  );
  assert(page.includes("getAdmissionsExamPackageResults"));
  assert(page.includes("ExamPackageResultsTable"));
  assert(page.includes('"admissions.exam.manage"'));
});

test("exam-package-workspace.tsx wires a 'View results' row action into the results route", () => {
  const workspace = read(
    "src/features/admissions/components/exam-package-workspace.tsx",
  );
  assert(workspace.includes("View results"));
  assert(
    workspace.includes("/admissions/exam-packages/${examPackage.id}/results"),
  );
});
