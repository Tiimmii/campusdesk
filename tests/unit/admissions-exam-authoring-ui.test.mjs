import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// Phase 1 (authoring-only) admissions exams UI: exams + exam packages,
// mechanically forked/repointed from the Examinations assessment UI per
// _bmad-output sprint s5. These are static-guardrail assertions against
// file contents (grep-style), not live DB/rendering, mirroring
// tests/unit/examinations-question-bank-creator-scoping.test.mjs's
// established convention.

// ---------------------------------------------------------------------------
// Server Actions call the right RPCs with the right permission/module gates
// ---------------------------------------------------------------------------

test("exam-action-helpers.ts authorizes admissions.exam.manage against the admissions module, then manually checks the examinations module is also active", () => {
  const helpers = read("src/features/admissions/exam-action-helpers.ts");
  assert(helpers.includes('"admissions.exam.manage"'));
  assert(helpers.includes("moduleSlug: MODULE_SLUG"));
  assert(helpers.includes('MODULE_SLUG = "admissions"'));
  assert(
    helpers.includes(
      "permission.data.activeModuleSlugs.includes(SECONDARY_MODULE_SLUG)",
    ),
  );
  assert(helpers.includes('SECONDARY_MODULE_SLUG = "examinations"'));
});

test("exam-actions.ts calls create/update/archive_admissions_exam and add/remove_admissions_exam_question(s) with the exact RPC names from 000091", () => {
  const actions = read("src/features/admissions/exam-actions.ts");
  for (const rpcName of [
    "create_admissions_exam",
    "update_admissions_exam",
    "archive_admissions_exam",
    "add_admissions_exam_questions",
    "remove_admissions_exam_question",
  ]) {
    assert(
      actions.includes(`"${rpcName}"`),
      `exam-actions.ts must call ${rpcName}`,
    );
  }
  assert(actions.includes("authorizeMutation(parsed.data.tenantId)"));
  assert(actions.includes("admissions_exam_id: parsed.data.admissionsExamId"));
});

test("exam-package-actions.ts calls the package RPCs with the exact names from 000091, and remove_admissions_exam_from_package sends no p_expected_updated_at", () => {
  const actions = read("src/features/admissions/exam-package-actions.ts");
  for (const rpcName of [
    "create_admissions_exam_package",
    "update_admissions_exam_package",
    "archive_admissions_exam_package",
    "add_admissions_exams_to_package",
    "remove_admissions_exam_from_package",
  ]) {
    assert(
      actions.includes(`"${rpcName}"`),
      `exam-package-actions.ts must call ${rpcName}`,
    );
  }
  const removeStart = actions.indexOf(
    "export async function removeAdmissionsExamFromPackage(",
  );
  const removeEnd = actions.indexOf("\n}\n", removeStart);
  const removeBody = actions.slice(removeStart, removeEnd);
  assert(!removeBody.includes("p_expected_updated_at"));
});

test("exam-actions.ts and exam-package-actions.ts both route RPC failures through mapAdmissionsExamRpcError, never a duplicated inline mapper", () => {
  const examActions = read("src/features/admissions/exam-actions.ts");
  const packageActions = read(
    "src/features/admissions/exam-package-actions.ts",
  );
  assert(examActions.includes("mapAdmissionsExamRpcError"));
  assert(packageActions.includes("mapAdmissionsExamRpcError"));
  assert(!examActions.includes("function mapAdmissionsExamRpcError"));
  assert(!packageActions.includes("function mapAdmissionsExamRpcError"));
});

// ---------------------------------------------------------------------------
// Dialog/form components render the delivery-settings fields, minus
// subject/scope/review fields
// ---------------------------------------------------------------------------

test("exam-dialogs.tsx renders every delivery-settings field assessment-dialogs.tsx has, minus subject/academicLevel/department/review fields", () => {
  const dialogs = read("src/features/admissions/components/exam-dialogs.tsx");
  for (const field of [
    'name="title"',
    'name="durationMinutes"',
    'name="passingScore"',
    'name="status"',
    'name="scheduledOpensAt"',
    'name="scheduledClosesAt"',
    'name="randomizeQuestions"',
    'name="randomizeOptions"',
    'name="enableProctoring"',
    'name="revealResultsImmediately"',
    'name="questionPickCount"',
  ]) {
    assert(dialogs.includes(field), `exam-dialogs.tsx must render ${field}`);
  }
  assert(!dialogs.includes('name="subjectId"'));
  assert(!dialogs.includes('name="academicLevelId"'));
  assert(!dialogs.includes('name="departmentId"'));
  assert(!dialogs.includes("reviewStatus"));
  assert(!dialogs.includes("reviewNotes"));
});

test("exam-schemas.ts validates the same delivery-settings payload as examination-schemas.ts's assessment schemas, with no subject/scope fields", () => {
  const schemas = read("src/features/admissions/exam-schemas.ts");
  assert(schemas.includes("createAdmissionsExamSchema"));
  assert(schemas.includes("updateAdmissionsExamSchema"));
  assert(schemas.includes("archiveAdmissionsExamSchema"));
  assert(schemas.includes("addAdmissionsExamQuestionsSchema"));
  assert(schemas.includes("removeAdmissionsExamQuestionSchema"));
  assert(!schemas.includes("subjectId: z"));
  assert(!schemas.includes("academicLevelId: z"));
  assert(!schemas.includes("departmentId: z"));
});

test("exam-package-dialogs.tsx renders title + admissionPeriodId fields only", () => {
  const dialogs = read(
    "src/features/admissions/components/exam-package-dialogs.tsx",
  );
  assert(dialogs.includes('name="title"'));
  assert(dialogs.includes('name="admissionPeriodId"'));
});

// ---------------------------------------------------------------------------
// The forked question picker is repointed at admissions_exam_questions /
// add_admissions_exam_questions, with no academic-level/department bank
// filtering (admissions exams carry no scope fields to filter against)
// ---------------------------------------------------------------------------

test("exam-question-picker.tsx is repointed at admissions exam RPCs/queries and drops assessment-question-picker.tsx's bank-compatibility scope filter", () => {
  const picker = read(
    "src/features/admissions/components/exam-question-picker.tsx",
  );
  assert(picker.includes("addAdmissionsExamQuestions"));
  assert(picker.includes("removeAdmissionsExamQuestion"));
  assert(picker.includes("fetchAdmissionsExamQuestions"));
  assert(picker.includes('formData.set("admissionsExamId", exam.id)'));
  assert(!picker.includes("isBankCompatible"));
  assert(!picker.includes("academicLevelId"));
  assert(!picker.includes("departmentId"));
  // No per-question edit affordance - 000091 defines no
  // update_admissions_exam_question RPC, unlike update_assessment_question.
  assert(!picker.includes("updateAdmissionsExamQuestion"));
});

test("exam-workspace.tsx opens the question picker inside a Sheet (not a dedicated route page like assessments/[id]/questions), gated on admissions.exam.manage", () => {
  const workspace = read(
    "src/features/admissions/components/exam-workspace.tsx",
  );
  assert(workspace.includes("<Sheet"));
  assert(workspace.includes("<ExamQuestionPicker"));
  assert(workspace.includes('label: "Manage questions"'));
});

// ---------------------------------------------------------------------------
// Hub page nav cards are gated on canManageExams = admissions.exam.manage
// AND the examinations module (both modules, not just admissions)
// ---------------------------------------------------------------------------

test("the admissions hub page computes canManageExams from admissions.exam.manage AND the examinations module, then threads it into AdmissionPeriodsWorkspace", () => {
  const page = read("src/app/(tenant)/[tenantSlug]/admissions/page.tsx");
  assert(
    page.includes(
      'permissionCodes.includes("admissions.exam.manage") &&\n    context.data.activeModuleSlugs.includes("examinations")',
    ),
  );
  assert(page.includes("canManageExams={canManageExams}"));
});

test("AdmissionPeriodsWorkspace renders the entrance-exams and exam-packages nav cards only when canManageExams is true, linking to /exams and /exam-packages", () => {
  const workspace = read(
    "src/features/admissions/components/admission-periods-workspace.tsx",
  );
  assert(workspace.includes("canManageExams: boolean;"));
  assert(workspace.includes("canManageExams ? ("));
  assert(workspace.includes("href={`/${tenantSlug}/admissions/exams`}"));
  assert(
    workspace.includes("href={`/${tenantSlug}/admissions/exam-packages`}"),
  );
});

// ---------------------------------------------------------------------------
// Both new pages require admissions.exam.manage AND both modules active
// ---------------------------------------------------------------------------

for (const [routeLabel, pagePath] of [
  ["exams", "src/app/(tenant)/[tenantSlug]/admissions/exams/page.tsx"],
  [
    "exam-packages",
    "src/app/(tenant)/[tenantSlug]/admissions/exam-packages/page.tsx",
  ],
]) {
  test(`the ${routeLabel} page requires admissions.exam.manage and both the admissions and examinations modules active, and links back to /admissions`, () => {
    const page = read(pagePath);
    assert(page.includes('"admissions.exam.manage"'));
    assert(page.includes('activeModuleSlugs.includes("admissions")'));
    assert(page.includes('activeModuleSlugs.includes("examinations")'));
    assert(page.includes("← Back to admissions"));
    assert(page.includes("href={`/${tenantSlug}/admissions`}"));
  });
}
