import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000070_examination_assessment_delivery_settings.sql",
);

function fnBody(name) {
  const start = migration.indexOf(`create or replace function public.${name}(`);
  assert(start !== -1, `${name} must exist`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// ---------------------------------------------------------------------------
// 1. New assessments columns
// ---------------------------------------------------------------------------

test("assessments gains randomize_questions/randomize_options/question_pick_count/enable_proctoring via alter table, defaulting to today's existing behavior", () => {
  const start = migration.indexOf("alter table public.assessments");
  const end = migration.indexOf(";", start);
  const body = migration.slice(start, end);
  assert(
    body.includes(
      "add column randomize_questions boolean not null default false",
    ),
  );
  assert(
    body.includes(
      "add column randomize_options boolean not null default false",
    ),
  );
  assert(
    body.includes(
      "add column question_pick_count integer check (question_pick_count is null or question_pick_count > 0)",
    ),
    "question_pick_count must allow null (every attached question) but reject non-positive values",
  );
  assert(
    body.includes(
      "add column enable_proctoring boolean not null default false",
    ),
  );
});

// ---------------------------------------------------------------------------
// 2. assessment_session_questions table
// ---------------------------------------------------------------------------

test("assessment_session_questions is a proper per-session snapshot table: restrict FK, unique constraints, RLS revoked entirely", () => {
  const start = migration.indexOf(
    "create table public.assessment_session_questions",
  );
  const end = migration.indexOf(");", start);
  const body = migration.slice(start, end);
  assert(
    body.includes(
      "assessment_question_id uuid not null references public.assessment_questions(id) on delete restrict",
    ),
    "a question assigned to a participant must not be silently orphaned",
  );
  assert(body.includes("sequence integer not null"));
  assert(body.includes("option_order jsonb"));
  assert(
    body.includes(
      "constraint assessment_session_questions_session_question_key unique (session_id, assessment_question_id)",
    ),
  );
  assert(
    body.includes(
      "constraint assessment_session_questions_session_sequence_key unique (session_id, sequence)",
    ),
  );

  assert(
    migration.includes(
      "alter table public.assessment_session_questions enable row level security;",
    ),
  );
  assert(
    migration.includes(
      "revoke all on public.assessment_session_questions from public, anon, authenticated;",
    ),
    "no auth.uid() at all on the access-code participant path - every access must be RPC-mediated, matching assessment_sessions/assessment_session_answers",
  );
});

// ---------------------------------------------------------------------------
// 3. initialize_assessment_session_questions
// ---------------------------------------------------------------------------

test("initialize_assessment_session_questions is a private helper - revoked from every client role, no grant to anyone", () => {
  assert(
    migration.includes(
      "create or replace function public.initialize_assessment_session_questions(",
    ),
  );
  assert(
    migration.includes(
      "revoke all on function public.initialize_assessment_session_questions(uuid, uuid, uuid, boolean, boolean, integer) from public, anon, authenticated;",
    ),
  );
  assert(
    !migration.includes(
      "grant execute on function public.initialize_assessment_session_questions",
    ),
    "must not be directly callable by any client role - only other security definer functions call it",
  );
});

test("initialize_assessment_session_questions separates random subset selection from random order selection", () => {
  const start = migration.indexOf(
    "create or replace function public.initialize_assessment_session_questions(",
  );
  const end = migration.indexOf("\n$$;", start);
  const body = migration.slice(start, end);

  assert(
    body.includes(
      "v_take := least(coalesce(p_question_pick_count, v_pool_count), v_pool_count);",
    ),
    "subset size must never exceed the actual pool, even if a larger pick count was configured",
  );
  assert(
    body.includes("order by random()\n    limit v_take"),
    "the subset itself is always drawn randomly when a pick count applies, regardless of the order toggle",
  );
  assert(
    body.includes(
      "order by case when p_randomize_questions then picked.rand_key else picked.original_sequence end",
    ),
    "final ORDER is a separate concern from subset selection - falls back to original authoring sequence when randomize_questions is off",
  );
  assert(
    body.includes(
      "case when p_randomize_options and q.options is not null then (",
    ),
    "option_order is only populated when randomize_options is on and the question actually has options",
  );
});

// ---------------------------------------------------------------------------
// 4. create_assessment / update_assessment forward-fixes
// ---------------------------------------------------------------------------

test("create_assessment/update_assessment parse, validate, persist, and audit the 4 new fields", () => {
  for (const fn of ["create_assessment", "update_assessment"]) {
    const body = fnBody(fn);
    assert(
      body.includes(
        "v_randomize_questions boolean := coalesce((p_payload->>'randomize_questions')::boolean, false);",
      ),
    );
    assert(
      body.includes(
        "v_randomize_options boolean := coalesce((p_payload->>'randomize_options')::boolean, false);",
      ),
    );
    assert(
      body.includes(
        "v_question_pick_count integer := nullif(p_payload->>'question_pick_count', '')::integer;",
      ),
    );
    assert(
      body.includes(
        "v_enable_proctoring boolean := coalesce((p_payload->>'enable_proctoring')::boolean, false);",
      ),
    );
    assert(
      body.includes(
        "if v_question_pick_count is not null and v_question_pick_count <= 0 then",
      ),
    );
    assert(body.includes("EXAMINATION_ASSESSMENT_INVALID_QUESTION_PICK_COUNT"));
  }

  const createBody = fnBody("create_assessment");
  assert(
    createBody.includes(
      "randomize_questions, randomize_options, question_pick_count, enable_proctoring",
    ),
    "create_assessment must insert the 4 new columns, not just validate them",
  );

  const updateBody = fnBody("update_assessment");
  assert(
    updateBody.includes(
      "randomize_questions = v_randomize_questions,\n      randomize_options = v_randomize_options,\n      question_pick_count = v_question_pick_count,\n      enable_proctoring = v_enable_proctoring",
    ),
    "update_assessment must actually update the 4 new columns, not just validate them",
  );
});

test("create_assessment/update_assessment no longer redefine grant/revoke - same signatures as 000060", () => {
  assert(
    !migration.includes("revoke all on function public.create_assessment"),
    "create_assessment's signature is unchanged - no new grant/revoke statements needed",
  );
  assert(
    !migration.includes("revoke all on function public.update_assessment("),
  );
});

// ---------------------------------------------------------------------------
// 5. remove_assessment_question forward-fix
// ---------------------------------------------------------------------------

test("remove_assessment_question rejects removing a question already assigned to a live session snapshot, mirroring the existing HAS_SESSION_ANSWERS guard", () => {
  const body = fnBody("remove_assessment_question");
  const answersGuardIndex = body.indexOf(
    "EXAMINATION_ASSESSMENT_QUESTION_HAS_SESSION_ANSWERS",
  );
  const questionsGuardIndex = body.indexOf(
    "EXAMINATION_ASSESSMENT_QUESTION_ASSIGNED_TO_SESSION",
  );
  assert(
    answersGuardIndex !== -1,
    "existing HAS_SESSION_ANSWERS guard must be preserved",
  );
  assert(
    questionsGuardIndex !== -1,
    "new ASSIGNED_TO_SESSION guard must exist",
  );
  assert(
    answersGuardIndex < questionsGuardIndex,
    "the answers guard should still run before the new assignment guard",
  );
  assert(
    body.includes(
      "from public.assessment_session_questions ssq\n  where ssq.tenant_id = p_tenant_id and ssq.assessment_question_id = p_id;",
    ),
  );
});

// ---------------------------------------------------------------------------
// 6. start_assessment_session / redeem_assessment_access_code forward-fixes
// ---------------------------------------------------------------------------

test("start_assessment_session/redeem_assessment_access_code call initialize_assessment_session_questions exactly once, after a genuinely new session insert", () => {
  for (const fn of [
    "start_assessment_session",
    "redeem_assessment_access_code",
  ]) {
    const body = fnBody(fn);
    const calls =
      body.match(
        /perform public\.initialize_assessment_session_questions\(/g,
      ) ?? [];
    assert.equal(
      calls.length,
      1,
      `${fn} must call the initializer exactly once`,
    );

    // The call must come after the main insert's `into v_id, v_session_key, v_status;`
    // (the genuinely-new-session path), not before it, and not inside the
    // unique_violation exception handler (the race-loser path).
    const insertIndex = body.indexOf("into v_id, v_session_key, v_status;");
    const initIndex = body.indexOf(
      "perform public.initialize_assessment_session_questions(",
    );
    const exceptionIndex = body.indexOf(
      "exception\n    when unique_violation then",
    );
    assert(insertIndex !== -1 && initIndex !== -1 && exceptionIndex !== -1);
    assert(
      insertIndex < initIndex,
      `${fn} must call the initializer after the new-session insert succeeds`,
    );
    assert(
      initIndex > exceptionIndex,
      `${fn}'s initializer call must be textually after (thus outside) the unique_violation exception block`,
    );
  }
});

test("start_assessment_session/redeem_assessment_access_code pass the assessment's own delivery settings into the initializer", () => {
  for (const fn of [
    "start_assessment_session",
    "redeem_assessment_access_code",
  ]) {
    const body = fnBody(fn);
    assert(
      body.includes(
        "v_assessment.randomize_questions, v_assessment.randomize_options, v_assessment.question_pick_count",
      ),
    );
  }
});

// ---------------------------------------------------------------------------
// 7. get_assessment_session_state forward-fix
// ---------------------------------------------------------------------------

test("get_assessment_session_state joins through the per-session snapshot, not the live shared assessment_questions set", () => {
  const body = fnBody("get_assessment_session_state");
  assert(
    body.includes("from public.assessment_session_questions ssq"),
    "must drive the question list off the session's own snapshot",
  );
  assert(body.includes("order by ssq.sequence"));
  assert(
    body.includes(
      "where ssq.tenant_id = p_tenant_id and ssq.session_id = v_session.id",
    ),
  );
  assert(
    !body.includes(
      "where aq.tenant_id = p_tenant_id and aq.assessment_id = v_session.assessment_id",
    ),
    "must no longer join live against the full assessment_questions set",
  );
});

test("get_assessment_session_state reorders options to match ssq.option_order, falling back to natural order when null", () => {
  const body = fnBody("get_assessment_session_state");
  assert(
    body.includes("order by coalesce(reorder.ord, opt_ord.ord)"),
    "must fall back to the option's natural array position when option_order is null",
  );
  assert(
    body.includes(
      "from jsonb_array_elements_text(ssq.option_order) with ordinality as ord2(val, ord)",
    ),
  );
  assert(
    body.includes("where ord2.val = opt_ord.opt->>'id'"),
    "must match options by their stable id, not by position",
  );
  assert(
    !body.includes("correct_answer"),
    "must still strip correct_answer entirely from the participant-facing projection",
  );
});

// ---------------------------------------------------------------------------
// 8. save_assessment_answer forward-fix
// ---------------------------------------------------------------------------

test("save_assessment_answer rejects an answer for a question outside this session's own assigned subset", () => {
  const body = fnBody("save_assessment_answer");
  const membershipCheckStart = body.indexOf(
    "if not exists (\n    select 1 from public.assessment_session_questions ssq",
  );
  assert(
    membershipCheckStart !== -1,
    "must check the question exists in this session's own snapshot, not merely belong to the assessment",
  );
  const membershipCheckBlock = body.slice(
    membershipCheckStart,
    membershipCheckStart + 300,
  );
  assert(membershipCheckBlock.includes("ssq.session_id = v_session.id"));
  assert(
    membershipCheckBlock.includes(
      "ssq.assessment_question_id = p_assessment_question_id",
    ),
  );
  assert(
    membershipCheckBlock.includes("EXAMINATION_ASSESSMENT_QUESTION_NOT_FOUND"),
    "reuses the existing error code - no new client-side error mapping needed",
  );
});

// ---------------------------------------------------------------------------
// 9. recompute_assessment_session_grading forward-fix
// ---------------------------------------------------------------------------

test("recompute_assessment_session_grading counts total_questions from the session's own snapshot, not the assessment's full pool", () => {
  const body = fnBody("recompute_assessment_session_grading");
  assert(
    body.includes(
      "from public.assessment_session_questions ssq\n  where ssq.tenant_id = p_tenant_id and ssq.session_id = p_session_id;",
    ),
  );
  assert(
    !body.includes(
      "from public.assessment_questions aq\n  where aq.tenant_id = p_tenant_id and aq.assessment_id = v_session.assessment_id;",
    ),
    "must no longer compute completeness from the assessment-wide pool",
  );
});

// ---------------------------------------------------------------------------
// 10. list_assessment_submissions_for_grading forward-fix
// ---------------------------------------------------------------------------

test("list_assessment_submissions_for_grading computes max_possible_score/total_questions per-row, not once for the whole assessment", () => {
  const body = fnBody("list_assessment_submissions_for_grading");
  assert(
    !body.includes("get_assessment_total_points"),
    "must no longer reuse the pool-wide total for a per-participant column - different sessions can have different totals now",
  );
  assert(
    !body.includes("v_total_points"),
    "the single outer v_total_points variable must be gone entirely",
  );
  assert(
    !body.includes("v_total_questions"),
    "the single outer v_total_questions variable must be gone entirely",
  );

  // Two correlated subqueries against assessment_session_questions, scoped
  // to s.id (the current row's own session), not a shared constant.
  const subqueryMatches =
    body.match(
      /where ssq\.tenant_id = p_tenant_id and ssq\.session_id = s\.id/g,
    ) ?? [];
  assert.equal(
    subqueryMatches.length,
    2,
    "expected exactly two per-row correlated subqueries against assessment_session_questions (max_possible_score and total_questions)",
  );
});

// ---------------------------------------------------------------------------
// 11. get_assessment_session_for_grading forward-fix
// ---------------------------------------------------------------------------

test("get_assessment_session_for_grading joins through the session's own snapshot, so a teacher only sees questions that participant was actually assigned", () => {
  const body = fnBody("get_assessment_session_for_grading");
  assert(body.includes("from public.assessment_session_questions ssq"));
  assert(body.includes("order by ssq.sequence"));
  assert(
    body.includes(
      "where ssq.tenant_id = p_tenant_id and ssq.session_id = v_session.id",
    ),
  );
  assert(
    !body.includes(
      "where aq.tenant_id = p_tenant_id and aq.assessment_id = v_session.assessment_id",
    ),
    "must no longer join live against the full assessment_questions set",
  );
});

// ---------------------------------------------------------------------------
// 12. Backfill
// ---------------------------------------------------------------------------

test("a one-time idempotent backfill populates assessment_session_questions for every pre-existing session", () => {
  const start = migration.lastIndexOf("do $$");
  assert(start !== -1, "the backfill DO block must exist");
  const body = migration.slice(start);
  assert(
    body.includes(
      "where not exists (\n      select 1 from public.assessment_session_questions ssq where ssq.session_id = s.id\n    )",
    ),
    "must be idempotent - safe to re-run without double-inserting",
  );
  assert(
    body.includes(
      "perform public.initialize_assessment_session_questions(\n      v_row.tenant_id, v_row.session_id, v_row.assessment_id,\n      v_row.randomize_questions, v_row.randomize_options, v_row.question_pick_count\n    );",
    ),
  );
});

test("check:migrations passes with 70 files and no duplicate numbers", () => {
  const files = fs
    .readdirSync("supabase/migrations")
    .filter((name) => /^\d+_.*\.sql$/.test(name));
  assert(
    files.some((name) => name.startsWith("000070_")),
    "000070 migration file must exist",
  );
  const numbers = files.map((name) => name.split("_")[0]);
  assert.equal(
    new Set(numbers).size,
    numbers.length,
    "migration numbers must be unique",
  );
});

// ---------------------------------------------------------------------------
// TypeScript layer
// ---------------------------------------------------------------------------

test("examination-schemas.ts adds checkbox and question-pick-count fields to assessmentFieldsBase", () => {
  const schemas = read("src/features/examinations/examination-schemas.ts");
  assert(
    schemas.includes(
      'const checkboxField = z.preprocess((value) => value === "on", z.boolean());',
    ),
  );
  assert(schemas.includes("randomizeQuestions: checkboxField"));
  assert(schemas.includes("randomizeOptions: checkboxField"));
  assert(schemas.includes("enableProctoring: checkboxField"));
  assert(schemas.includes("questionPickCount: questionPickCountField"));

  const start = schemas.indexOf("const questionPickCountField");
  const end = schemas.indexOf(";\n\nconst assessmentFieldsBase", start);
  const field = schemas.slice(start, end === -1 ? start + 400 : end);
  assert(field.includes(".int("));
  assert(field.includes(".positive("));
});

test("assessment-actions.ts's createAssessment/updateAssessment parse and forward the 4 new fields", () => {
  const actions = read("src/features/examinations/assessment-actions.ts");
  for (const field of [
    'randomizeQuestions: formValue(formData, "randomizeQuestions")',
    'randomizeOptions: formValue(formData, "randomizeOptions")',
    'questionPickCount: formValue(formData, "questionPickCount")',
    'enableProctoring: formValue(formData, "enableProctoring")',
  ]) {
    assert(actions.includes(field), `missing parsed field: ${field}`);
  }
  for (const field of [
    "randomize_questions: parsed.data.randomizeQuestions,",
    "randomize_options: parsed.data.randomizeOptions,",
    "question_pick_count: parsed.data.questionPickCount ?? null,",
    "enable_proctoring: parsed.data.enableProctoring,",
  ]) {
    assert(actions.includes(field), `missing p_payload mapping: ${field}`);
  }
});

test("assessment-list-query.ts selects and maps the 4 new fields", () => {
  const query = read("src/features/examinations/assessment-list-query.ts");
  assert(query.includes("randomizeQuestions: boolean;"));
  assert(query.includes("randomizeOptions: boolean;"));
  assert(query.includes("questionPickCount: number | null;"));
  assert(query.includes("enableProctoring: boolean;"));
  assert(
    query.includes(
      "randomize_questions, randomize_options, question_pick_count, enable_proctoring",
    ),
  );
  assert(query.includes("randomizeQuestions: row.randomize_questions,"));
  assert(query.includes("questionPickCount: row.question_pick_count,"));
});

test("assessment-dialogs.tsx renders the 3 checkboxes and the pick-count input inside a Delivery settings fieldset", () => {
  const dialogs = read(
    "src/features/examinations/components/assessment-dialogs.tsx",
  );
  const start = dialogs.indexOf("Delivery settings");
  assert(start !== -1, "the Delivery settings fieldset must exist");
  const end = dialogs.indexOf("</fieldset>", start);
  const fieldset = dialogs.slice(start, end);
  assert(fieldset.includes('name="randomizeQuestions"'));
  assert(fieldset.includes('name="randomizeOptions"'));
  assert(fieldset.includes('name="enableProctoring"'));
  assert(fieldset.includes('name="questionPickCount"'));
  assert(
    fieldset.toLowerCase().includes("monitoring not yet implemented"),
    "the proctoring toggle must be transparent about not being enforced yet",
  );
  assert(
    fieldset.includes("defaultChecked={defaults?.randomizeQuestions ?? false}"),
  );
});

test("examination-action-helpers.ts maps INVALID_QUESTION_PICK_COUNT to a questionPickCount field error", () => {
  const helpers = read(
    "src/features/examinations/examination-action-helpers.ts",
  );
  const start = helpers.indexOf(
    'message.includes("INVALID_QUESTION_PICK_COUNT")',
  );
  assert(start !== -1);
  const block = helpers.slice(start, start + 300);
  assert(block.includes("questionPickCount"));
});

test("assessment-question-picker.tsx clarifies the pool-wide total is not a per-participant max when a pick count is set", () => {
  const picker = read(
    "src/features/examinations/components/assessment-question-picker.tsx",
  );
  assert(picker.includes("assessment.questionPickCount"));
  assert(picker.includes("reflects the full pool"));
});

test("assessment-question-picker.tsx shows the passing score and warns when the attached total falls short of it", () => {
  const picker = read(
    "src/features/examinations/components/assessment-question-picker.tsx",
  );
  assert(picker.includes("Passing score"));
  assert(picker.includes("assessment.passingScore !== null"));
  assert(
    picker.includes("totalPoints < assessment.passingScore"),
    "the shortfall warning must compare against the live totalPoints state, not a stale prop",
  );
  assert(
    picker.includes("No participant can pass until more"),
    "the warning must be unambiguous when there's no pick-count caveat to soften it",
  );
  assert(
    picker.includes("their own possible score could be even lower"),
    "when a pick count is set, totalPoints is the pool total, not any one participant's max - the warning must not overclaim 'no participant can pass' in that case",
  );
});
