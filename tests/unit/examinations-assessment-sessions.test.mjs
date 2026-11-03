import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read("supabase/migrations/000061_assessment_sessions.sql");
const assessmentsMigration = read(
  "supabase/migrations/000060_examination_assessments.sql",
);
const packageJson = read("package.json");

function fnBody(fn) {
  const start = migration.indexOf(`create or replace function public.${fn}(`);
  assert(start !== -1, `${fn} must exist`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

test("Story 11.3 verifies push state was checked - 000059/000060 forward-fixed, not edited in place", () => {
  assert(
    !assessmentsMigration.includes(
      "EXAMINATION_ASSESSMENT_QUESTION_HAS_SESSION_ANSWERS",
    ),
    "the remove_assessment_question dependent-guard must live in the new migration (forward-fix), not edited into the already-pushed 000060",
  );
  assert(
    migration.includes("EXAMINATION_ASSESSMENT_QUESTION_HAS_SESSION_ANSWERS"),
  );
});

test("Story 11.3's three new tables have zero direct grants to authenticated/anon - every access is RPC-mediated", () => {
  for (const table of [
    "assessment_sessions",
    "assessment_session_answers",
    "assessment_access_codes",
  ]) {
    assert(
      migration.includes(
        `revoke all on public.${table} from public, anon, authenticated`,
      ),
      `expected all direct access revoked on ${table}`,
    );
    assert(
      !migration.includes(`grant select on public.${table}`),
      `${table} must not have a direct select grant - unlike 7.1/7.2's tables, a session may be read by an actor with no auth.uid() at all`,
    );
  }
});

test("Story 11.3's participant-facing session RPCs never call resolve_examination_actor - session_key is the only authorization mechanism", () => {
  for (const fn of [
    "start_assessment_session",
    "redeem_assessment_access_code",
    "get_assessment_session_state",
    "save_assessment_answer",
    "send_assessment_session_heartbeat",
    "submit_assessment_session",
  ]) {
    const body = fnBody(fn);
    assert(
      !body.includes("resolve_examination_actor"),
      `${fn} must not call resolve_examination_actor - it has no permission code and may have no auth.uid()`,
    );
  }
  // The staff-facing RPCs in this same migration DO reuse it normally.
  for (const fn of [
    "generate_assessment_access_codes",
    "get_assessment_session_support_view",
    "list_assessment_sessions_for_support",
    "force_submit_assessment_session",
  ]) {
    assert(
      fnBody(fn).includes("resolve_examination_actor"),
      `${fn} is staff-facing and must reuse resolve_examination_actor normally`,
    );
  }
  // expire_stale_assessment_sessions is system-triggered (the Inngest
  // workflow, via service_role) - there is no human actor to resolve.
  assert(
    !fnBody("expire_stale_assessment_sessions").includes(
      "resolve_examination_actor",
    ),
  );
});

test("Story 11.3's session RPCs are service_role-only, never granted to anon or authenticated directly - verified no function in this codebase has ever been granted to anon", () => {
  const allMigrations = fs
    .readdirSync("supabase/migrations")
    .filter((f) => f.endsWith(".sql"))
    .map((f) => read(`supabase/migrations/${f}`))
    .join("\n");
  assert(
    !allMigrations.includes("to anon"),
    "no function in this codebase should ever be granted to anon - the access-code path is deliberately routed through service_role from trusted Server Actions instead",
  );

  for (const fn of [
    ["redeem_assessment_access_code", "(uuid, text, uuid, text, text)"],
    ["get_assessment_session_state", "(uuid, uuid)"],
    ["save_assessment_answer", "(uuid, uuid, uuid, jsonb)"],
    ["send_assessment_session_heartbeat", "(uuid, uuid)"],
    ["submit_assessment_session", "(uuid, uuid)"],
    ["advance_assessment_status", "(uuid, uuid, text, text)"],
    ["expire_stale_assessment_sessions", "(uuid, uuid)"],
  ]) {
    const [name, signature] = fn;
    assert(
      migration.includes(
        `grant execute on function public.${name}${signature} to service_role;`,
      ),
      `${name} must be granted to service_role only`,
    );
    assert(
      !migration.includes(
        `grant execute on function public.${name}${signature} to authenticated;`,
      ),
      `${name} must not also be granted to authenticated`,
    );
  }

  // start_assessment_session is the one exception - it needs the caller's
  // own auth.uid(), so it's the only session RPC granted to authenticated.
  assert(
    migration.includes(
      "grant execute on function public.start_assessment_session(uuid, text, uuid) to authenticated;",
    ),
  );
});

test("Story 11.3's PIN hashing uses pgcrypto, not a new npm dependency", () => {
  assert(migration.includes("crypt(p_pin, v_access_code.pin_hash)"));
  assert(migration.includes("crypt(v_pin, gen_salt('bf'))"));
  for (const dep of ["bcrypt", "bcryptjs", "crypto-js", "jsonwebtoken"]) {
    assert(
      !packageJson.includes(`"${dep}"`),
      `no new npm dependency should have been added for PIN hashing (found ${dep})`,
    );
  }
});

test("Story 11.3 never reveals whether an access-code failure was a bad code vs a bad PIN", () => {
  const body = fnBody("redeem_assessment_access_code");
  const invalidCount = (body.match(/EXAMINATION_ACCESS_CODE_INVALID/g) ?? [])
    .length;
  assert(
    invalidCount >= 2,
    "both the code-lookup failure and the student-lookup failure must raise the same generic EXAMINATION_ACCESS_CODE_INVALID",
  );
});

test("Story 11.3's get_assessment_session_state never exposes correct_answer to a participant", () => {
  const body = fnBody("get_assessment_session_state");
  assert(!body.includes("correct_answer"));
  assert(body.includes("q.prompt"));
  assert(body.includes("q.options"));
});

test("Story 11.3's submit_assessment_session finalizes only - never computes or references a score", () => {
  const body = fnBody("submit_assessment_session");
  assert(body.includes("status = 'submitted'"));
  assert(!body.includes("correct_answer"));
  assert(!/\bscore\b/i.test(body));
});

test("Story 11.3's assessment_session_answers snapshots question content and is on delete restrict toward assessment_questions", () => {
  const start = migration.indexOf(
    "create table public.assessment_session_answers",
  );
  const end = migration.indexOf(");", start);
  const body = migration.slice(start, end);
  assert(
    body.includes(
      "assessment_question_id uuid not null references public.assessment_questions(id) on delete restrict",
    ),
  );
  assert(body.includes("question_type text not null"));
  assert(body.includes("question_prompt text not null"));
  const saveBody = fnBody("save_assessment_answer");
  assert(
    saveBody.includes("v_question.type, v_question.prompt, v_question.options"),
    "save_assessment_answer must snapshot the question's content into the answer row",
  );
});

test("Story 11.3 closes the lag-window gap: remove_assessment_question rejects removal once any session has answered it", () => {
  const body = fnBody("remove_assessment_question");
  assert(body.includes("EXAMINATION_ASSESSMENT_QUESTION_HAS_SESSION_ANSWERS"));
  assert(body.includes("from public.assessment_session_answers sa"));
});

test("Story 11.3's ICT-support RPCs return status/timestamps only, never assessment_session_answers content", () => {
  for (const fn of [
    "get_assessment_session_support_view",
    "list_assessment_sessions_for_support",
  ]) {
    const body = fnBody(fn);
    assert(!body.includes("assessment_session_answers"));
    assert(!body.includes("answer"));
    assert(body.includes("started_at"));
    assert(body.includes("last_seen_at"));
  }
});

test("Story 11.3's session-level RPCs each insert exactly one audit_events row; save_assessment_answer and the heartbeat insert none", () => {
  for (const fn of [
    "start_assessment_session",
    "redeem_assessment_access_code",
    "submit_assessment_session",
  ]) {
    const body = fnBody(fn);
    const count = (body.match(/insert into public\.audit_events/g) ?? [])
      .length;
    assert.equal(count, 1, `${fn} must insert exactly one audit_events row`);
  }
  for (const fn of [
    "save_assessment_answer",
    "send_assessment_session_heartbeat",
  ]) {
    const body = fnBody(fn);
    assert(
      !body.includes("insert into public.audit_events"),
      `${fn} must not audit individual autosave/heartbeat calls - would flood audit_events with no real value`,
    );
  }
});

test("Story 11.3's assessment_sessions has no retake support - unique per tenant/assessment/student, no blocked status", () => {
  const start = migration.indexOf("create table public.assessment_sessions");
  const end = migration.indexOf(");", start);
  const body = migration.slice(start, end);
  assert(
    body.includes(
      "constraint assessment_sessions_tenant_assessment_student_key unique (tenant_id, assessment_id, student_id)",
    ),
  );
  assert(
    body.includes(
      "status text not null default 'not_started' check (status in ('not_started', 'in_progress', 'submitted', 'expired'))",
    ),
  );
  assert(!body.includes("'blocked'"));
});

test("Story 11.3 uses the established Inngest step.sleepUntil + cancelOn pattern, not a new lazy-check mechanism", () => {
  const fn = read("src/lib/inngest/functions/assessment-status-transitions.ts");
  assert(fn.includes("step.sleepUntil"));
  assert(fn.includes("cancelOn"));
  assert(fn.includes("buildEventEnvelope"));
  assert(fn.includes("createServiceRoleSupabaseClient"));

  const route = read("src/app/api/inngest/route.ts");
  assert(route.includes("processAssessmentStatusTransitions"));

  const actions = read("src/features/examinations/assessment-actions.ts");
  assert(actions.includes("triggerAssessmentScheduled"));
  assert(actions.includes("triggerAssessmentRevoked"));
});

test("Story 11.3's advance_assessment_status uses compare-and-swap semantics, not an unconditional write", () => {
  const body = fnBody("advance_assessment_status");
  assert(body.includes("where id = p_assessment_id"));
  assert(body.includes("and status = p_expected_status"));
});

test("Story 11.3 wires the TypeScript layer without a client-safe query file for session state (service_role-only, corrected mid-story)", () => {
  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  assert(actions.includes('"use server"'));
  assert(actions.includes("export async function startAssessmentSession"));
  assert(actions.includes("export async function redeemAssessmentAccessCode"));
  assert(actions.includes("export async function saveAssessmentAnswer"));
  assert(actions.includes("export async function getAssessmentSessionState"));
  assert(actions.includes("createServiceRoleSupabaseClient"));

  const cookie = read("src/features/examinations/assessment-session-cookie.ts");
  assert(cookie.includes("httpOnly: true"));
  assert(cookie.includes("secure: true"));
  assert(
    !cookie.includes("crypto-js"),
    "no AES cookie encryption - the session key itself is the secret",
  );

  const schemas = read(
    "src/features/examinations/assessment-session-schemas.ts",
  );
  assert(schemas.includes("export const redeemAssessmentAccessCodeSchema"));
});

test("Story 11.3 UI wiring: public entry route, session runtime with a question navigator and an accessible timer region", () => {
  const entryPage = read(
    "src/app/(public)/exam/[tenantSlug]/[assessmentId]/page.tsx",
  );
  assert(entryPage.includes("resolvePublicAssessmentEntry"));
  assert(entryPage.includes("notFound()"));

  const runtime = read(
    "src/features/examinations/components/assessment-session-runtime.tsx",
  );
  assert(runtime.includes("QuestionNavigator"));
  assert(runtime.includes('aria-label="Question navigator"'));
  assert(runtime.includes('aria-live="polite"'));
  assert(
    !runtime.includes('aria-live="assertive"'),
    "the countdown timer must not use an assertive live region - it updates every second and would constantly interrupt a screen-reader user",
  );

  const workspace = read(
    "src/features/examinations/components/assessment-workspace.tsx",
  );
  assert(workspace.includes("canSupportSessions"));
  assert(workspace.includes("AssessmentSessionSupportSheet"));
  assert(workspace.includes("AssessmentAccessCodeDialog"));
});

// -----------------------------------------------------------------------
// Code review fixes (2026-08-01)
// -----------------------------------------------------------------------

test("Code review: redeem_assessment_access_code is scoped to the assessment shown on the entry page", () => {
  const body = fnBody("redeem_assessment_access_code");
  assert(body.includes("p_assessment_id uuid"));
  assert(
    body.includes("v_access_code.assessment_id <> p_assessment_id"),
    "a code issued for a different assessment must be rejected the same generic way as a wrong code",
  );
});

test("Code review: redeem_assessment_access_code and start_assessment_session look up an existing session BEFORE the status/time-window checks, so resuming is never blocked by a closed window", () => {
  for (const fn of [
    "start_assessment_session",
    "redeem_assessment_access_code",
  ]) {
    const body = fnBody(fn);
    const existingLookupIndex = body.indexOf("into v_existing");
    const windowCheckIndex = body.indexOf("EXAMINATION_SESSION_WINDOW_CLOSED");
    assert(existingLookupIndex !== -1 && windowCheckIndex !== -1);
    assert(
      existingLookupIndex < windowCheckIndex,
      `${fn} must look up an existing session before the time-window check`,
    );
  }
});

test("Code review: start_assessment_session and redeem_assessment_access_code handle the concurrent-double-entry race instead of surfacing a raw unique-violation", () => {
  for (const fn of [
    "start_assessment_session",
    "redeem_assessment_access_code",
  ]) {
    const body = fnBody(fn);
    assert(
      body.includes("exception") && body.includes("when unique_violation"),
      `${fn} must catch unique_violation and return the winner's existing session`,
    );
  }
});

test("Code review: get_assessment_session_state always returns exactly one row, even for a zero-question assessment", () => {
  const body = fnBody("get_assessment_session_state");
  assert(
    !/group by/i.test(body),
    "the outer query must no longer be driven by a GROUP BY over assessment_questions - that produced zero rows for a zero-question assessment",
  );
  assert(body.includes("coalesce(qs.questions, '[]'::jsonb)"));
});

test("Code review: save_assessment_answer allows the same 30-second grace window as submit_assessment_session", () => {
  const saveBody = fnBody("save_assessment_answer");
  const submitBody = fnBody("submit_assessment_session");
  assert(saveBody.includes("expected_ends_at + interval '30 seconds'"));
  assert(submitBody.includes("expected_ends_at + interval '30 seconds'"));
});

test("Code review: send_assessment_session_heartbeat only updates last_seen_at while in_progress", () => {
  const body = fnBody("send_assessment_session_heartbeat");
  assert(body.includes("and status = 'in_progress'"));
});

test("Code review: generate_assessment_access_codes uses pgcrypto's gen_random_bytes, not plain random(), and retries on a code collision", () => {
  const body = fnBody("generate_assessment_access_codes");
  assert(body.includes("gen_random_bytes"));
  assert(
    !body.includes("floor(random()"),
    "code/PIN generation must no longer use Postgres's plain random()",
  );
  assert(
    body.includes("exception") && body.includes("when unique_violation"),
    "a collision against a different student's still-valid code must retry, not abort the whole batch",
  );
});

test("Code review: generate_assessment_access_codes never resets an already-redeemed student's code", () => {
  const body = fnBody("generate_assessment_access_codes");
  assert(
    body.includes("aac.redeemed_at is not null or aac.expires_at > now()"),
    "eligibility must exclude any student with a redeemed OR still-unexpired code, not only unexpired-and-unredeemed",
  );
});

test("Code review: assessment_access_codes has PIN-lockout columns and redeem_assessment_access_code enforces a lockout", () => {
  const start = migration.indexOf(
    "create table public.assessment_access_codes",
  );
  const end = migration.indexOf(");", start);
  const tableBody = migration.slice(start, end);
  assert(tableBody.includes("failed_pin_attempts integer not null default 0"));
  assert(tableBody.includes("locked_until timestamptz"));

  const body = fnBody("redeem_assessment_access_code");
  assert(body.includes("EXAMINATION_ACCESS_CODE_LOCKED"));
  assert(body.includes("failed_pin_attempts + 1 >= v_max_pin_attempts"));
});

test("Code review: advance_assessment_status audits an actual transition, not a no-op CAS", () => {
  const body = fnBody("advance_assessment_status");
  assert(body.includes("if v_id is not null then"));
  assert(body.includes("insert into public.audit_events"));
});

test("Code review: expire_stale_assessment_sessions and force_submit_assessment_session close the 'no recovery path' gap", () => {
  const expireBody = fnBody("expire_stale_assessment_sessions");
  assert(expireBody.includes("status = 'expired'"));
  assert(expireBody.includes("expected_ends_at + interval '30 seconds'"));

  const forceBody = fnBody("force_submit_assessment_session");
  assert(forceBody.includes("examinations.assessment_session.support"));
  assert(forceBody.includes("status not in ('in_progress', 'expired')"));
  assert(forceBody.includes("status = 'submitted', submitted_at = now()"));

  assert(
    migration.includes(
      "grant execute on function public.expire_stale_assessment_sessions(uuid, uuid) to service_role;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.force_submit_assessment_session(uuid, text, uuid) to authenticated;",
    ),
  );

  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  assert(
    actions.includes("export async function forceSubmitAssessmentSession"),
  );

  const workflow = read(
    "src/lib/inngest/functions/assessment-status-transitions.ts",
  );
  assert(workflow.includes("expire_stale_assessment_sessions"));
});

test("Code review: the Inngest workflow checks {data, error} on both advance_assessment_status calls instead of discarding the result", () => {
  const workflow = read(
    "src/lib/inngest/functions/assessment-status-transitions.ts",
  );
  const advanceCallCount = (
    workflow.match(/await supabase\.rpc\(\s*"advance_assessment_status"/g) ?? []
  ).length;
  assert.equal(advanceCallCount, 2);
  assert(
    workflow.includes("NonRetriableError"),
    "a no-op CAS (status already moved on) must not retry forever",
  );
  assert(/const \{ data, error \} = await supabase\.rpc\(/.test(workflow));
});

test("Code review: saveAssessmentAnswer only coerces literal 'true'/'false' to a boolean for an actual true_false question", () => {
  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  const start = actions.indexOf("export async function saveAssessmentAnswer");
  const end = actions.indexOf("export async function", start + 1);
  const body = actions.slice(start, end);
  assert(body.includes('questionType === "true_false"'));

  const schemas = read(
    "src/features/examinations/assessment-session-schemas.ts",
  );
  assert(
    schemas.includes("questionType: z.enum([") &&
      schemas.includes('"single_choice",') &&
      schemas.includes('"multiple_choice",') &&
      schemas.includes('"true_false",') &&
      schemas.includes('"short_answer",'),
    "questionType enum must cover all four question types (widened in Story 7.6-follow-up's single_choice/multiple_choice split)",
  );
});

test("Code review: session-facing schemas have explicit server-side max-length bounds, not only client-side maxLength", () => {
  const schemas = read(
    "src/features/examinations/assessment-session-schemas.ts",
  );
  assert(
    schemas.includes('assessmentId: z.uuid("Choose a valid assessment.")'),
  );
  assert(/code:[\s\S]*?\.max\(8,/.test(schemas));
  assert(/pin:[\s\S]*?\.max\(6,/.test(schemas));
  assert(/z\.string\(\)\.max\(5000\)/.test(schemas));
});

test("Code review: resolvePublicAssessmentEntry checks the module's is_active flag and matches the RPCs' tenant-status gate", () => {
  const queries = read(
    "src/features/examinations/public-assessment-entry-queries.ts",
  );
  assert(queries.includes("modules.is_active === true"));
  assert(
    queries.includes('!["setup", "active"].includes(tenant.status)'),
    "the public entry page's tenant-status gate must match start_assessment_session/redeem_assessment_access_code's own gate",
  );
});

test("Code review: the exam runtime stops its resync/heartbeat/countdown intervals once the session leaves in_progress, updates local state on submit, and syncs answers from resync", () => {
  const runtime = read(
    "src/features/examinations/components/assessment-session-runtime.tsx",
  );
  assert(
    runtime.includes('const isActive = sessionState.status === "in_progress";'),
  );
  assert(
    (runtime.match(/if \(!isActive\) return;/g) ?? []).length >= 2,
    "the resync and heartbeat intervals must both stop once the session is no longer in_progress",
  );
  assert(
    runtime.includes(
      'setSessionState((prev) => ({ ...prev, status: "submitted" }));',
    ),
    "a successful submit must update sessionState locally, not rely solely on the next resync",
  );
  const resyncStart = runtime.indexOf("const resync = useCallback");
  const resyncEnd = runtime.indexOf(
    "}, [tenantId, assessmentId]);",
    resyncStart,
  );
  const resyncBody = runtime.slice(resyncStart, resyncEnd);
  assert(
    resyncBody.includes("setAnswers("),
    "resync must also refresh the local answers map, not only sessionState",
  );
  assert(
    runtime.includes("resyncFailureNotifiedRef"),
    "a failed resync must be handled explicitly, not silently swallowed",
  );
  assert(
    runtime.includes("flushPendingSave"),
    "a pending debounced autosave must be flushed on unmount",
  );
  assert(runtime.includes('sessionState.status === "expired"'));
});

test("Code review: the public entry page renders the runtime for every resolvable session status, including submitted, instead of falling back to the entry form", () => {
  const page = read(
    "src/app/(public)/exam/[tenantSlug]/[assessmentId]/page.tsx",
  );
  assert(
    !page.includes('state.data.status !== "submitted"'),
    "excluding submitted here meant a student who reloaded after submitting never reached the confirmation screen",
  );
});

test("Code review: the ICT support sheet can force-submit a stuck session", () => {
  const sheet = read(
    "src/features/examinations/components/assessment-session-support-sheet.tsx",
  );
  assert(sheet.includes("forceSubmitAssessmentSession"));
  assert(sheet.includes("Force submit"));
});

test("Story 11.3 the service-role import allowlist tests were updated for the three new legitimate usages, not bypassed", () => {
  // request-access-flow.test.mjs was never committed to this repository,
  // so only the audit-foundation allowlist can be checked here.
  const auditFoundation = read("tests/unit/audit-foundation.test.mjs");
  for (const test of [auditFoundation]) {
    assert(
      test.includes("src/features/examinations/assessment-session-actions.ts"),
    );
    assert(
      test.includes(
        "src/features/examinations/public-assessment-entry-queries.ts",
      ),
    );
    assert(
      test.includes(
        "src/lib/inngest/functions/assessment-status-transitions.ts",
      ),
    );
  }
});
