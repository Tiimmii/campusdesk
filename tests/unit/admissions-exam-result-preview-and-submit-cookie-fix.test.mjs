import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000096_admissions_exam_result_preview_and_submit_cookie_fix.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000096`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// User report: submitting a prospect exam and then reloading/revisiting the
// entry URL landed back on the bare access-code entry form (looking like a
// login prompt) instead of a "submitted" confirmation. Root cause: both
// submitAdmissionsExamSession and submitAssessmentSession proactively
// cleared the participant's httpOnly session cookie right after a
// successful submit, even though the entry pages for both domains already
// special-case "render the runtime for ANY resolvable status, including
// submitted" for exactly this reload/revisit case - there was just never a
// cookie left to resolve against. This migration adds the other half the
// user asked for in the same request: "The confirmation page could show the
// student result if it was toggled earlier" - a get_own_admissions_exam_
// session_result RPC mirroring the already-live get_own_assessment_session_
// result (000086) exactly, adapted to the parallel admissions_exam_* tables.

test("get_own_admissions_exam_session_result is session-key authenticated and returns zero rows - not a false-flag column - when not submitted or reveal_results_immediately is off", () => {
  const body = fnBody("get_own_admissions_exam_session_result");
  assert(
    body.includes(
      "where s.tenant_id = p_tenant_id and s.session_key = p_session_key;",
    ),
  );
  assert(body.includes("ADMISSIONS_EXAM_SESSION_NOT_FOUND"));
  assert(
    (body.match(/\n\s+return;\n/g) ?? []).length === 2,
    "must bail with zero rows both when not submitted and when reveal_results_immediately is off",
  );
  assert(body.includes("v_session.status <> 'submitted'"));
  assert(body.includes("not v_exam.reveal_results_immediately"));
  assert(
    migration.includes(
      "grant execute on function public.get_own_admissions_exam_session_result(uuid, uuid) to service_role;",
    ),
  );
  assert(
    migration.includes(
      "revoke all on function public.get_own_admissions_exam_session_result(uuid, uuid) from public, anon, authenticated;",
    ),
  );
});

test("get_own_admissions_exam_session_result computes score_so_far as a direct sum over admissions_exam_session_answers.score and max_possible_score from THIS session's own admissions_exam_session_questions snapshot, not the full exam question pool", () => {
  const body = fnBody("get_own_admissions_exam_session_result");
  assert(body.includes("from public.admissions_exam_session_answers sa"));
  assert(
    body.includes("from public.admissions_exam_session_questions ssq"),
    "max_possible_score must come from the per-session question snapshot",
  );
  assert(body.includes("v_session.grading_status = 'graded'"));
  assert(
    body.includes("and sa.score is null"),
    "pending_question_count must count ungraded answers",
  );
});

// ---------------------------------------------------------------------------
// TypeScript layer - admissions
// ---------------------------------------------------------------------------

test("submitAdmissionsExamSession calls get_own_admissions_exam_session_result using the already-resolved session_key, attaches resultPreview to its ok() return, and no longer clears the session cookie", () => {
  const actions = read("src/features/admissions/exam-session-actions.ts");
  const start = actions.indexOf(
    "export async function submitAdmissionsExamSession(",
  );
  const body = actions.slice(start);

  assert(body.includes('"get_own_admissions_exam_session_result"'));
  assert(body.includes("p_session_key: session.sessionKey"));
  assert(body.includes("resultPreview"));
  assert(
    body.includes(
      "get_own_admissions_exam_session_result failed after submit:",
    ),
    "a preview-fetch failure must only be logged, never returned as an error - the submit already succeeded",
  );
  assert(
    !body.includes("clearAdmissionsExamSessionCookie"),
    "submit must no longer clear the session cookie - see 000096",
  );
});

test("AdmissionsExamResultPreview type and its four fields exist and are exported, and SessionActionData carries resultPreview", () => {
  const actions = read("src/features/admissions/exam-session-actions.ts");
  assert(actions.includes("export type AdmissionsExamResultPreview = {"));
  assert(actions.includes("scoreSoFar: number;"));
  assert(actions.includes("maxPossibleScore: number;"));
  assert(actions.includes("fullyGraded: boolean;"));
  assert(actions.includes("pendingQuestionCount: number;"));
  assert(
    actions.includes("resultPreview?: AdmissionsExamResultPreview | null;"),
  );
});

test("exam-session-cookie.ts no longer exports clearAdmissionsExamSessionCookie (dead code removed, not left orphaned)", () => {
  const cookieFile = read("src/features/admissions/exam-session-cookie.ts");
  assert(!cookieFile.includes("clearAdmissionsExamSessionCookie"));
});

test("assessment-session-cookie.ts no longer exports clearAssessmentSessionCookie (dead code removed, not left orphaned)", () => {
  const cookieFile = read(
    "src/features/examinations/assessment-session-cookie.ts",
  );
  assert(!cookieFile.includes("clearAssessmentSessionCookie"));
});

// ---------------------------------------------------------------------------
// UI: the submitted screen (both admissions exam and student assessment)
// ---------------------------------------------------------------------------

test("AdmissionsExamSessionRuntime's submitted screen shows the score preview when present, falls back to the generic pending message when not, and auto-redirects to the tenant exam landing page after a countdown", () => {
  const runtime = read(
    "src/features/admissions/components/admissions-exam-session-runtime.tsx",
  );
  assert(
    runtime.includes(
      "const [resultPreview, setResultPreview] =\n    useState<AdmissionsExamResultPreview | null>(null);",
    ),
  );
  assert(
    runtime.includes(
      "setResultPreview(submitState.data.resultPreview ?? null);",
    ),
  );
  assert(runtime.includes("const [redirectSeconds, setRedirectSeconds] ="));
  assert(runtime.includes("router.push(`/exam/${tenantSlug}`);"));

  const submittedStart = runtime.indexOf('sessionState.status === "submitted"');
  const submittedEnd = runtime.indexOf('sessionState.status === "expired"');
  const block = runtime.slice(submittedStart, submittedEnd);
  assert(block.includes("resultPreview ? ("));
  assert(
    block.includes(
      "{resultPreview.scoreSoFar} / {resultPreview.maxPossibleScore}",
    ),
  );
  assert(block.includes("This is your final score."));
  assert(block.includes("still awaiting grading - this score may change."));
  assert(
    block.includes(
      "Your responses have been recorded. The school will be in touch",
    ),
    "the original generic message must still be the fallback when there's no preview",
  );
  assert(block.includes("Redirecting to the assessment entry page in"));
});

test("AssessmentSessionRuntime's (student) submitted screen also auto-redirects to the tenant exam landing page after a countdown, matching the admissions runtime", () => {
  const runtime = read(
    "src/features/examinations/components/assessment-session-runtime.tsx",
  );
  assert(runtime.includes("const [redirectSeconds, setRedirectSeconds] ="));
  assert(runtime.includes("router.push(`/exam/${tenantSlug}`);"));

  const submittedStart = runtime.indexOf('sessionState.status === "submitted"');
  const submittedEnd = runtime.indexOf('sessionState.status === "expired"');
  const block = runtime.slice(submittedStart, submittedEnd);
  assert(block.includes("Redirecting to the assessment entry page in"));
});

// ---------------------------------------------------------------------------
// Systemic guard
// ---------------------------------------------------------------------------

test("Systemic guard: neither submit action clears its participant session cookie anywhere in the migrations-adjacent TS layer", () => {
  const admissionsActions = read(
    "src/features/admissions/exam-session-actions.ts",
  );
  const examActions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  assert(!admissionsActions.includes("clearAdmissionsExamSessionCookie"));
  assert(!examActions.includes("clearAssessmentSessionCookie"));
});
