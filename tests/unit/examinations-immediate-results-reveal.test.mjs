import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000086_examination_immediate_results_reveal.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000086`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// User request: let a student see their result immediately after
// submitting, rather than only after staff explicitly publish. Confirmed
// design: (1) a per-assessment opt-in flag, mirroring enable_proctoring's
// exact precedent, (2) when on, show whatever auto-graded score exists,
// with a clear "still pending" note for ungraded short-answer questions -
// never a fake final score. This does NOT touch the existing publish gate
// (publish_assessment_results / get_published_assessment_result / list_
// published_assessment_results) - it's a separate, softer preview shown
// only to the submitting student on their own just-submitted session.

test("assessments gains reveal_results_immediately, defaulting to false (existing assessments unaffected)", () => {
  assert(
    migration.includes(
      "add column reveal_results_immediately boolean not null default false;",
    ),
  );
});

test("create_assessment and update_assessment both extract reveal_results_immediately from the jsonb payload and persist it, alongside every pre-existing delivery-setting field", () => {
  for (const fn of ["create_assessment", "update_assessment"]) {
    const body = fnBody(fn);
    assert(
      body.includes(
        "v_reveal_results_immediately boolean := coalesce((p_payload->>'reveal_results_immediately')::boolean, false);",
      ),
    );
    assert(
      body.includes("reveal_results_immediately, review_status") ||
        body.includes(
          "reveal_results_immediately = v_reveal_results_immediately",
        ),
    );
    // Every pre-existing check/field must still be present - pure addition.
    assert(body.includes("v_enable_proctoring boolean"));
    assert(
      body.includes("has_assessment_edit_authority") ||
        fn === "create_assessment",
    );
  }
});

test("create_assessment and update_assessment keep their #variable_conflict pragma and creator-authority/review-workflow logic untouched", () => {
  assert(fnBody("create_assessment").includes("#variable_conflict use_column"));
  assert(fnBody("update_assessment").includes("#variable_conflict use_column"));
  assert(
    fnBody("update_assessment").includes(
      "has_assessment_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id)",
    ),
  );
  assert(
    fnBody("update_assessment").includes(
      "EXAMINATION_ASSESSMENT_REVIEW_REQUIRED",
    ),
  );
});

test("get_own_assessment_session_result is session-key authenticated (works identically for access-code and authenticated entrants) and returns zero rows - not a false-flag column - when not submitted or the flag is off", () => {
  const body = fnBody("get_own_assessment_session_result");
  assert(
    body.includes(
      "where s.tenant_id = p_tenant_id and s.session_key = p_session_key;",
    ),
  );
  assert(body.includes("EXAMINATION_SESSION_NOT_FOUND"));
  assert(
    (body.match(/\n\s+return;\n/g) ?? []).length === 2,
    "must bail with zero rows both when not submitted and when reveal_results_immediately is off",
  );
  assert(body.includes("v_session.status <> 'submitted'"));
  assert(body.includes("not v_assessment.reveal_results_immediately"));
  assert(
    migration.includes(
      "grant execute on function public.get_own_assessment_session_result(uuid, uuid) to service_role;",
    ),
  );
  assert(
    migration.includes(
      "revoke all on function public.get_own_assessment_session_result(uuid, uuid) from public, anon, authenticated;",
    ),
  );
});

test("get_own_assessment_session_result computes score_so_far as a direct sum over assessment_session_answers.score (not assessment_sessions.total_score, which is nulled while partially graded) and max_possible_score from THIS session's own assessment_session_questions snapshot, not the full assessment question pool", () => {
  const body = fnBody("get_own_assessment_session_result");
  assert(
    body.includes(
      "from public.assessment_session_answers sa\n      where sa.tenant_id = p_tenant_id and sa.session_id = v_session.id\n    ), 0),",
    ),
  );
  assert(
    body.includes("from public.assessment_session_questions ssq"),
    "max_possible_score must come from the per-session question snapshot (question_pick_count means participants can see different subsets)",
  );
  assert(body.includes("v_session.grading_status = 'graded'"));
  assert(
    body.includes("and sa.score is null"),
    "pending_question_count must count ungraded answers",
  );
});

// ---------------------------------------------------------------------------
// TypeScript layer
// ---------------------------------------------------------------------------

test("revealResultsImmediately is threaded through the schema, both create/update actions, and the list-query type/select/mapper", () => {
  const schemas = read("src/features/examinations/examination-schemas.ts");
  assert(schemas.includes("revealResultsImmediately: checkboxField,"));

  const actions = read("src/features/examinations/assessment-actions.ts");
  assert(
    actions.includes(
      'revealResultsImmediately: formValue(formData, "revealResultsImmediately"),',
    ),
  );
  assert(
    actions.includes(
      "reveal_results_immediately: parsed.data.revealResultsImmediately,",
    ),
  );

  const listQuery = read("src/features/examinations/assessment-list-query.ts");
  assert(listQuery.includes("revealResultsImmediately: boolean;"));
  assert(listQuery.includes("reveal_results_immediately: boolean;"));
  assert(listQuery.includes("reveal_results_immediately,"));
  assert(
    listQuery.includes(
      "revealResultsImmediately: row.reveal_results_immediately,",
    ),
  );
});

test("the assessment dialog's Delivery settings fieldset has a 'Show results immediately' checkbox alongside enableProctoring", () => {
  const dialog = read(
    "src/features/examinations/components/assessment-dialogs.tsx",
  );
  const fieldsetStart = dialog.indexOf("Delivery settings");
  const fieldsetEnd = dialog.indexOf("</fieldset>", fieldsetStart);
  const fieldset = dialog.slice(fieldsetStart, fieldsetEnd);
  assert(fieldset.includes('name="revealResultsImmediately"'));
  assert(fieldset.includes("defaults?.revealResultsImmediately ?? false"));
  assert(fieldset.includes("Show results immediately after submission"));
});

test("submitAssessmentSession calls get_own_assessment_session_result using the already-resolved session_key, and attaches resultPreview to its ok() return - best-effort, a failure here must not change the submit's own success", () => {
  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  const start = actions.indexOf(
    "export async function submitAssessmentSession(",
  );
  const end = actions.indexOf(
    "\n}",
    actions.indexOf('return ok({ status: "submitted"', start),
  );
  const body = actions.slice(start, end);

  const rpcCallIndex = body.indexOf('"get_own_assessment_session_result"');
  const returnIndex = body.indexOf('return ok({ status: "submitted"');
  assert(rpcCallIndex !== -1 && returnIndex !== -1);
  assert(rpcCallIndex < returnIndex, "must compute the preview, THEN return");
  assert(body.includes("p_session_key: session.sessionKey"));
  assert(body.includes("resultPreview"));
  assert(
    body.includes("get_own_assessment_session_result failed after submit:"),
    "a preview-fetch failure must only be logged, never returned as an error - the submit already succeeded",
  );
  // 000096 code review fix: the session cookie is no longer proactively
  // cleared on submit - doing so defeated the entry page's own "render the
  // runtime for ANY resolvable status, including submitted" reload/revisit
  // handling. See assessment-session-cookie.ts's maxAge for how long a
  // stale cookie can live instead.
  assert(
    !body.includes("clearAssessmentSessionCookie"),
    "submit must no longer clear the session cookie - see 000096",
  );
});

test("AssessmentResultPreview type and its four fields (scoreSoFar, maxPossibleScore, fullyGraded, pendingQuestionCount) exist and are exported", () => {
  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  assert(actions.includes("export type AssessmentResultPreview = {"));
  assert(actions.includes("scoreSoFar: number;"));
  assert(actions.includes("maxPossibleScore: number;"));
  assert(actions.includes("fullyGraded: boolean;"));
  assert(actions.includes("pendingQuestionCount: number;"));
});

// ---------------------------------------------------------------------------
// UI: the submitted screen
// ---------------------------------------------------------------------------

test("the submitted screen shows the score preview when present, and falls back to the existing generic pending message when not - identical for both entry methods since both render through this same component", () => {
  const runtime = read(
    "src/features/examinations/components/assessment-session-runtime.tsx",
  );
  assert(
    runtime.includes(
      "const [resultPreview, setResultPreview] =\n    useState<AssessmentResultPreview | null>(null);",
    ),
  );
  assert(
    runtime.includes(
      "setResultPreview(submitState.data.resultPreview ?? null);",
    ),
  );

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
      "Your responses have been recorded. Results will be made available",
    ),
    "the original generic message must still be the fallback when there's no preview",
  );
});

// ---------------------------------------------------------------------------
// Systemic guard
// ---------------------------------------------------------------------------

test("Systemic guard: the current definitions of create_assessment/update_assessment keep reveal_results_immediately and the #variable_conflict pragma", () => {
  const migrationsDir = "supabase/migrations";
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort();

  for (const fnName of ["create_assessment", "update_assessment"]) {
    let latestFile = null;
    let latestBody = null;
    for (const file of files) {
      const content = read(`${migrationsDir}/${file}`);
      const idx = content.indexOf(`function public.${fnName}(`);
      if (idx === -1) continue;
      const end = content.indexOf("\n$$;", idx);
      latestFile = file;
      latestBody = content.slice(idx, end);
    }
    assert(latestFile, `${fnName} must be defined somewhere`);
    assert(latestBody.includes("#variable_conflict use_column"));
    assert(latestBody.includes("reveal_results_immediately"));
  }
});
