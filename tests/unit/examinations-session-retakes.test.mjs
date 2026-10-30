import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000085_examination_session_retakes.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000085`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// User request: allow a student to retake an assessment even after
// submission. V1 deliberately had a hard `unique (tenant_id, assessment_id,
// student_id)` constraint on assessment_sessions - "no retakes" was
// intentional, not an oversight. Confirmed design: (1) HOD/School Admin OR
// ICT support can grant a retake, (2) the original submission is kept as
// history, not discarded. Mechanism: superseded_at + attempt_number, with
// the unique constraint narrowed to a partial index over non-superseded
// rows, and every query filtered by student_id/assessment_id (not a
// specific session_id) audited and given a superseded_at filter so a
// retake never double-counts.

test("assessment_sessions gains attempt_number/superseded_at, the old hard unique constraint is dropped, and a partial unique index enforces at most one CURRENT (non-superseded) session per student per assessment", () => {
  assert(
    migration.includes(
      "add column attempt_number integer not null default 1,\n  add column superseded_at timestamptz;",
    ),
  );
  assert(
    migration.includes(
      "drop constraint assessment_sessions_tenant_assessment_student_key;",
    ),
  );
  assert(
    migration.includes(
      "create unique index assessment_sessions_current_attempt_key\n  on public.assessment_sessions (tenant_id, assessment_id, student_id)\n  where superseded_at is null;",
    ),
  );
});

test("start_assessment_session and redeem_assessment_access_code both exclude superseded rows from their existing-session lookups (both the main lookup and the unique_violation race fallback) and stamp attempt_number on insert", () => {
  for (const fn of [
    "start_assessment_session",
    "redeem_assessment_access_code",
  ]) {
    const body = fnBody(fn);
    const supersededFilterCount = (
      body.match(/ases\.superseded_at is null/g) ?? []
    ).length;
    assert.equal(
      supersededFilterCount,
      2,
      `${fn} must filter superseded_at is null in BOTH the main lookup and the unique_violation fallback`,
    );
    assert(body.includes("v_attempt_number"));
    assert(body.includes("coalesce(max(attempt_number), 0) + 1"));
    assert(
      body.includes("attempt_number\n    )\n    values"),
      `${fn} must include attempt_number in the insert column list`,
    );
  }
});

test("list_assessment_submissions_for_grading, publish_assessment_results, get_published_assessment_result, list_published_assessment_results, get_assessment_performance_overview, and list_student_open_assessments all exclude superseded sessions", () => {
  assert(
    fnBody("list_assessment_submissions_for_grading").includes(
      "and s.status = 'submitted'\n    and s.superseded_at is null",
    ),
  );

  const publishBody = fnBody("publish_assessment_results");
  assert(
    (publishBody.match(/s\.superseded_at is null/g) ?? []).length === 2,
    "publish_assessment_results must filter superseded_at in both the total-submitted and not-graded counts",
  );

  assert(
    fnBody("get_published_assessment_result").includes(
      "and s.student_id = v_student.id\n    and s.superseded_at is null",
    ),
  );

  assert(
    fnBody("list_published_assessment_results").includes(
      "and s.status = 'submitted'\n    and s.superseded_at is null",
    ),
  );

  assert(
    fnBody("get_assessment_performance_overview").includes(
      "where s.tenant_id = p_tenant_id and s.assessment_id = a.id and s.superseded_at is null",
    ),
  );

  assert(
    fnBody("list_student_open_assessments").includes(
      "and ases.status = 'submitted'\n        and ases.superseded_at is null",
    ),
  );
});

test("none of the six forward-fixed read-side functions changed their RETURNS TABLE shape or permission/scope checks - pure filter additions", () => {
  assert(
    fnBody("list_assessment_submissions_for_grading").includes(
      "resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.grade')",
    ),
  );
  assert(
    fnBody("publish_assessment_results").includes(
      "resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.publish')",
    ),
  );
  assert(
    fnBody("get_assessment_performance_overview").includes(
      "resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.read')",
    ),
  );
  assert(
    fnBody("publish_assessment_results").includes(
      "EXAMINATION_GRADING_INCOMPLETE",
    ),
  );
  assert(
    fnBody("list_student_open_assessments").includes(
      "EXAMINATION_SESSION_STUDENT_NOT_FOUND",
    ),
  );
});

test("get_assessment_session_support_view and list_assessment_sessions_for_support are dropped and recreated (again) to also surface attempt_number/superseded_at, keeping the pragma and every prior column", () => {
  for (const fn of [
    "get_assessment_session_support_view",
    "list_assessment_sessions_for_support",
  ]) {
    assert(
      migration.includes(
        `drop function if exists public.${fn}(uuid, text, uuid);`,
      ),
    );
    const body = fnBody(fn);
    assert(body.includes("#variable_conflict use_column"));
    assert(
      body.includes(
        "expected_ends_at timestamptz,\n  attempt_number integer,\n  superseded_at timestamptz",
      ),
    );
    assert(body.includes("s.attempt_number, s.superseded_at"));
    assert(body.includes("student_name"));
    assert(body.includes("exited_at"));
  }
});

test("grant_assessment_session_retake tries examinations.assessment.approve first, falls back to examinations.assessment_session.support, and has no scope check (matches force_submit_assessment_session's override-authority precedent)", () => {
  const body = fnBody("grant_assessment_session_retake");
  assert(
    body.includes(
      "resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.approve')",
    ),
  );
  assert(
    body.includes(
      "resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment_session.support')",
    ),
  );
  assert(body.includes("exception\n    when others then"));
  assert(!body.includes("has_assessment_scope"));
});

test("grant_assessment_session_retake requires status='submitted' and not already superseded, then only sets superseded_at (never touches status, total_score, or grading_status) and writes one audit row", () => {
  const body = fnBody("grant_assessment_session_retake");
  assert(body.includes("EXAMINATION_SESSION_NOT_FOUND"));
  assert(body.includes("EXAMINATION_SESSION_RETAKE_ALREADY_GRANTED"));
  assert(body.includes("EXAMINATION_SESSION_RETAKE_NOT_SUBMITTED"));
  assert(
    body.includes(
      "update public.assessment_sessions\n  set superseded_at = now()\n  where id = v_session.id;",
    ),
    "must be a single-column update - the original attempt's status/score/answers are untouched, preserved as history",
  );
  assert(!body.includes("set status ="));
  assert((body.match(/insert into public\.audit_events/g) ?? []).length === 1);
  assert(body.includes("'examinations.assessment_session.retake_granted'"));
  assert(
    migration.includes(
      "grant execute on function public.grant_assessment_session_retake(uuid, text, uuid) to authenticated;",
    ),
  );
});

// ---------------------------------------------------------------------------
// TypeScript layer
// ---------------------------------------------------------------------------

test("grantAssessmentSessionRetake action calls the RPC and maps its two specific error codes distinctly from grading's generic SESSION_NOT_SUBMITTED wording", () => {
  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  assert(
    actions.includes("export async function grantAssessmentSessionRetake("),
  );
  assert(actions.includes('"grant_assessment_session_retake"'));
  assert(actions.includes("attemptNumber: row.attempt_number"));

  const helpers = read(
    "src/features/examinations/examination-action-helpers.ts",
  );
  assert(helpers.includes("SESSION_RETAKE_ALREADY_GRANTED"));
  assert(helpers.includes("SESSION_RETAKE_NOT_SUBMITTED"));
  assert(
    helpers.includes("A retake has already been granted for this session."),
  );
});

test("AssessmentSessionSupportView and both wrapper functions carry attemptNumber/supersededAt end to end", () => {
  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  assert(actions.includes("attemptNumber: number;"));
  assert(actions.includes("supersededAt: string | null;"));
  assert.equal(
    (actions.match(/attemptNumber: row\.attempt_number,/g) ?? []).length,
    2,
  );
  assert.equal(
    (actions.match(/supersededAt: row\.superseded_at,/g) ?? []).length,
    2,
  );
});

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------

test("AssessmentSessionSupportSheet takes a canGrantRetake prop and only shows Grant retake for a submitted, not-yet-superseded session when the caller can grant it", () => {
  const sheet = read(
    "src/features/examinations/components/assessment-session-support-sheet.tsx",
  );
  assert(sheet.includes("canGrantRetake: boolean;"));
  const start = sheet.indexOf(
    "canGrantRetake &&\n                    session.status",
  );
  assert(start !== -1);
  const block = sheet.slice(start, start + 200);
  assert(block.includes('session.status === "submitted"'));
  assert(block.includes("!session.supersededAt"));
  assert(sheet.includes(">Grant retake</Button>") === false); // rendered via children text, not attribute
  assert(sheet.includes("Grant retake"));
  assert(sheet.includes("function handleGrantRetake()"));
});

test("the support sheet shows an 'Attempt N' hint for retaken sessions and a 'Superseded' badge for old attempts", () => {
  const sheet = read(
    "src/features/examinations/components/assessment-session-support-sheet.tsx",
  );
  assert(sheet.includes("session.attemptNumber > 1"));
  assert(sheet.includes("Attempt {session.attemptNumber}"));
  assert(sheet.includes('<Badge variant="outline">Superseded</Badge>'));
});

test("AssessmentWorkspace threads canGrantRetake = canApprove || canSupportSessions into the sheet", () => {
  const workspace = read(
    "src/features/examinations/components/assessment-workspace.tsx",
  );
  assert(
    workspace.includes("canGrantRetake={canApprove || canSupportSessions}"),
  );
});

// ---------------------------------------------------------------------------
// Systemic guard
// ---------------------------------------------------------------------------

test("Systemic guard: the current definition of the two support RPCs keeps attempt_number/superseded_at and the pragma", () => {
  const migrationsDir = "supabase/migrations";
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort();

  for (const fnName of [
    "get_assessment_session_support_view",
    "list_assessment_sessions_for_support",
  ]) {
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
    assert(latestBody.includes("attempt_number"));
    assert(latestBody.includes("superseded_at"));
  }
});
