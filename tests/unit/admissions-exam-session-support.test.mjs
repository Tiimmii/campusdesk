import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000095_admissions_exam_session_support.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000095`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// User asked directly: "where do I manage sessions for an admission
// assessment" - answer was "nowhere, that was never built." Mirrors the
// Examinations "Manage Sessions" pair (list_assessment_sessions_for_support/
// force_submit_assessment_session, 000061/000083) exactly, minus
// academic_level/department (prospects have neither) and entry_method
// (admissions_exam_sessions has no such column). Both RPCs were smoke-
// tested live (list a real in_progress session, force-submit it, confirm
// status flips) before any UI was built.

test("list_admissions_exam_sessions_for_support returns every session for one exam (not just submitted, unlike the grading queue) with no academic_level/department/entry_method columns", () => {
  const body = fnBody("list_admissions_exam_sessions_for_support");
  assert(!body.includes("academic_level"));
  assert(!body.includes("department"));
  assert(!body.includes("entry_method"));
  assert(!body.includes("s.status = 'submitted'"));
  assert(body.includes("'admissions.exam.manage'"));
  assert(body.includes("order by s.prospect_id, s.attempt_number desc"));
});

test("force_submit_admissions_exam_session only allows in_progress/expired sessions, rejects already-submitted, and is single-permission-gated (no separate .support tier, unlike Examinations)", () => {
  const body = fnBody("force_submit_admissions_exam_session");
  assert(body.includes("ADMISSIONS_EXAM_SESSION_ALREADY_SUBMITTED"));
  assert(body.includes("v_session.status not in ('in_progress', 'expired')"));
  assert(body.includes("ADMISSIONS_EXAM_SESSION_NOT_IN_PROGRESS"));
  assert(body.includes("'admissions.exam.manage'"));
});

test("both RPCs are granted to authenticated only, never service_role - staff-facing, not participant-facing", () => {
  for (const [fn, args] of [
    ["list_admissions_exam_sessions_for_support", "uuid, text, uuid"],
    ["force_submit_admissions_exam_session", "uuid, text, uuid"],
  ]) {
    assert(
      migration.includes(
        `grant execute on function public.${fn}(${args}) to authenticated;`,
      ),
    );
    assert(
      !migration.includes(
        `grant execute on function public.${fn}(${args}) to service_role;`,
      ),
    );
  }
});
