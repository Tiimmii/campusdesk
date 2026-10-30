import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000063_examination_publication.sql",
);
const gradingMigration = read(
  "supabase/migrations/000062_examination_grading.sql",
);
const sessionsMigration = read(
  "supabase/migrations/000061_assessment_sessions.sql",
);
const guardianMigration = read(
  "supabase/migrations/000019_parent_guardian_records_foundation.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`create or replace function public.${fn}(`);
  assert(start !== -1, `${fn} must exist`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

test("Story 11.5 verifies push state was checked - 000060 forward-fixed via alter table, not edited in place", () => {
  assert(
    !gradingMigration.includes("results_published_at"),
    "results_published_at must live in the new migration, not 000062",
  );
  assert(migration.includes("alter table public.assessments"));
  assert(migration.includes("add column results_published_at timestamptz"));
});

test("Story 11.5's examinations.assessment.publish is the actual approval gate - granted to school_administrator only, NOT teacher/hod", () => {
  assert(migration.includes("'examinations.assessment.publish'"));
  assert(
    migration.includes(
      "('school_administrator', 'examinations.assessment.publish', true)",
    ),
  );
  assert(
    !migration.includes("('teacher', 'examinations.assessment.publish'"),
    "teacher must not be granted publish authority - that would erase the approval gate",
  );
  assert(
    !migration.includes("('hod', 'examinations.assessment.publish'"),
    "hod must not be granted publish authority - that would erase the approval gate",
  );
});

test("Story 11.5's publish_assessment_results locks the assessment row and validates completeness before publishing", () => {
  const body = fnBody("publish_assessment_results");
  assert(body.includes("'examinations.assessment.publish'"));
  assert(body.includes("has_assessment_scope"));

  const lockIndex = body.indexOf("for update");
  const statusCheckIndex = body.indexOf("EXAMINATION_ASSESSMENT_NOT_COMPLETED");
  assert(lockIndex !== -1 && statusCheckIndex !== -1);
  assert(
    lockIndex < statusCheckIndex,
    "the assessment row must be locked before the pre-flight checks run",
  );

  assert(body.includes("EXAMINATION_NO_SUBMISSIONS_TO_PUBLISH"));
  assert(body.includes("EXAMINATION_GRADING_INCOMPLETE"));
  assert(body.includes("grading_status <> 'graded'"));
});

test("Story 11.5's publish_assessment_results audits exactly once per call", () => {
  const body = fnBody("publish_assessment_results");
  const count = (body.match(/insert into public\.audit_events/g) ?? []).length;
  assert.equal(count, 1);
});

test("Story 11.5's get_published_assessment_result requires both a published assessment and the caller's own submitted session", () => {
  const body = fnBody("get_published_assessment_result");
  assert(body.includes("v_assessment.results_published_at is null"));
  assert(body.includes("v_session.status <> 'submitted'"));
  assert(
    body.includes("auth.uid()"),
    "must resolve the caller's own identity, never trust a client-supplied student id",
  );
  assert(
    !body.includes("p_student_id"),
    "must never accept a client-supplied student id parameter",
  );
});

test("Story 11.5's get_published_assessment_result and list_published_assessment_results never expose correct_answer", () => {
  for (const fn of [
    "get_published_assessment_result",
    "list_published_assessment_results",
  ]) {
    const body = fnBody(fn);
    assert(
      !body.includes("correct_answer"),
      `${fn} must never select or expose correct_answer`,
    );
  }
});

test("Story 11.5's get_published_assessment_result computes total points inline rather than calling the .read-gated get_assessment_total_points", () => {
  const body = fnBody("get_published_assessment_result");
  assert(
    !body.includes("get_assessment_total_points"),
    "get_assessment_total_points gates on examinations.assessment.read, which a student never holds - calling it here would incorrectly reject the student this RPC exists to serve",
  );
  assert(body.includes("sum(coalesce(aq.points_override, q.points))"));
});

test("Story 11.5's student-facing RPCs are granted to authenticated, not service_role - a real auth.uid() exists here", () => {
  for (const fn of [
    "get_published_assessment_result",
    "list_published_assessment_results",
  ]) {
    assert(
      migration.includes(
        `grant execute on function public.${fn}(uuid, text, uuid) to authenticated;`,
      ) ||
        migration.includes(
          `grant execute on function public.${fn}(uuid, text) to authenticated;`,
        ),
      `${fn} must be granted to authenticated`,
    );
    assert(
      !migration.includes(
        `grant execute on function public.${fn}(uuid, text, uuid) to service_role;`,
      ) &&
        !migration.includes(
          `grant execute on function public.${fn}(uuid, text) to service_role;`,
        ),
      `${fn} must not also be granted to service_role`,
    );
  }
});

test("Story 11.5's grading RPCs (000062) are untouched - no results_published_at gate anywhere in grading", () => {
  assert(
    !gradingMigration.includes("results_published_at"),
    "grading must remain possible on an unpublished assessment - that is the entire point of the draft/publish separation",
  );
});

test("Story 11.5 does not add any guardian-facing authentication, RPC, or route - guardians still cannot sign in anywhere", () => {
  const guardiansTableStart = guardianMigration.indexOf(
    "create table public.guardians",
  );
  const guardiansTableEnd = guardianMigration.indexOf(
    ");",
    guardiansTableStart,
  );
  const guardiansTableBody = guardianMigration.slice(
    guardiansTableStart,
    guardiansTableEnd,
  );
  assert(
    !guardiansTableBody.includes("auth_user_id"),
    "confirms the guardian login gap this story explicitly works around still holds - guardians has no auth linkage column",
  );
  assert(
    !migration.includes("public.guardians") &&
      !migration.includes("public.student_guardians"),
    "this migration must never reference the guardians tables directly",
  );

  const publicationActions = read(
    "src/features/examinations/assessment-publication-actions.ts",
  );
  assert(!publicationActions.toLowerCase().includes("guardian"));
});

test("Story 11.5's TypeScript publication layer is wired with the expected exports", () => {
  const actions = read(
    "src/features/examinations/assessment-publication-actions.ts",
  );
  assert(actions.includes('"use server"'));
  assert(actions.includes("export async function publishAssessmentResults"));
  assert(
    actions.includes("export async function getPublishedAssessmentResult"),
  );
  assert(
    actions.includes("export async function listPublishedAssessmentResults"),
  );
  assert(
    actions.includes("createServerSupabaseClient"),
    "must use the normal authenticated client, not service_role",
  );
  assert(!actions.includes("createServiceRoleSupabaseClient"));

  const errorHelpers = read(
    "src/features/examinations/examination-action-helpers.ts",
  );
  assert(errorHelpers.includes("ASSESSMENT_NOT_COMPLETED"));
  assert(errorHelpers.includes("GRADING_INCOMPLETE"));
});

test("Story 11.5 UI wiring: canPublish-gated row action, publish confirmation dialog, and student result routes", () => {
  const workspace = read(
    "src/features/examinations/components/assessment-workspace.tsx",
  );
  assert(workspace.includes("canPublish"));
  assert(workspace.includes("Publish results"));
  assert(workspace.includes('assessment.status === "completed"'));

  const assessmentsPage = read(
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/page.tsx",
  );
  assert(assessmentsPage.includes("examinations.assessment.publish"));
  assert(assessmentsPage.includes("canPublish={canPublish}"));

  const dialog = read(
    "src/features/examinations/components/assessment-publish-dialog.tsx",
  );
  assert(dialog.includes("publishAssessmentResults"));
  assert(dialog.includes("listAssessmentSubmissionsForGrading"));

  const resultsListPage = read(
    "src/app/(tenant)/[tenantSlug]/examinations/results/page.tsx",
  );
  assert(resultsListPage.includes("listPublishedAssessmentResults"));

  const resultDetailPage = read(
    "src/app/(tenant)/[tenantSlug]/examinations/results/[assessmentId]/page.tsx",
  );
  assert(resultDetailPage.includes("getPublishedAssessmentResult"));
  assert(
    !resultDetailPage.toLowerCase().includes("correctanswer"),
    "the student-facing detail page must never reference a correct-answer field",
  );
});

test("Story 11.5 keeps 000061's participant-facing get_assessment_session_state untouched (correct_answer still stripped there too)", () => {
  const body = sessionsMigration.slice(
    sessionsMigration.indexOf(
      "create or replace function public.get_assessment_session_state(",
    ),
    sessionsMigration.indexOf(
      "\n$$;",
      sessionsMigration.indexOf(
        "create or replace function public.get_assessment_session_state(",
      ),
    ),
  );
  assert(!body.includes("correct_answer"));
});

// -----------------------------------------------------------------------
// Code review fixes (2026-08-02)
// -----------------------------------------------------------------------

test("Code review: publish_assessment_results is idempotent - a second publish call returns the existing state without re-auditing", () => {
  const body = fnBody("publish_assessment_results");
  const idempotentReturnIndex = body.indexOf(
    "v_assessment.results_published_at is not null then",
  );
  const statusCheckIndex = body.indexOf("EXAMINATION_ASSESSMENT_NOT_COMPLETED");
  const auditIndex = body.indexOf("insert into public.audit_events");
  assert(
    idempotentReturnIndex !== -1,
    "must check for an already-published assessment",
  );
  assert(
    idempotentReturnIndex < statusCheckIndex &&
      idempotentReturnIndex < auditIndex,
    "the idempotent early return must happen before the status check and before auditing",
  );
});

test("Code review: get_published_assessment_result and list_published_assessment_results both require grading_status = 'graded', closing the no-partial-publication gap", () => {
  const singleBody = fnBody("get_published_assessment_result");
  assert(singleBody.includes("v_session.grading_status <> 'graded'"));

  const listBody = fnBody("list_published_assessment_results");
  assert(listBody.includes("s.grading_status = 'graded'"));
});

test("Code review: get_published_assessment_result returns options so a multiple_choice answer can be resolved to its label", () => {
  const body = fnBody("get_published_assessment_result");
  assert(body.includes("'options', coalesce(sa.question_options, q.options)"));
});

test("Code review: mapExaminationRpcError has branches for RESULT_PROFILE_REQUIRED and RESULT_TENANT_NOT_ACTIVE", () => {
  const errorHelpers = read(
    "src/features/examinations/examination-action-helpers.ts",
  );
  assert(errorHelpers.includes("RESULT_PROFILE_REQUIRED"));
  assert(errorHelpers.includes("RESULT_TENANT_NOT_ACTIVE"));
});

test("Code review: the 'Publish results' row action is shown disabled with a reason for a .grade-only actor, not hidden entirely (AC2)", () => {
  const workspace = read(
    "src/features/examinations/components/assessment-workspace.tsx",
  );
  const publishActionStart = workspace.indexOf('label: "Publish results"');
  const publishActionEnd = workspace.indexOf("},", publishActionStart);
  const publishActionBody = workspace.slice(
    publishActionStart,
    publishActionEnd,
  );
  assert(
    publishActionBody.includes("disabledReason"),
    "must use disabledReason so a blocked actor sees why, not just an absent action",
  );
  assert(!publishActionBody.includes("canPublish &&"));
});

test("Code review: the student result detail page resolves a multiple_choice answer to its option label, not a raw id", () => {
  const detailPage = read(
    "src/app/(tenant)/[tenantSlug]/examinations/results/[assessmentId]/page.tsx",
  );
  assert(detailPage.includes("question.options"));
  assert(
    detailPage.includes("option?.text"),
    "must resolve the stored option id to its display text",
  );
});

test("Code review: the results list page no longer asserts a specific-but-possibly-wrong failure cause", () => {
  const listPage = read(
    "src/app/(tenant)/[tenantSlug]/examinations/results/page.tsx",
  );
  assert(
    !listPage.includes("isn&rsquo;t linked to a student record"),
    "must not confidently claim a specific cause for every possible failure",
  );
});

test("Code review: the publish dialog handles a failed pre-flight fetch, a network error, and a stale response", () => {
  const dialog = read(
    "src/features/examinations/components/assessment-publish-dialog.tsx",
  );
  assert(
    dialog.includes("setFetchError"),
    "a failed listAssessmentSubmissionsForGrading call must not silently show as zero submissions",
  );
  assert(
    dialog.includes(".catch("),
    "a network failure must not leave the dialog stuck loading forever",
  );
  assert(
    dialog.includes("let cancelled = false") &&
      dialog.includes("cancelled = true"),
    "a stale response from a previous assessment must not overwrite the current one's state",
  );
});
