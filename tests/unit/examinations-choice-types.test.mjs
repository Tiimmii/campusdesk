import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000066_examination_choice_types.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`create or replace function public.${fn}(`);
  assert(start !== -1, `${fn} must exist`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// -----------------------------------------------------------------------
// Data migration + constraint swap
// -----------------------------------------------------------------------

test("000066 renames every existing multiple_choice row to single_choice on both tables before swapping constraints", () => {
  const updateQuestionsIndex = migration.indexOf(
    "update public.questions\nset type = 'single_choice'",
  );
  const updateAnswersIndex = migration.indexOf(
    "update public.assessment_session_answers\nset question_type = 'single_choice'",
  );
  const questionsConstraintIndex = migration.indexOf(
    "add constraint questions_type_check",
  );
  const answersConstraintIndex = migration.indexOf(
    "add constraint assessment_session_answers_question_type_check",
  );

  assert(updateQuestionsIndex !== -1, "must rename questions.type rows");
  assert(
    updateAnswersIndex !== -1,
    "must rename assessment_session_answers.question_type rows",
  );
  assert(questionsConstraintIndex !== -1);
  assert(answersConstraintIndex !== -1);

  assert(
    updateQuestionsIndex < questionsConstraintIndex,
    "the data migration must run before the constraint that would reject the old value",
  );
  assert(
    updateAnswersIndex < answersConstraintIndex,
    "the data migration must run before the constraint that would reject the old value",
  );
});

test("000066 looks up existing check constraint names dynamically instead of hardcoding a guess", () => {
  assert(
    migration.includes("from pg_constraint con") &&
      migration.includes(
        "pg_get_constraintdef(con.oid) like '%multiple_choice%'",
      ),
    "must not assume Postgres's auto-generated constraint name - look it up",
  );
  const dropCount = (
    migration.match(
      /execute format\('alter table public\.\w+ drop constraint %I', v_constraint_name\)/g,
    ) ?? []
  ).length;
  assert.equal(
    dropCount,
    2,
    "must dynamically drop the old constraint on both tables",
  );
});

test("000066 adds both new constraints allowing all four question types", () => {
  assert(
    migration.includes(
      "check (type in ('single_choice', 'multiple_choice', 'true_false', 'short_answer'))",
    ),
  );
  assert(
    migration.includes(
      "check (question_type in ('single_choice', 'multiple_choice', 'true_false', 'short_answer'))",
    ),
  );
});

// -----------------------------------------------------------------------
// create_question / update_question
// -----------------------------------------------------------------------

test("create_question/update_question accept all four types and share options validation between single_choice and multiple_choice", () => {
  for (const fn of ["create_question", "update_question"]) {
    const body = fnBody(fn);
    assert(
      body.includes(
        "v_type not in ('single_choice', 'multiple_choice', 'true_false', 'short_answer')",
      ),
    );
    assert(
      body.includes(
        "if v_type = 'single_choice' or v_type = 'multiple_choice' then",
      ),
    );
    assert(body.includes("jsonb_array_length(v_options) < 2"));
    assert(body.includes("jsonb_array_length(v_options) > 6"));
  }
});

test("single_choice keeps the exact original single-string correct_answer check (rename-safety regression guard)", () => {
  for (const fn of ["create_question", "update_question"]) {
    const body = fnBody(fn);
    assert(
      body.includes(
        "jsonb_typeof(v_correct_answer) <> 'string'\n        or not exists (\n          select 1 from jsonb_array_elements(v_options) o where o->>'id' = v_correct_answer#>>'{}'",
      ),
      `${fn} must keep single_choice's correct_answer validation byte-for-byte identical to the pre-rename behavior`,
    );
  }
});

test("multiple_choice requires a >=2-length array of valid, unique option ids for correct_answer", () => {
  for (const fn of ["create_question", "update_question"]) {
    const body = fnBody(fn);
    assert(body.includes("jsonb_typeof(v_correct_answer) <> 'array'"));
    assert(body.includes("jsonb_array_length(v_correct_answer) < 2"));
    assert(
      body.includes(
        "from jsonb_array_elements_text(v_correct_answer) ca\n        where not exists (select 1 from jsonb_array_elements(v_options) o where o->>'id' = ca)",
      ),
      `${fn} must reject a correct_answer id that isn't a real option`,
    );
    assert(
      body.includes(
        "(select count(distinct value) from jsonb_array_elements_text(v_correct_answer) value)\n        <> jsonb_array_length(v_correct_answer)",
      ),
      `${fn} must reject duplicate ids within correct_answer itself`,
    );
  }
});

test("true_false and short_answer branches are unchanged by the type split", () => {
  for (const fn of ["create_question", "update_question"]) {
    const body = fnBody(fn);
    assert(body.includes("elsif v_type = 'true_false' then"));
    assert(body.includes("jsonb_typeof(v_correct_answer) <> 'boolean'"));
  }
});

// -----------------------------------------------------------------------
// Auto-grading set-equality scoring
// -----------------------------------------------------------------------

test("jsonb_text_array_to_sorted_set dedupes and canonically sorts for order-independent set comparison", () => {
  const start = migration.indexOf(
    "create or replace function public.jsonb_text_array_to_sorted_set",
  );
  const body = migration.slice(start, migration.indexOf("\n$$;", start));
  assert(body.includes("select distinct value"));
  assert(body.includes("order by 1"));
  assert(body.includes("coalesce(p_value, '[]'::jsonb)"));
});

test("auto_grade_assessment_session_answers auto-grades all three objective types and only uses set-equality for multiple_choice", () => {
  const body = fnBody("auto_grade_assessment_session_answers");
  assert(
    body.includes(
      "sa.question_type in ('single_choice', 'true_false', 'multiple_choice')",
    ),
  );
  assert(
    body.includes("sa.question_type,"),
    "must select question_type to branch scoring on",
  );
  assert(body.includes("when v_answer.question_type = 'multiple_choice' then"));
  assert(
    body.includes(
      "public.jsonb_text_array_to_sorted_set(v_answer.answer)\n                  = public.jsonb_text_array_to_sorted_set(v_answer.correct_answer)",
    ),
  );
  assert(
    body.includes(
      "when v_answer.answer = v_answer.correct_answer then v_answer.max_score else 0 end",
    ),
    "single_choice/true_false must keep the exact original plain equality comparison",
  );
});

// -----------------------------------------------------------------------
// TypeScript layer
// -----------------------------------------------------------------------

test("examination-schemas.ts: QUESTION_TYPES includes single_choice, and multiple_choice has its own array-based correctAnswer branch", () => {
  const schemas = read("src/features/examinations/examination-schemas.ts");
  assert(schemas.includes('"single_choice"'));
  assert(schemas.includes('type: z.literal("single_choice")'));
  assert(schemas.includes('type: z.literal("multiple_choice")'));
  assert(
    schemas.includes(
      'correctAnswer: z\n        .array(z.string().trim().min(1))\n        .min(2, "Choose at least two correct options."),',
    ),
  );
});

test("examination-actions.ts routes multiple_choice's correctAnswer through a correctAnswerJson hidden field", () => {
  const actions = read("src/features/examinations/examination-actions.ts");
  assert(actions.includes('formValue(formData, "correctAnswerJson")'));
  assert(
    actions.includes('type === "single_choice" || type === "multiple_choice"'),
  );
});

test("assessment-session-schemas.ts and assessment-session-actions.ts accept an array answer for multiple_choice", () => {
  const schemas = read(
    "src/features/examinations/assessment-session-schemas.ts",
  );
  assert(schemas.includes("z.array(z.string().max(200)).max(6)"));
  assert(schemas.includes('"single_choice",'));

  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  assert(actions.includes('questionType === "multiple_choice"'));
  assert(actions.includes("JSON.parse(raw)"));
});

// -----------------------------------------------------------------------
// UI
// -----------------------------------------------------------------------

test("question-form-dialog.tsx offers both single_choice (radio) and multiple_choice (checkbox) authoring, sharing the same options list", () => {
  const dialog = read(
    "src/features/examinations/components/question-form-dialog.tsx",
  );
  assert(
    dialog.includes('<option value="single_choice">Single choice</option>'),
  );
  assert(
    dialog.includes('<option value="multiple_choice">Multiple choice</option>'),
  );
  assert(dialog.includes("correctOptionIds"));
  assert(
    dialog.includes('type === "single_choice" || type === "multiple_choice"'),
  );
  assert(dialog.includes('name="correctAnswerJson"'));
  assert(dialog.includes('type="checkbox"'));
});

test("assessment-session-runtime.tsx renders checkboxes for multiple_choice, serializes an array answer as JSON (not comma-joined String()), and never counts an empty selection as answered", () => {
  const runtime = read(
    "src/features/examinations/components/assessment-session-runtime.tsx",
  );
  assert(runtime.includes('question.type === "single_choice"'));
  assert(runtime.includes('question.type === "multiple_choice"'));
  assert(runtime.includes("function serializeAnswerFieldValue"));
  assert(runtime.includes("JSON.stringify(value)"));
  assert(
    runtime.includes(
      "const answered = Array.isArray(question.answer)\n          ? question.answer.length > 0",
    ),
  );
});

test("assessment-grading-form.tsx and the results page both resolve a multiple_choice answer array to a joined list of labels", () => {
  for (const path of [
    "src/features/examinations/components/assessment-grading-form.tsx",
    "src/app/(tenant)/[tenantSlug]/examinations/results/[assessmentId]/page.tsx",
  ]) {
    const content = read(path);
    assert(content.includes('question.type === "multiple_choice"'));
    assert(content.includes('.join(", ")'));
  }
});

test("label-lookup Records for question type include single_choice", () => {
  for (const path of [
    "src/features/examinations/components/question-editor-sheet.tsx",
    "src/features/examinations/components/assessment-question-row.tsx",
  ]) {
    const content = read(path);
    assert(content.includes('single_choice: "Single choice",'));
  }
});
