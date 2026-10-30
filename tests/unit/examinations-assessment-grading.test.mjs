import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read("supabase/migrations/000062_examination_grading.sql");
const sessionsMigration = read(
  "supabase/migrations/000061_assessment_sessions.sql",
);
const assessmentsMigration = read(
  "supabase/migrations/000060_examination_assessments.sql",
);
// recompute_assessment_session_grading/list_assessment_submissions_for_
// grading/get_assessment_session_for_grading were forward-fixed a second
// time by 000070 (per-session question snapshot support) - the facts
// asserted against `migration` (000062) below still hold for aspects 000070
// didn't touch, but the total_questions/max_possible_score computation
// itself changed there, so those specific assertions read from 000070
// instead, matching the current deployed behavior.
const deliverySettingsMigration = read(
  "supabase/migrations/000070_examination_assessment_delivery_settings.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`create or replace function public.${fn}(`);
  assert(start !== -1, `${fn} must exist`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

function latestFnBody(fn) {
  const start = deliverySettingsMigration.indexOf(
    `create or replace function public.${fn}(`,
  );
  assert(start !== -1, `${fn} must exist in 000070`);
  const end = deliverySettingsMigration.indexOf("\n$$;", start);
  return deliverySettingsMigration.slice(start, end);
}

test("Story 11.4 verifies push state was checked - 000061 forward-fixed via alter table, not edited in place", () => {
  assert(
    !sessionsMigration.includes("grading_status"),
    "grading columns must live in the new migration (forward-fix), not edited into the already-pushed 000061",
  );
  assert(migration.includes("alter table public.assessment_sessions"));
  assert(migration.includes("alter table public.assessment_session_answers"));
});

test("Story 11.4's examinations.assessment.grade is a distinct permission from .manage/.read, granted to the same three role templates", () => {
  assert(migration.includes("'examinations.assessment.grade'"));
  for (const role of ["school_administrator", "hod", "teacher"]) {
    assert(
      migration.includes(`('${role}', 'examinations.assessment.grade', true)`),
      `${role} must be granted examinations.assessment.grade`,
    );
  }
  assert(
    !migration.includes("'examinations.assessment.manage'"),
    "this migration must not re-declare .manage - it's already granted by 000060",
  );
});

test("Story 11.4's grading columns are nullable (null score is the not-yet-graded state) with no graded_by column", () => {
  assert(
    migration.includes(
      "add column score numeric check (score is null or score >= 0)",
    ),
  );
  assert(migration.includes("add column feedback text"));
  assert(migration.includes("add column graded_at timestamptz"));
  assert(
    migration.includes(
      "add column grading_status text not null default 'not_graded' check (grading_status in ('not_graded', 'partially_graded', 'graded'))",
    ),
  );
  assert(migration.includes("add column total_score numeric"));
  assert(
    !migration.includes("graded_by"),
    "no graded_by column - matches Finance's established minimalism, recoverable from audit_events instead",
  );
});

test("Story 11.4's auto_grade_assessment_session_answers is service_role-only with no actor resolution", () => {
  const body = fnBody("auto_grade_assessment_session_answers");
  assert(
    !body.includes("resolve_examination_actor"),
    "system-triggered, mirrors expire_stale_assessment_sessions - there is no human actor to resolve",
  );
  assert(
    migration.includes(
      "grant execute on function public.auto_grade_assessment_session_answers(uuid, uuid) to service_role;",
    ),
  );
  assert(
    !migration.includes(
      "grant execute on function public.auto_grade_assessment_session_answers(uuid, uuid) to authenticated;",
    ),
  );
});

test("Story 11.4's staff-facing grading RPCs all call resolve_examination_actor with examinations.assessment.grade and has_assessment_scope, granted to authenticated", () => {
  for (const fn of [
    "grade_assessment_session_answer",
    "list_assessment_submissions_for_grading",
    "get_assessment_session_for_grading",
  ]) {
    const body = fnBody(fn);
    assert(
      body.includes("'examinations.assessment.grade'"),
      `${fn} must gate on examinations.assessment.grade`,
    );
    assert(
      body.includes("has_assessment_scope"),
      `${fn} must check has_assessment_scope`,
    );
  }
  assert(
    migration.includes(
      "grant execute on function public.grade_assessment_session_answer(uuid, text, uuid, numeric, text) to authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.list_assessment_submissions_for_grading(uuid, text, uuid) to authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.get_assessment_session_for_grading(uuid, text, uuid) to authenticated;",
    ),
  );
});

test("Story 11.4's manual grading rejects a session that isn't submitted yet and rejects an out-of-range score server-side", () => {
  const body = fnBody("grade_assessment_session_answer");
  assert(body.includes("EXAMINATION_SESSION_NOT_SUBMITTED"));
  assert(
    body.includes("p_score is null or p_score < 0 or p_score > v_max_score"),
  );
  assert(body.includes("EXAMINATION_SCORE_OUT_OF_RANGE"));
});

test("Story 11.4 audits manual grading on every call (including re-grades), while auto-grading audits once per session, not per answer", () => {
  const manualBody = fnBody("grade_assessment_session_answer");
  assert(
    manualBody.includes("insert into public.audit_events"),
    "grade_assessment_session_answer must audit every call unconditionally",
  );
  assert(
    manualBody.includes("jsonb_build_object('score', v_previous_score"),
    "must capture the previous score/feedback for a re-grade, not just the new value",
  );

  const autoBody = fnBody("auto_grade_assessment_session_answers");
  const auditIndex = autoBody.indexOf("insert into public.audit_events");
  assert(
    auditIndex !== -1,
    "auto-grading must still audit when it scores at least one answer",
  );
  const guardIndex = autoBody.indexOf("if v_graded_count > 0 then");
  assert(
    guardIndex !== -1 && guardIndex < auditIndex,
    "the audit insert must be gated to run once per session (only if answers were graded), not once per answer inside the loop",
  );
  const loopEndIndex = autoBody.indexOf("end loop;");
  assert(
    loopEndIndex !== -1 && loopEndIndex < auditIndex,
    "the audit insert must be outside the per-answer loop",
  );
});

test("Story 11.4 never auto-grades short_answer answers - they stay null (always manually graded)", () => {
  const body = fnBody("auto_grade_assessment_session_answers");
  assert(
    body.includes("question_type in ('multiple_choice', 'true_false')"),
    "the auto-grade loop must only select objective question types",
  );
  assert(!body.includes("'short_answer'"));
});

test("Story 11.4's get_assessment_session_for_grading exposes correct_answer, unlike the participant-facing get_assessment_session_state", () => {
  const gradingBody = fnBody("get_assessment_session_for_grading");
  assert(
    gradingBody.includes("q.correct_answer"),
    "a teacher grading a submission needs to see the answer key",
  );

  const participantBody = sessionsMigration.slice(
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
  assert(
    !participantBody.includes("correct_answer"),
    "the participant-facing RPC must still never expose correct_answer",
  );
});

test("Story 11.4's get_assessment_session_for_grading is single-row-safe (not driven by an INNER JOIN that could produce zero rows)", () => {
  const body = fnBody("get_assessment_session_for_grading");
  assert(
    !/group by/i.test(body),
    "must use the subquery + LEFT JOIN shape (000061's own code-review fix), not an INNER JOIN/GROUP BY that loses the row entirely for a zero-question assessment",
  );
  assert(body.includes("coalesce(qs.questions, '[]'::jsonb)"));
});

test("Story 11.4's list_assessment_submissions_for_grading only returns submitted sessions", () => {
  const body = fnBody("list_assessment_submissions_for_grading");
  assert(body.includes("s.status = 'submitted'"));
});

// 000070 forward-fix: max_possible_score is no longer the assessment-wide
// get_assessment_total_points reused for every row - once a session can
// have its own question subset (pick-N-of-M), different sessions can
// legitimately have different totals, so this becomes a per-row
// correlated subquery instead. See
// examinations-assessment-delivery-settings.test.mjs for full coverage.
test("000070: list_assessment_submissions_for_grading no longer reuses the assessment-wide get_assessment_total_points for max_possible_score", () => {
  const body = latestFnBody("list_assessment_submissions_for_grading");
  assert(
    !body.includes("get_assessment_total_points"),
    "max_possible_score must be computed per-session now, not from the shared pool-wide total",
  );
});

test("Story 11.4's ICT-support RPCs remain untouched - still answer-content-free, still gated on .support not .grade", () => {
  for (const fn of [
    "get_assessment_session_support_view",
    "list_assessment_sessions_for_support",
  ]) {
    const body = sessionsMigration.slice(
      sessionsMigration.indexOf(`create or replace function public.${fn}(`),
      sessionsMigration.indexOf(
        "\n$$;",
        sessionsMigration.indexOf(`create or replace function public.${fn}(`),
      ),
    );
    assert(!body.includes("assessment_session_answers"));
    assert(!body.includes("examinations.assessment.grade"));
    assert(body.includes("examinations.assessment_session.support"));
  }
});

test("Story 11.4 wires auto-grading into both submitAssessmentSession and forceSubmitAssessmentSession", () => {
  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  const submitStart = actions.indexOf(
    "export async function submitAssessmentSession",
  );
  const submitEnd = actions.indexOf(
    "export async function generateAssessmentAccessCodes",
    submitStart,
  );
  assert(submitStart !== -1 && submitEnd !== -1);
  const submitBody = actions.slice(submitStart, submitEnd);
  assert(
    submitBody.includes("auto_grade_assessment_session_answers"),
    "submitAssessmentSession must call auto_grade_assessment_session_answers after a successful submit",
  );

  const forceStart = actions.indexOf(
    "export async function forceSubmitAssessmentSession",
  );
  assert(forceStart !== -1);
  const forceBody = actions.slice(forceStart);
  assert(forceBody.includes("auto_grade_assessment_session_answers"));
});

test("Story 11.4's TypeScript grading layer is wired with the expected exports", () => {
  const schemas = read(
    "src/features/examinations/assessment-grading-schemas.ts",
  );
  assert(schemas.includes("export const gradeAssessmentSessionAnswerSchema"));
  assert(/feedback:[\s\S]*?\.max\(2000\)/.test(schemas));

  const actions = read(
    "src/features/examinations/assessment-grading-actions.ts",
  );
  assert(actions.includes('"use server"'));
  assert(
    actions.includes("export async function gradeAssessmentSessionAnswer"),
  );
  assert(
    actions.includes(
      "export async function listAssessmentSubmissionsForGrading",
    ),
  );
  assert(
    actions.includes("export async function getAssessmentSessionForGrading"),
  );
  assert(
    actions.includes("createServerSupabaseClient"),
    "staff-facing grading actions must use the normal authenticated client, not service_role",
  );
  assert(
    !actions.includes("createServiceRoleSupabaseClient"),
    "assessment-grading-actions.ts is staff-facing only - service_role usage belongs in assessment-session-actions.ts",
  );

  const errorHelpers = read(
    "src/features/examinations/examination-action-helpers.ts",
  );
  assert(errorHelpers.includes("SESSION_NOT_SUBMITTED"));
  assert(errorHelpers.includes("SCORE_OUT_OF_RANGE"));
});

test("Story 11.4 UI wiring: grading queue and per-submission grading routes, canGrade-gated row action", () => {
  const workspace = read(
    "src/features/examinations/components/assessment-workspace.tsx",
  );
  assert(workspace.includes("canGrade"));
  assert(workspace.includes("Grade submissions"));
  assert(workspace.includes("/grading`"));

  const assessmentsPage = read(
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/page.tsx",
  );
  assert(assessmentsPage.includes("examinations.assessment.grade"));
  assert(assessmentsPage.includes("canGrade={canGrade}"));

  const queuePage = read(
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/[assessmentId]/grading/page.tsx",
  );
  assert(queuePage.includes("listAssessmentSubmissionsForGrading"));

  const sessionPage = read(
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/[assessmentId]/grading/[sessionId]/page.tsx",
  );
  assert(sessionPage.includes("getAssessmentSessionForGrading"));
  assert(sessionPage.includes("AssessmentGradingForm"));

  const form = read(
    "src/features/examinations/components/assessment-grading-form.tsx",
  );
  assert(form.includes("gradeAssessmentSessionAnswer"));
  assert(
    form.includes('Badge variant="outline">Auto-graded'),
    "an auto-graded question must still be labeled as such",
  );
});

test("Story 11.4 touches nothing under the public route tree - grading stays teacher-facing only", () => {
  const workspace = read(
    "src/features/examinations/components/assessment-grading-form.tsx",
  );
  assert(!workspace.includes("(public)"));

  const srcFiles = [
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/[assessmentId]/grading/page.tsx",
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/[assessmentId]/grading/[sessionId]/page.tsx",
  ];
  for (const file of srcFiles) {
    assert(
      fs.existsSync(file),
      `${file} must exist under the (tenant) route tree`,
    );
  }
  assert(!fs.existsSync("src/app/(public)/examinations"));
});

test("Story 11.4 keeps get_assessment_total_points and assessment_questions/questions untouched (000060 not edited in place)", () => {
  assert(
    assessmentsMigration.includes("get_assessment_total_points"),
    "the reused RPC must still be defined in its original migration",
  );
});

// -----------------------------------------------------------------------
// Code review fixes (2026-08-02)
// -----------------------------------------------------------------------

test("Code review: auto_grade_assessment_session_answers and get_assessment_session_for_grading both reject a non-submitted session", () => {
  const autoBody = fnBody("auto_grade_assessment_session_answers");
  assert(autoBody.includes("EXAMINATION_SESSION_NOT_SUBMITTED"));

  const gradingBody = fnBody("get_assessment_session_for_grading");
  assert(gradingBody.includes("EXAMINATION_SESSION_NOT_SUBMITTED"));
});

test("Code review: auto-grading is idempotent - only touches an answer whose score is still null", () => {
  const body = fnBody("auto_grade_assessment_session_answers");
  assert(body.includes("and sa.score is null"));
});

test("Code review: recompute_assessment_session_grading locks the session row before its aggregate read, and grade_assessment_session_answer locks its own session lookup too", () => {
  const recomputeBody = fnBody("recompute_assessment_session_grading");
  const lockIndex = recomputeBody.indexOf("for update");
  const aggregateIndex = recomputeBody.indexOf("count(*) filter");
  assert(lockIndex !== -1 && aggregateIndex !== -1);
  assert(
    lockIndex < aggregateIndex,
    "the session row must be locked before the aggregate read, not after",
  );

  const manualBody = fnBody("grade_assessment_session_answer");
  const sessionSelectIndex = manualBody.indexOf("into v_session");
  const forUpdateAfterSession = manualBody.indexOf(
    "for update",
    sessionSelectIndex,
  );
  const nextSelectIndex = manualBody.indexOf("select", sessionSelectIndex + 20);
  assert(
    forUpdateAfterSession !== -1 &&
      (nextSelectIndex === -1 || forUpdateAfterSession < nextSelectIndex),
    "grade_assessment_session_answer must lock its own session row lookup",
  );
});

test("Code review: grade_assessment_session_answer explicitly guards a NULL max_score before the range check", () => {
  const body = fnBody("grade_assessment_session_answer");
  const nullGuardIndex = body.indexOf("if v_max_score is null then");
  const rangeCheckIndex = body.indexOf("EXAMINATION_SCORE_OUT_OF_RANGE");
  assert(nullGuardIndex !== -1 && rangeCheckIndex !== -1);
  assert(nullGuardIndex < rangeCheckIndex);
});

test("Code review: recompute_assessment_session_grading counts total_questions from a real question set, not just existing answer rows - a skipped question is no longer invisible", () => {
  const body = fnBody("recompute_assessment_session_grading");
  assert(
    body.includes("from public.assessment_questions aq"),
    "must count total_questions from assessment_questions, not just assessment_session_answers",
  );
  assert(body.includes("v_ungraded_answers = 0"));
});

// 000070 forward-fix: total_questions now counts THIS session's own
// assessment_session_questions snapshot, not the assessment's full pool -
// necessary once pool size and per-session size can diverge under
// pick-N-of-M. See examinations-assessment-delivery-settings.test.mjs for
// full coverage.
test("000070: recompute_assessment_session_grading counts total_questions from the session's own snapshot, not the assessment-wide pool", () => {
  const body = latestFnBody("recompute_assessment_session_grading");
  assert(body.includes("from public.assessment_session_questions ssq"));
  assert(
    !body.includes("from public.assessment_questions aq"),
    "must no longer count from the assessment-wide assessment_questions pool",
  );
});

test("Code review: list_assessment_submissions_for_grading returns answered_count/total_questions for the queue's completeness indicator", () => {
  const body = fnBody("list_assessment_submissions_for_grading");
  assert(body.includes("answered_count"));
  assert(body.includes("total_questions"));
  assert(
    migration.includes("answered_count integer,\n  total_questions integer") ||
      (migration.includes("answered_count integer") &&
        migration.includes("total_questions integer")),
  );
});

test("Code review: both grading UPDATE statements are scoped by tenant_id, not just id", () => {
  const autoBody = fnBody("auto_grade_assessment_session_answers");
  assert(
    autoBody.includes(
      "where id = v_answer.answer_id and tenant_id = p_tenant_id",
    ),
  );

  const manualBody = fnBody("grade_assessment_session_answer");
  assert(
    manualBody.includes("where id = p_answer_id and tenant_id = p_tenant_id"),
  );
});

test("Code review: get_assessment_session_for_grading prefers the answer's own snapshotted prompt/options over the live question, falling back to live only when unanswered", () => {
  const body = fnBody("get_assessment_session_for_grading");
  assert(body.includes("coalesce(sa.question_prompt, q.prompt)"));
  assert(body.includes("coalesce(sa.question_options, q.options)"));
  assert(
    body.includes("'correctAnswer', q.correct_answer"),
    "correct_answer must stay live per Resolved Decision 3",
  );
});

test("Code review: the grading schema rejects a blank score instead of silently coercing it to 0", () => {
  const schemas = read(
    "src/features/examinations/assessment-grading-schemas.ts",
  );
  assert(schemas.includes('.min(1, "Enter a score.")'));
  assert(
    !/score:\s*z\.coerce\.number\(\)/.test(schemas),
    "score must not be a bare z.coerce.number() - that coerces an empty string to 0",
  );
});

test("Code review: the grading queue page handles an RPC failure explicitly instead of rendering it as an empty list", () => {
  const queuePage = read(
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/[assessmentId]/grading/page.tsx",
  );
  assert(queuePage.includes("if (!result.ok)"));
  assert(
    !queuePage.includes("result.ok ? result.data.submissions : []"),
    "a failure must no longer be silently rendered as an empty submissions list",
  );
});

test("Code review: the grading form always renders the editable score form (auto-graded questions are correctable), fixes the toast/field-error double-fire, and refreshes after a successful grade", () => {
  const form = read(
    "src/features/examinations/components/assessment-grading-form.tsx",
  );
  assert(
    !form.includes("isAutoGradedAndScored"),
    "the old read-only-forever flag must be gone",
  );
  assert(
    form.includes("!state.error.fieldErrors"),
    "a toast must not fire alongside a field-level error",
  );
  assert(form.includes("router.refresh()"));
});

test("Code review: the per-submission grading page surfaces answered/total completeness", () => {
  const sessionPage = read(
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/[assessmentId]/grading/[sessionId]/page.tsx",
  );
  assert(sessionPage.includes("answeredCount"));
});

// -----------------------------------------------------------------------
// Story 11.6 code review fix (2026-08-03)
// -----------------------------------------------------------------------

test("Story 11.6 code review: a fully-graded session with zero answer rows gets total_score = 0, not null - the 'graded' branch coalesces before it, so it never reaches the read layer as an invisible NULL", () => {
  const body = fnBody("recompute_assessment_session_grading");
  const gradedBranchStart = body.indexOf("v_grading_status := 'graded';");
  assert(gradedBranchStart !== -1);
  const nextBranchStart = body.indexOf(
    "elsif v_scored_answers > 0 then",
    gradedBranchStart,
  );
  const gradedBranchBody = body.slice(gradedBranchStart, nextBranchStart);
  assert(
    gradedBranchBody.includes("v_total_score := coalesce(v_total_score, 0);"),
    "a graded session must never carry a null total_score - Story 7.5's published-result RPCs and Story 7.6's performance overview both depend on this invariant to avoid silently excluding a legitimate zero score",
  );
});
