import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const schemaMigration = read(
  "supabase/migrations/000092_admissions_exam_delivery.sql",
);
const fixMigration = read(
  "supabase/migrations/000093_admissions_exam_delivery_ambiguous_column_fix.sql",
);

function fnBody(migration, fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// Admissions <-> Examinations integration, Phase 2: exam DELIVERY. A
// parallel session/access-code pipeline keyed to prospect_id, structurally
// mirroring assessment_sessions (000061/000070/000076-78/000084/000085)
// almost line for line - NOT a widening of the live student pipeline
// (student_id is a NOT NULL FK there, a prospect has no students row until
// conversion). Retakes (attempt_number/superseded_at) are built in from
// day one, per explicit user request.

test("admissions_exam_sessions mirrors assessment_sessions' retake mechanism exactly: attempt_number + superseded_at, partial unique index for at-most-one-current-session", () => {
  const start = schemaMigration.indexOf(
    "create table public.admissions_exam_sessions (",
  );
  const end = schemaMigration.indexOf("\n);", start);
  const body = schemaMigration.slice(start, end);
  assert(
    body.includes(
      "prospect_id uuid not null references public.prospects(id) on delete cascade",
    ),
  );
  assert(body.includes("attempt_number integer not null default 1"));
  assert(body.includes("superseded_at timestamptz"));
  assert(!body.includes("student_id"));
  assert(!body.includes("entry_method"));
  assert(
    schemaMigration.includes(
      "create unique index admissions_exam_sessions_current_attempt_key\n  on public.admissions_exam_sessions (tenant_id, admissions_exam_id, prospect_id)\n  where superseded_at is null;",
    ),
  );
});

test("all four new session/access-code tables have RLS enabled and zero grants to public/anon/authenticated - RPC-mediated only, matching assessment_sessions' own posture", () => {
  for (const table of [
    "admissions_exam_sessions",
    "admissions_exam_session_answers",
    "admissions_exam_session_questions",
    "admissions_exam_access_codes",
  ]) {
    assert(
      schemaMigration.includes(
        `alter table public.${table} enable row level security;`,
      ),
      `${table} must enable RLS`,
    );
    assert(
      schemaMigration.includes(
        `revoke all on public.${table} from public, anon, authenticated;`,
      ),
      `${table} must have zero client-role grants`,
    );
    assert(
      !schemaMigration.includes(`grant select on public.${table}`),
      `${table} must not grant select to any client role`,
    );
  }
});

test("admissions_exam_access_codes mirrors assessment_access_codes: prospect_id not student_id, unique per tenant+code and per tenant+exam+prospect", () => {
  const start = schemaMigration.indexOf(
    "create table public.admissions_exam_access_codes (",
  );
  const end = schemaMigration.indexOf("\n);", start);
  const body = schemaMigration.slice(start, end);
  assert(
    body.includes(
      "prospect_id uuid not null references public.prospects(id) on delete cascade",
    ),
  );
  assert(!body.includes("student_id"));
  assert(
    body.includes(
      "admissions_exam_access_codes_tenant_code_key unique (tenant_id, code)",
    ),
  );
  assert(
    body.includes(
      "admissions_exam_access_codes_tenant_exam_prospect_key unique (tenant_id, admissions_exam_id, prospect_id)",
    ),
  );
});

test("assign_admissions_exam_package is explicit and officer-driven (requires p_prospect_ids, no auto-select), keeps codes per-exam not per-package, and regenerates unconditionally on re-assignment", () => {
  const body = fnBody(schemaMigration, "assign_admissions_exam_package");
  assert(body.includes("ADMISSIONS_EXAM_PACKAGE_PROSPECTS_REQUIRED"));
  assert(body.includes("ADMISSIONS_EXAM_PACKAGE_HAS_NO_EXAMS"));
  assert(body.includes("foreach admissions_exam_id in array v_exam_ids"));
  assert(
    body.includes(
      "on conflict (tenant_id, admissions_exam_id, prospect_id) do update",
    ),
    "re-assigning a prospect must regenerate their code, mirroring 000076's precedent",
  );
});

test("list_admissions_exam_candidate_prospects returns every non-deleted prospect with no server-side status restriction (filters are the client's job, not enforced here), reusing admissions_application_completeness rather than recomputing it", () => {
  const body = fnBody(fixMigration, "list_admissions_exam_candidate_prospects");
  assert(body.includes("from public.prospects p"));
  assert(
    body.includes("left join public.admissions_application_completeness c"),
  );
  assert(
    body.includes("where p.tenant_id = p_tenant_id and p.deleted_at is null"),
  );
  assert(
    !body.includes("p.status ="),
    "must not hard-filter by status server-side - status is returned as data for the client to filter on",
  );
});

test("the participant-facing RPCs (redeem/session-state/save/heartbeat/submit/exit/auto-grade/expire) are granted to service_role only, matching the exact revoke-then-grant pattern used for the student pipeline", () => {
  const serviceRoleOnly = [
    ["redeem_admissions_exam_access_code", "uuid, text, text, text"],
    ["get_admissions_exam_session_state", "uuid, uuid"],
    ["save_admissions_exam_answer", "uuid, uuid, uuid, jsonb"],
    ["send_admissions_exam_session_heartbeat", "uuid, uuid"],
    ["submit_admissions_exam_session", "uuid, uuid"],
    ["record_admissions_exam_session_exit", "uuid, uuid"],
    ["auto_grade_admissions_exam_session_answers", "uuid, uuid"],
    ["expire_stale_admissions_exam_sessions", "uuid, uuid"],
  ];
  for (const [fn, args] of serviceRoleOnly) {
    assert(
      schemaMigration.includes(
        `revoke all on function public.${fn}(${args}) from public, anon, authenticated;`,
      ),
      `${fn} must be revoked from every client role`,
    );
    assert(
      schemaMigration.includes(
        `grant execute on function public.${fn}(${args}) to service_role;`,
      ),
      `${fn} must be granted to service_role only`,
    );
  }
});

test("staff-facing RPCs (candidate picker, assign package, grant retake) are granted to authenticated only, never service_role", () => {
  const authenticatedOnly = [
    ["list_admissions_exam_candidate_prospects", "uuid, text"],
    ["assign_admissions_exam_package", "uuid, text, uuid, uuid[]"],
    ["grant_admissions_exam_session_retake", "uuid, text, uuid"],
  ];
  for (const [fn, args] of authenticatedOnly) {
    assert(
      schemaMigration.includes(
        `grant execute on function public.${fn}(${args}) to authenticated;`,
      ),
      `${fn} must be granted to authenticated`,
    );
    assert(
      !schemaMigration.includes(`to service_role;`.replace("to ", `${fn} `)),
    );
  }
});

test("initialize_admissions_exam_session_questions is internal-only - no grant to any role, only reachable via perform from within another security definer function", () => {
  assert(
    schemaMigration.includes(
      "revoke all on function public.initialize_admissions_exam_session_questions(uuid, uuid, uuid, boolean, boolean, integer) from public, anon, authenticated;",
    ),
  );
  assert(
    !schemaMigration.includes(
      "grant execute on function public.initialize_admissions_exam_session_questions",
    ),
  );
});

test("auto_grade_admissions_exam_session_answers reuses the generic jsonb_text_array_to_sorted_set helper (000066) rather than duplicating multiple-choice set-comparison logic, and grades live against questions.correct_answer, never a duplicated snapshot", () => {
  const body = fnBody(
    schemaMigration,
    "auto_grade_admissions_exam_session_answers",
  );
  assert(
    body.includes("public.jsonb_text_array_to_sorted_set(v_answer.answer)"),
  );
  assert(
    body.includes(
      "public.jsonb_text_array_to_sorted_set(v_answer.correct_answer)",
    ),
  );
  assert(body.includes("q.correct_answer"));
});

test("grant_admissions_exam_session_retake uses a single admissions.exam.manage check (no approve/support try-fallback, unlike the student version) and only flips superseded_at - never creates a new session row itself", () => {
  const body = fnBody(schemaMigration, "grant_admissions_exam_session_retake");
  assert(body.includes("'admissions.exam.manage'"));
  assert(!body.includes("exception\n    when others"));
  assert(body.includes("set superseded_at = now()"));
  assert(!body.includes("insert into public.admissions_exam_sessions"));
  assert(body.includes("ADMISSIONS_EXAM_SESSION_RETAKE_ALREADY_GRANTED"));
  assert(body.includes("ADMISSIONS_EXAM_SESSION_RETAKE_NOT_SUBMITTED"));
});

test("remove_admissions_exam_question was forward-fixed (per 000091's own flagged gap) to guard against removing a question already answered or assigned to a session", () => {
  const body = fnBody(schemaMigration, "remove_admissions_exam_question");
  assert(body.includes("admissions_exam_session_answers"));
  assert(body.includes("ADMISSIONS_EXAM_QUESTION_HAS_SESSION_ANSWERS"));
  assert(body.includes("admissions_exam_session_questions"));
  assert(body.includes("ADMISSIONS_EXAM_QUESTION_ASSIGNED_TO_SESSION"));
});

// ---------------------------------------------------------------------------
// 000093 - the ambiguous-column forward-fix, caught by live smoke-testing
// ---------------------------------------------------------------------------

test("000093 adds #variable_conflict use_column to every function it replaces, as a blanket defensive fix after live smoke-testing found a real ambiguous-column error in redeem_admissions_exam_access_code", () => {
  for (const fn of [
    "list_admissions_exam_candidate_prospects",
    "redeem_admissions_exam_access_code",
    "get_admissions_exam_session_state",
    "save_admissions_exam_answer",
    "record_admissions_exam_session_exit",
    "auto_grade_admissions_exam_session_answers",
    "expire_stale_admissions_exam_sessions",
  ]) {
    const body = fnBody(fixMigration, fn);
    const asDollarIndex = body.indexOf("as $$\n");
    assert(asDollarIndex !== -1, `${fn} must have an as $$ block`);
    const afterAs = body.slice(asDollarIndex + "as $$\n".length);
    assert(
      afterAs.startsWith("#variable_conflict use_column"),
      `${fn} must have the pragma as the first line after as $$`,
    );
  }
});

test("000093's redeem_admissions_exam_access_code additionally qualifies the attempt-number query with a table alias, not just the pragma - belt and suspenders on the exact statement that failed live", () => {
  const body = fnBody(fixMigration, "redeem_admissions_exam_access_code");
  assert(
    body.includes(
      "from public.admissions_exam_sessions aes2\n  where aes2.tenant_id = p_tenant_id and aes2.admissions_exam_id = v_exam.id and aes2.prospect_id = v_prospect.id;",
    ),
  );
});
