import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000094_admissions_exam_grading_and_results.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// Admissions <-> Examinations integration, Phase 3: grading, the per-
// package results grid, and the eligibility bulk-action. Every RPC here
// was smoke-tested end to end against the real linked database (redeem ->
// submit -> grading queue -> grade -> sync into admissions_assessments ->
// package results grid -> bulk eligibility), not just checked for a clean
// migration apply.

test("admissions_assessments.source is widened to allow 'examinations' alongside 'manual', and gains an idempotency key back to its originating session", () => {
  assert(
    migration.includes(
      "alter table public.admissions_assessments drop constraint admissions_assessments_source_check;",
    ),
  );
  assert(migration.includes("check (source in ('manual', 'examinations'));"));
  assert(
    migration.includes(
      "add column source_session_id uuid references public.admissions_exam_sessions(id) on delete set null;",
    ),
  );
  assert(
    migration.includes(
      "create unique index admissions_assessments_source_session_key\n  on public.admissions_assessments (source_session_id)\n  where source_session_id is not null;",
    ),
  );
});

test("list_admissions_exam_submissions_for_grading filters to submitted, non-superseded sessions for one exam, with no academic_level/department columns (prospects have none)", () => {
  const body = fnBody("list_admissions_exam_submissions_for_grading");
  assert(body.includes("s.status = 'submitted'"));
  assert(body.includes("s.superseded_at is null"));
  assert(!body.includes("academic_level"));
  assert(!body.includes("department"));
  assert(body.includes("'admissions.exam.manage'"));
});

test("get_admissions_exam_session_for_grading exposes correct_answer (staff-only view) and requires status='submitted'", () => {
  const body = fnBody("get_admissions_exam_session_for_grading");
  assert(body.includes("'correctAnswer', q.correct_answer"));
  assert(body.includes("ADMISSIONS_EXAM_SESSION_NOT_SUBMITTED"));
});

test("grade_admissions_exam_session_answer rejects out-of-range scores and recomputes grading status via the shared recompute function, mirroring grade_assessment_session_answer exactly", () => {
  const body = fnBody("grade_admissions_exam_session_answer");
  assert(body.includes("ADMISSIONS_EXAM_SCORE_OUT_OF_RANGE"));
  assert(body.includes("p_score < 0 or p_score > v_max_score"));
  assert(
    body.includes(
      "public.recompute_admissions_exam_session_grading(p_tenant_id, v_session.id)",
    ),
  );
});

test("recompute_admissions_exam_session_grading syncs into admissions_assessments (source='examinations') only once grading_status becomes 'graded' - not on every partial grade, and upserts idempotently via source_session_id", () => {
  const body = fnBody("recompute_admissions_exam_session_grading");
  assert(body.includes("if v_grading_status = 'graded' then"));
  assert(body.includes("'examinations', p_session_id"));
  assert(
    body.includes(
      "on conflict (source_session_id) where source_session_id is not null\n      do update set score = excluded.score, maximum_score = excluded.maximum_score, updated_at = now();",
    ),
  );
});

test("get_admissions_exam_package_results returns one row per (prospect, exam) - no aggregate/combined score across exams in the package, each exam judged against its own passing_score", () => {
  const body = fnBody("get_admissions_exam_package_results");
  assert(body.includes("s.total_score >= e.passing_score"));
  assert(!body.includes("sum(s.total_score)"));
  assert(!body.includes("avg("));
  assert(body.includes("from public.admissions_exam_package_items i"));
  assert(body.includes("join public.admissions_exam_access_codes ac"));
});

test("get_admissions_exam_package_results falls back to the full question pool's points when a prospect hasn't started a session yet, rather than showing max_score as 0", () => {
  const body = fnBody("get_admissions_exam_package_results");
  const coalesceStart = body.indexOf("coalesce(\n      (");
  assert(coalesceStart !== -1);
  const coalesceBlock = body.slice(coalesceStart, coalesceStart + 900);
  assert(coalesceBlock.includes("ssq.session_id = s.id"));
  assert(coalesceBlock.includes("aq2.admissions_exam_id = e.id"));
});

test("bulk_set_prospect_eligibility validates the status value, requires a non-empty prospect list, and is a plain bulk action - nothing else in this migration calls it automatically", () => {
  const body = fnBody("bulk_set_prospect_eligibility");
  assert(
    body.includes(
      "p_eligibility_status not in ('pending', 'eligible', 'ineligible')",
    ),
  );
  assert(body.includes("ADMISSIONS_PROSPECT_INVALID_ELIGIBILITY_STATUS"));
  assert(body.includes("ADMISSIONS_PROSPECT_IDS_REQUIRED"));
  const callers = migration.match(/bulk_set_prospect_eligibility\(/g) ?? [];
  assert.equal(
    callers.length,
    3,
    "bulk_set_prospect_eligibility should appear exactly three times (create, revoke, grant) - never invoked from another function's body",
  );
});

test("staff-facing grading/results RPCs are granted to authenticated only, requiring admissions.exam.manage via resolve_admissions_exam_actor (both modules active)", () => {
  const fns = [
    ["list_admissions_exam_submissions_for_grading", "uuid, text, uuid"],
    ["get_admissions_exam_session_for_grading", "uuid, text, uuid"],
    ["grade_admissions_exam_session_answer", "uuid, text, uuid, numeric, text"],
    ["get_admissions_exam_package_results", "uuid, text, uuid"],
    ["bulk_set_prospect_eligibility", "uuid, text, uuid[], text"],
  ];
  for (const [fn, args] of fns) {
    assert(
      migration.includes(
        `grant execute on function public.${fn}(${args}) to authenticated;`,
      ),
      `${fn} must be granted to authenticated`,
    );
    assert(
      !migration.includes(
        `grant execute on function public.${fn}(${args}) to service_role;`,
      ),
      `${fn} must not be granted to service_role`,
    );
  }
});
