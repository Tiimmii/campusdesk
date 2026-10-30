import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000084_examination_session_exit_tracking.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000084`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// User feedback: the new "Exit without submitting" button was purely
// client-side navigation - ICT/School Admin support staff had no way to
// tell a student had deliberately left mid-exam vs. just sitting idle with
// the tab open, since last_seen_at keeps advancing via heartbeat either
// way. exited_at is a plain "last voluntary exit" marker with no clearing
// logic - last_seen_at overtaking it once the student returns (heartbeat
// resumes on remount) is what tells support staff they've been back.

test("000084 adds an exited_at column to assessment_sessions", () => {
  assert(
    migration.includes(
      "alter table public.assessment_sessions\n  add column exited_at timestamptz;",
    ),
  );
});

test("record_assessment_session_exit mirrors send_assessment_session_heartbeat's exact shape - session-key authenticated, only while in_progress, granted to service_role only", () => {
  const body = fnBody("record_assessment_session_exit");
  assert(body.includes("set exited_at = now()"));
  assert(
    body.includes(
      "where tenant_id = p_tenant_id and session_key = p_session_key and status = 'in_progress'",
    ),
  );
  assert(body.includes("EXAMINATION_SESSION_NOT_FOUND"));
  assert(
    migration.includes(
      "revoke all on function public.record_assessment_session_exit(uuid, uuid) from public, anon, authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.record_assessment_session_exit(uuid, uuid) to service_role;",
    ),
  );
});

test("both ICT-support RPCs are dropped and recreated to surface exited_at, keeping the #variable_conflict pragma and every pre-existing column", () => {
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
        "last_seen_at timestamptz,\n  exited_at timestamptz,\n  expected_ends_at timestamptz",
      ),
    );
    assert(body.includes("student_name"));
    assert(body.includes("s.last_seen_at, s.exited_at, s.expected_ends_at"));
  }
});

// ---------------------------------------------------------------------------
// TypeScript layer
// ---------------------------------------------------------------------------

test("recordAssessmentSessionExitSchema exists and mirrors sendAssessmentSessionHeartbeatSchema's tenant-only shape", () => {
  const schemas = read(
    "src/features/examinations/assessment-session-schemas.ts",
  );
  const start = schemas.indexOf(
    "export const recordAssessmentSessionExitSchema",
  );
  assert(start !== -1);
  const body = schemas.slice(start, start + 120);
  assert(body.includes("...tenantFields"));
  assert(body.includes(".strict()"));
});

test("recordAssessmentSessionExit action requires the session cookie, calls the RPC, and maps errors identically to the other session actions", () => {
  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  const start = actions.indexOf(
    "export async function recordAssessmentSessionExit(",
  );
  assert(start !== -1);
  const end = actions.indexOf("\n}", start);
  const body = actions.slice(start, end);
  assert(body.includes("requireSessionKey(assessmentId)"));
  assert(body.includes('"record_assessment_session_exit"'));
  assert(body.includes("mapExaminationRpcError(error.message"));
});

test("AssessmentSessionSupportView and both wrapper functions carry exitedAt end to end", () => {
  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  assert(actions.includes("exitedAt: string | null;"));
  assert.equal(
    (actions.match(/exitedAt: row\.exited_at,/g) ?? []).length,
    2,
    "both getAssessmentSessionSupportView and listAssessmentSessionsForSupport must map exited_at",
  );
});

test("AssessmentSessionRuntime's handleExitWithoutSubmitting awaits recordAssessmentSessionExit before navigating away, after flushing the pending autosave", () => {
  const runtime = read(
    "src/features/examinations/components/assessment-session-runtime.tsx",
  );
  const start = runtime.indexOf("async function handleExitWithoutSubmitting()");
  assert(start !== -1);
  const end = runtime.indexOf("\n  }", start);
  const body = runtime.slice(start, end);
  const flushIndex = body.indexOf("flushPendingSave();");
  const recordIndex = body.indexOf(
    "await recordAssessmentSessionExit(initialActionState, formData);",
  );
  const navigateIndex = body.indexOf("router.push(`/exam/${tenantSlug}`);");
  assert(flushIndex !== -1 && recordIndex !== -1 && navigateIndex !== -1);
  assert(
    flushIndex < recordIndex && recordIndex < navigateIndex,
    "must flush, then record the exit, then navigate - in that order",
  );
});

test("the support sheet surfaces a distinct 'Left exam' signal for an in-progress session that exited more recently than its last heartbeat, and always shows the raw Exited timestamp", () => {
  const sheet = read(
    "src/features/examinations/components/assessment-session-support-sheet.tsx",
  );
  assert(sheet.includes("function hasLeftWithoutReturning("));
  assert(
    sheet.includes('session.status !== "in_progress" || !session.exitedAt'),
  );
  assert(
    sheet.includes(
      "new Date(session.exitedAt) > new Date(session.lastSeenAt);",
    ),
  );
  assert(sheet.includes('<Badge variant="destructive">Left exam</Badge>'));
  assert(sheet.includes("<dt>Exited</dt>"));
  assert(sheet.includes("{formatTimestamp(session.exitedAt)}"));
});

// ---------------------------------------------------------------------------
// Systemic guard
// ---------------------------------------------------------------------------

test("Systemic guard: the current definition of both support RPCs keeps exited_at and the pragma", () => {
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
    assert(
      latestBody.includes("#variable_conflict use_column"),
      `${latestFile} (current definition of ${fnName}) must keep the pragma`,
    );
    assert(
      latestBody.includes("exited_at"),
      `${latestFile} (current definition of ${fnName}) must keep exited_at`,
    );
  }
});
