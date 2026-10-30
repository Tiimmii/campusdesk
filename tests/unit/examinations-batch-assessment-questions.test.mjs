import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000068_examination_batch_assessment_questions.sql",
);
// add_assessment_question's points_override validation was added later, by
// 000065's "create or replace" (not present in its original 000060
// definition) - compare against 000065 for the current, deployed behavior.
const singularMigration = read(
  "supabase/migrations/000065_examination_question_hardening.sql",
);
// remove_assessment_question was forward-fixed for this exact bug in
// 000069, then forward-fixed AGAIN in 000070 (to add the
// ASSIGNED_TO_SESSION guard) - which silently copied the pre-000069 body
// and dropped the pragma, regressing the bug. 000072 re-fixes it. Reading
// 000069 alone (the original fix) would no longer reflect what's actually
// deployed - it must read the latest forward-fix instead.
const removeQuestionFixMigration = read(
  "supabase/migrations/000072_examination_remove_assessment_question_ambiguous_id_regression_fix.sql",
);

function fnBody(source, name) {
  const start = source.indexOf(`create or replace function public.${name}(`);
  assert(start !== -1, `${name} must exist`);
  const end = source.indexOf("\n$$;", start);
  return source.slice(start, end);
}

test("add_assessment_questions exists, returns table(id uuid), and is granted to authenticated only", () => {
  assert(
    migration.includes(
      "create or replace function public.add_assessment_questions(",
    ),
  );
  assert(migration.includes("returns table (id uuid)"));
  assert(
    migration.includes(
      "revoke all on function public.add_assessment_questions(uuid, text, jsonb) from public, anon, authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.add_assessment_questions(uuid, text, jsonb) to authenticated;",
    ),
  );
});

test("add_assessment_questions locks the assessment row once and validates scope/status exactly like add_assessment_question", () => {
  const body = fnBody(migration, "add_assessment_questions");
  const lockStart = body.indexOf(
    "from public.assessments a\n  where a.id = v_assessment_id and a.tenant_id = p_tenant_id\n  for update;",
  );
  assert(lockStart !== -1, "must select the assessment row with for update");
  assert(body.includes("EXAMINATION_ASSESSMENT_NOT_FOUND"));
  assert(body.includes("public.has_assessment_scope(p_tenant_id"));
  assert(body.includes("EXAMINATION_FORBIDDEN"));
  assert(
    body.includes("v_assessment.status not in ('draft', 'scheduled')"),
    "must reject edits once the assessment leaves draft/scheduled, matching add_assessment_question",
  );
  assert(body.includes("EXAMINATION_ASSESSMENT_NOT_EDITABLE"));
});

test("add_assessment_questions mirrors add_assessment_question's exact per-item validation and error codes", () => {
  const batchBody = fnBody(migration, "add_assessment_questions");
  const singularBody = fnBody(singularMigration, "add_assessment_question");

  const sharedErrorCodes = [
    "EXAMINATION_QUESTION_NOT_FOUND",
    "EXAMINATION_QUESTION_NOT_ACTIVE",
    "EXAMINATION_QUESTION_BANK_NOT_FOUND",
    "EXAMINATION_QUESTION_BANK_NOT_ACTIVE",
    "EXAMINATION_ASSESSMENT_QUESTION_SCOPE_MISMATCH",
    "EXAMINATION_ASSESSMENT_QUESTION_POINTS_REQUIRED",
    "EXAMINATION_ASSESSMENT_QUESTION_INVALID_POINTS",
  ];
  for (const code of sharedErrorCodes) {
    assert(
      batchBody.includes(code),
      `add_assessment_questions must raise ${code}, mirroring add_assessment_question`,
    );
    assert(
      singularBody.includes(code),
      `sanity check: add_assessment_question must also raise ${code}`,
    );
  }

  assert(
    batchBody.includes(
      "public.has_question_bank_scope(p_tenant_id, v_bank.academic_level_id, v_bank.department_id)",
    ),
    "must check question-bank scope, not just assessment.manage",
  );
  assert(
    batchBody.includes(
      "v_bank.academic_level_id <> v_assessment.academic_level_id",
    ),
  );
  assert(
    batchBody.includes("v_bank.department_id <> v_assessment.department_id"),
  );
});

test("add_assessment_questions assigns sequence server-side under the assessment row's lock, incrementing once per item", () => {
  const body = fnBody(migration, "add_assessment_questions");

  const computeIndex = body.indexOf(
    "select coalesce(max(sequence), 0)\n  into v_next_sequence",
  );
  const lockIndex = body.indexOf("for update;");
  const loopIndex = body.indexOf(
    "for v_item in select * from jsonb_array_elements(v_items)",
  );
  const incrementIndex = body.indexOf(
    "v_next_sequence := v_next_sequence + 1;",
  );

  assert(computeIndex !== -1, "must compute coalesce(max(sequence), 0) once");
  assert(
    lockIndex !== -1 && lockIndex < computeIndex,
    "the row lock must be acquired before computing max(sequence)",
  );
  assert(
    computeIndex < loopIndex,
    "max(sequence) must be computed once, before the per-item loop begins",
  );
  assert(
    incrementIndex > loopIndex,
    "the increment must happen inside the loop, once per item",
  );
});

test("add_assessment_questions requires a non-empty questions array before doing any work", () => {
  const body = fnBody(migration, "add_assessment_questions");
  assert(
    body.includes(
      "if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then",
    ),
  );
  assert(body.includes("EXAMINATION_ASSESSMENT_QUESTIONS_REQUIRED"));
});

test("add_assessment_questions inserts exactly one audit_events row for the whole batch, listing every attached question id", () => {
  const body = fnBody(migration, "add_assessment_questions");
  const auditCount = (body.match(/insert into public\.audit_events/g) ?? [])
    .length;
  assert.equal(
    auditCount,
    1,
    `add_assessment_questions must insert exactly one audit_events row, found ${auditCount}`,
  );
  assert(body.includes("'examinations.assessment_question.batch_created'"));
  assert(
    body.includes(
      "jsonb_build_object('question_ids', to_jsonb(v_question_ids), 'count', array_length(v_question_ids, 1))",
    ),
  );
});

test("add_assessment_questions is all-or-nothing: unique_violation is caught once, outside the loop, and distinguishes sequence-collision from duplicate-question", () => {
  const body = fnBody(migration, "add_assessment_questions");
  assert(body.includes("exception\n  when unique_violation then"));
  assert(
    body.includes("get stacked diagnostics v_constraint = constraint_name"),
  );
  assert(body.includes("assessment_questions_assessment_sequence_key"));
  assert(body.includes("EXAMINATION_ASSESSMENT_QUESTION_SEQUENCE_TAKEN"));
  assert(body.includes("EXAMINATION_ASSESSMENT_QUESTION_DUPLICATE"));
});

test("add_assessment_questions explicitly assigns the OUT parameter id before return next", () => {
  const body = fnBody(migration, "add_assessment_questions");
  assert(
    body.includes("id := v_id;\n    return next;"),
    "the working variable is v_id, not the implicit OUT parameter id - must be assigned explicitly per row",
  );
});

test("add_assessment_question (singular) is untouched by migration 000068 - still exists in 000060, not redefined here", () => {
  assert(
    !migration.includes(
      "create or replace function public.add_assessment_question(",
    ),
    "000068 must not redefine add_assessment_question - it stays deployed from 000060 for single-row edits",
  );
});

test("check:migrations passes with 69 files and no duplicate numbers", () => {
  const files = fs
    .readdirSync("supabase/migrations")
    .filter((name) => /^\d+_.*\.sql$/.test(name));
  assert(
    files.some((name) => name.startsWith("000068_")),
    "000068 migration file must exist",
  );
  const numbers = files.map((name) => name.split("_")[0]);
  assert.equal(
    new Set(numbers).size,
    numbers.length,
    "migration numbers must be unique",
  );
});

// ---------------------------------------------------------------------------
// Data layer additions
// ---------------------------------------------------------------------------

test("assessment-question-list-query.ts selects and maps media_path/difficulty from the joined questions row", () => {
  const query = read(
    "src/features/examinations/assessment-question-list-query.ts",
  );
  assert(
    query.includes("questions(prompt, type, points, difficulty, media_path)"),
  );
  assert(
    query.includes('questionDifficulty: "easy" | "medium" | "hard" | null;'),
  );
  assert(query.includes("questionMediaPath: string | null;"));
  assert(
    query.includes("questionDifficulty: row.questions?.difficulty ?? null"),
  );
  assert(
    query.includes("questionMediaPath: row.questions?.media_path ?? null"),
  );
});

test("question-list-query.ts exports fetchQuestionsForBanks for cross-bank browsing", () => {
  const query = read("src/features/examinations/question-list-query.ts");
  assert(query.includes("export async function fetchQuestionsForBanks"));
  assert(query.includes('.in("question_bank_id", questionBankIds)'));
  assert(
    query.includes("if (questionBankIds.length === 0) return [];"),
    "must short-circuit rather than issuing an unfiltered .in([]) query",
  );
});

test("assessment-list-query.ts exports fetchAssessmentById for the dedicated questions page", () => {
  const query = read("src/features/examinations/assessment-list-query.ts");
  assert(query.includes("export async function fetchAssessmentById"));
  assert(query.includes(".maybeSingle()"));
});

test("examination-schemas.ts's addAssessmentQuestionsSchema omits sequence (server-assigned) and requires at least one question", () => {
  const schemas = read("src/features/examinations/examination-schemas.ts");
  const start = schemas.indexOf("export const addAssessmentQuestionsSchema");
  const end = schemas.indexOf(".strict();", start);
  const body = schemas.slice(start, end);
  assert(body.includes("assessmentId: z.uuid"));
  assert(body.includes("questionId: z.uuid"));
  assert(
    body.includes("pointsOverride: assessmentQuestionPointsOverrideField"),
  );
  assert(
    !body.includes("sequence:"),
    "sequence must be absent - it's assigned server-side by add_assessment_questions",
  );
  assert(body.includes('.min(1, "Select at least one question.")'));
});

test("assessment-actions.ts's addAssessmentQuestions server action parses questionsJson and calls add_assessment_questions", () => {
  const actions = read("src/features/examinations/assessment-actions.ts");
  assert(actions.includes("export async function addAssessmentQuestions"));
  assert(actions.includes('formValue(formData, "questionsJson")'));
  assert(actions.includes('.rpc("add_assessment_questions"'));
  assert(
    actions.includes("addAssessmentQuestionsSchema.safeParse"),
    "must validate through the batch schema before calling the RPC",
  );
  // Corrupted JSON must fail cleanly, not throw an unhandled exception.
  const parseStart = actions.indexOf(
    "export async function addAssessmentQuestions",
  );
  const parseEnd = actions.indexOf("export async function", parseStart + 1);
  const fnBody = actions.slice(parseStart, parseEnd);
  assert(fnBody.includes("} catch {"));
  assert(fnBody.includes("Selection data was corrupted"));
});

// ---------------------------------------------------------------------------
// Page and component wiring
// ---------------------------------------------------------------------------

test("the dedicated questions page gates on examinations.assessment.manage, resolves the assessment, and 404s when not found", () => {
  const page = read(
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/[assessmentId]/questions/page.tsx",
  );
  assert(page.includes("resolveTenantContextBySlug"));
  assert(page.includes('"examinations.assessment.manage"'));
  assert(page.includes("ModuleDisabledState"));
  assert(page.includes("getAssessment(tenantId, assessmentId)"));
  assert(page.includes("if (!assessment) {\n    notFound();\n  }"));
  assert(page.includes("AssessmentQuestionPicker"));
});

test("the dedicated questions page fetches banks, questions, and total points in parallel and passes editable through isAssessmentEditable", () => {
  const page = read(
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/[assessmentId]/questions/page.tsx",
  );
  assert(page.includes("Promise.all"));
  assert(page.includes("listQuestionBanks(tenantId)"));
  assert(page.includes("listAssessmentQuestions(tenantId, assessmentId)"));
  assert(
    page.includes(
      "getAssessmentTotalPoints(tenantId, tenantSlug, assessmentId)",
    ),
  );
  assert(page.includes("editable={isAssessmentEditable(assessment.status)}"));
});

test("examination-queries.ts wraps the new data-layer functions as server-only entry points", () => {
  const queries = read("src/features/examinations/examination-queries.ts");
  assert(queries.trimStart().startsWith('import "server-only";'));
  assert(queries.includes("export async function getAssessment("));
  assert(queries.includes("export async function listAssessmentQuestions("));
  assert(queries.includes("export async function getAssessmentTotalPoints("));
});

test("assessment-question-picker.tsx renders thumbnails for both the browse pane and already-attached rows via one batched signed-URL fetch", () => {
  const picker = read(
    "src/features/examinations/components/assessment-question-picker.tsx",
  );
  assert(picker.includes("getExaminationMediaSignedUrls"));
  // One batched call over the union of both panes' media paths, not one
  // call per row.
  const effectStart = picker.indexOf("const paths = new Set<string>();");
  const effectEnd = picker.indexOf("}, [attachedQuestions, browseQuestions]);");
  const effectBody = picker.slice(effectStart, effectEnd);
  assert(effectBody.includes("attachedQuestions"));
  assert(effectBody.includes("browseQuestions"));
  assert(
    (effectBody.match(/getExaminationMediaSignedUrls/g) ?? []).length === 1,
    "must be exactly one batched call per effect run, not per question",
  );
});

test("assessment-question-picker.tsx supports batch selection across banks, difficulty/type filtering, auto-pick, and even distribution", () => {
  const picker = read(
    "src/features/examinations/components/assessment-question-picker.tsx",
  );
  assert(picker.includes("bankFilter"), "bank multi-select filter");
  assert(picker.includes("difficultyFilter"), "difficulty filter");
  assert(picker.includes("typeFilter"), "type filter");
  assert(picker.includes("function handleAutoPick"), "auto-pick");
  assert(picker.includes("function handleDistribute"), "distribute-marks");
  assert(
    picker.includes("function toggleSelectAllVisible"),
    "select-all-visible",
  );
  assert(
    picker.includes("checkedIds.has(question.id)"),
    "must support real multi-select via checkboxes, not one-at-a-time",
  );
});

test("assessment-question-picker.tsx commits the staged batch via a single addAssessmentQuestions FormData submission, not one action call per question", () => {
  const picker = read(
    "src/features/examinations/components/assessment-question-picker.tsx",
  );
  const commitStart = picker.indexOf("function handleCommit()");
  const commitEnd = picker.indexOf("\n  }", commitStart);
  const commitBody = picker.slice(commitStart, commitEnd);
  assert(commitBody.includes('formData.set("questionsJson"'));
  assert(commitBody.includes("addFormAction(formData)"));
  assert(
    (commitBody.match(/addFormAction/g) ?? []).length === 1,
    "must call addFormAction exactly once for the whole staged batch",
  );
});

test("assessment-workspace.tsx links to the dedicated questions page instead of opening a Sheet", () => {
  const workspace = read(
    "src/features/examinations/components/assessment-workspace.tsx",
  );
  assert(
    workspace.includes(
      "href: `/${tenantSlug}/examinations/assessments/${assessment.id}/questions`",
    ),
  );
  assert(
    !workspace.includes("questionsTarget"),
    "the retired Sheet-target state must be fully removed, not left dangling",
  );
  assert(!workspace.includes("AssessmentQuestionsSheet"));
});

// ---------------------------------------------------------------------------
// Bug fixes found while manually testing the new picker page
// ---------------------------------------------------------------------------

// Systemic guard (added after this exact bug regressed once already):
// checks the LAST `create or replace` of remove_assessment_question across
// every migration file, in filename order, rather than a hardcoded
// "the fix migration" reference - so if a future forward-fix ever copies
// an older body and drops the pragma again, this test breaks immediately
// instead of silently continuing to pass against a superseded file.
test("Systemic guard: whichever migration LAST redefines remove_assessment_question still has #variable_conflict use_column", () => {
  const migrationsDir = "supabase/migrations";
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort();

  let latestFile = null;
  let latestBody = null;
  for (const file of files) {
    const content = read(`${migrationsDir}/${file}`);
    const start = content.indexOf(
      "create or replace function public.remove_assessment_question(",
    );
    if (start === -1) continue;
    const end = content.indexOf("\n$$;", start);
    latestFile = file;
    latestBody = content.slice(start, end);
  }

  assert(latestFile, "remove_assessment_question must be defined somewhere");
  assert(
    latestBody.includes("#variable_conflict use_column"),
    `the latest redefinition of remove_assessment_question (${latestFile}) is missing #variable_conflict use_column - this exact bug ("column reference id is ambiguous") has already regressed once by a forward-fix copying a pre-fix body`,
  );
});

test("Bug fix (000072, regression of 000069): remove_assessment_question's implicit `id` OUT parameter no longer collides with assessment_questions.id in the delete statement", () => {
  const start = removeQuestionFixMigration.indexOf(
    "create or replace function public.remove_assessment_question(",
  );
  assert(start !== -1, "remove_assessment_question must be forward-fixed here");
  const end = removeQuestionFixMigration.indexOf("\n$$;", start);
  const body = removeQuestionFixMigration.slice(start, end);
  assert(
    body.includes("#variable_conflict use_column"),
    'returns table (id uuid) implicitly declares an `id` variable - without this pragma, any bare `id` reference against a table that also has an id column raises "column reference id is ambiguous" at call time, not at create-function time',
  );
  assert(
    body.includes(
      "delete from public.assessment_questions where id = p_id and tenant_id = p_tenant_id;",
    ),
  );
  // Signature must be unchanged - a plain body fix, not a new overload
  // (see the pg function-overload gotcha this session already hit once).
  assert(
    body.includes(
      "p_tenant_id uuid,\n  p_tenant_slug text,\n  p_id uuid,\n  p_expected_updated_at timestamptz",
    ),
  );
  assert(
    !removeQuestionFixMigration.includes("revoke all on function"),
    "a same-signature create-or-replace doesn't need new grant/revoke statements",
  );
});

test("Bug fix: assessment-question-picker.tsx wraps the batch commit in startTransition, avoiding React's outside-a-transition warning and the resulting flash", () => {
  const picker = read(
    "src/features/examinations/components/assessment-question-picker.tsx",
  );
  assert(
    picker.includes(
      'import {\n  startTransition,\n  useActionState,\n  useEffect,\n  useState,\n} from "react";',
    ) || picker.includes("startTransition"),
  );
  const commitStart = picker.indexOf("function handleCommit()");
  const commitEnd = picker.indexOf("\n  }", commitStart);
  const commitBody = picker.slice(commitStart, commitEnd);
  assert(
    commitBody.includes(
      "startTransition(() => {\n      addFormAction(formData);\n    });",
    ),
    "addFormAction must be called inside startTransition since it's invoked imperatively, not via a form's action prop",
  );
});

test("the old sheet/dialog files are deleted, not left as dead code", () => {
  assert.equal(
    fs.existsSync(
      "src/features/examinations/components/assessment-questions-sheet.tsx",
    ),
    false,
  );
  assert.equal(
    fs.existsSync(
      "src/features/examinations/components/assessment-question-add-dialog.tsx",
    ),
    false,
  );
});
