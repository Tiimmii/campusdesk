import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000065_examination_question_hardening.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`create or replace function public.${fn}(`);
  assert(start !== -1, `${fn} must exist`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// -----------------------------------------------------------------------
// Migration 000065
// -----------------------------------------------------------------------

test("000065 adds a difficulty column with a default and an in-list check constraint", () => {
  assert(migration.includes("alter table public.questions"));
  assert(
    migration.includes("add column difficulty text not null default 'medium'"),
  );
  assert(
    migration.includes("check (difficulty in ('easy', 'medium', 'hard'))"),
  );
});

test("create_question/update_question validate and store difficulty, defaulting to 'medium'", () => {
  for (const fn of ["create_question", "update_question"]) {
    const body = fnBody(fn);
    assert(
      body.includes(
        "coalesce(nullif(trim(p_payload->>'difficulty'), ''), 'medium')",
      ),
    );
    assert(body.includes("EXAMINATION_QUESTION_INVALID_DIFFICULTY"));
    assert(body.includes("difficulty"));
  }
  assert(
    fnBody("create_question").includes(
      "insert into public.questions (tenant_id, question_bank_id, type, prompt, media_path, options, correct_answer, points, difficulty)",
    ),
  );
  assert(fnBody("update_question").includes("difficulty = v_difficulty"));
});

test("create_question/update_question cap multiple_choice options at 6, alongside the existing minimum of 2", () => {
  for (const fn of ["create_question", "update_question"]) {
    const body = fnBody(fn);
    assert(body.includes("jsonb_array_length(v_options) < 2"));
    assert(body.includes("jsonb_array_length(v_options) > 6"));
    assert(body.includes("EXAMINATION_QUESTION_TOO_MANY_OPTIONS"));
  }
});

test("create_question/update_question require a question's own media under its /question/ subfolder, distinct from each option's /option/ subfolder", () => {
  for (const fn of ["create_question", "update_question"]) {
    const body = fnBody(fn);
    assert(
      body.includes(
        "/examinations/question-banks/' || v_question_bank_id || '/question/%'",
      ) ||
        body.includes(
          "/examinations/question-banks/' || v_existing.question_bank_id || '/question/%'",
        ),
      `${fn} must validate the question stem's own media_path under a /question/ subfolder`,
    );
    assert(
      body.includes(
        "/examinations/question-banks/' || v_question_bank_id || '/option/%'",
      ) ||
        body.includes(
          "/examinations/question-banks/' || v_existing.question_bank_id || '/option/%'",
        ),
      `${fn} must validate each option's mediaPath under an /option/ subfolder`,
    );
    assert(
      !body.includes("|| v_question_bank_id || '/%'") &&
        !body.includes("|| v_existing.question_bank_id || '/%'"),
      `${fn} must not accept the old flat bank-level prefix anymore`,
    );
  }
});

test("add_assessment_question/update_assessment_question require an explicit points_override, distinct from the invalid-value check", () => {
  for (const fn of ["add_assessment_question", "update_assessment_question"]) {
    const body = fnBody(fn);
    const requiredIndex = body.indexOf("if v_points_override is null then");
    const invalidIndex = body.indexOf(
      "EXAMINATION_ASSESSMENT_QUESTION_INVALID_POINTS",
    );
    assert(requiredIndex !== -1, `${fn} must reject a missing points_override`);
    assert(body.includes("EXAMINATION_ASSESSMENT_QUESTION_POINTS_REQUIRED"));
    assert(invalidIndex !== -1);
    assert(
      requiredIndex < invalidIndex,
      "the required-ness check must run before the positive-value check",
    );
  }
});

test("000065's four functions are true replaces of existing signatures - no new grant/revoke statements needed", () => {
  assert(!migration.includes("revoke all on function"));
  assert(!migration.includes("grant execute on function"));
});

// -----------------------------------------------------------------------
// TypeScript layer
// -----------------------------------------------------------------------

test("examination-media-upload.ts splits uploads by kind into /question/ and /option/ subfolders", () => {
  const upload = read("src/features/examinations/examination-media-upload.ts");
  assert(upload.includes('kind: "question" | "option"'));
  assert(
    upload.includes(
      "`tenants/${tenantId}/examinations/question-banks/${questionBankId}/${kind}/${crypto.randomUUID()}.${ext}`",
    ),
  );
});

test("examination-schemas.ts defines QUESTION_DIFFICULTIES, caps options at 6, and requires pointsOverride", () => {
  const schemas = read("src/features/examinations/examination-schemas.ts");
  assert(
    schemas.includes(
      'export const QUESTION_DIFFICULTIES = ["easy", "medium", "hard"] as const;',
    ),
  );
  assert(
    schemas.includes(
      'difficulty: z.enum(QUESTION_DIFFICULTIES).default("medium")',
    ),
  );
  assert(schemas.includes('.max(6, "A question can have at most 6 options.")'));

  const start = schemas.indexOf("const assessmentQuestionPointsOverrideField");
  const end = schemas.indexOf(";", schemas.indexOf(".positive(", start));
  const field = schemas.slice(start, end);
  assert(
    !field.includes(".optional()"),
    "pointsOverride must no longer be optional",
  );
});

test("examination-action-helpers.ts maps the new RPC error codes to their own field errors", () => {
  const helpers = read(
    "src/features/examinations/examination-action-helpers.ts",
  );
  assert(helpers.includes("TOO_MANY_OPTIONS"));
  assert(helpers.includes("INVALID_DIFFICULTY"));
  assert(helpers.includes("POINTS_REQUIRED"));
  assert(
    helpers.includes(
      'fieldErrors: {\n          pointsOverride: ["Enter the points this question is worth."],',
    ) ||
      helpers.includes(
        'pointsOverride: ["Enter the points this question is worth."]',
      ),
  );
});

test("question-list-query.ts selects and maps difficulty", () => {
  const query = read("src/features/examinations/question-list-query.ts");
  assert(query.includes("difficulty: QuestionDifficulty;"));
  assert(query.includes("points, difficulty, status, updated_at"));
  assert(query.includes("difficulty: row.difficulty,"));
});

test("examination-actions.ts no longer reads a client-supplied points value and always sends 1, plus the new difficulty field", () => {
  const actions = read("src/features/examinations/examination-actions.ts");
  assert(
    !actions.includes('formValue(formData, "points")'),
    "the client must no longer read a user-editable points value for questions",
  );
  assert(actions.includes('difficulty: formValue(formData, "difficulty")'));
  const createStart = actions.indexOf("export async function createQuestion(");
  const createEnd = actions.indexOf("export async function updateQuestion(");
  const createBody = actions.slice(createStart, createEnd);
  assert(
    createBody.includes("points: 1,"),
    "createQuestion must hardcode points to 1, not read a parsed value",
  );
  assert(createBody.includes("difficulty: parsed.data.difficulty,"));
});

// -----------------------------------------------------------------------
// UI
// -----------------------------------------------------------------------

test("question-form-dialog.tsx fixes the silent-failure bug: options and mediaPath field errors are now rendered", () => {
  const dialog = read(
    "src/features/examinations/components/question-form-dialog.tsx",
  );
  assert(dialog.includes("error?.fieldErrors?.options?.[0]"));
  assert(dialog.includes("error?.fieldErrors?.mediaPath?.[0]"));
});

test("question-form-dialog.tsx no longer has a client-editable Points input", () => {
  const dialog = read(
    "src/features/examinations/components/question-form-dialog.tsx",
  );
  assert(!dialog.includes('name="points"'));
});

test("question-form-dialog.tsx adds a difficulty select and uploads pass a kind to uploadExaminationMedia", () => {
  const dialog = read(
    "src/features/examinations/components/question-form-dialog.tsx",
  );
  assert(dialog.includes('name="difficulty"'));
  assert(dialog.includes("QUESTION_DIFFICULTIES.map"));
  assert(
    dialog.includes(
      'uploadExaminationMedia(\n      supabase,\n      tenantId,\n      questionBankId,\n      "question",',
    ) ||
      /uploadExaminationMedia\(\s*supabase,\s*tenantId,\s*questionBankId,\s*"question",/.test(
        dialog,
      ),
  );
  assert(
    /uploadExaminationMedia\(\s*supabase,\s*tenantId,\s*questionBankId,\s*"option",/.test(
      dialog,
    ),
  );
});

test("question-form-dialog.tsx applies the app's established native file-input styling and true/false toggle buttons", () => {
  const dialog = read(
    "src/features/examinations/components/question-form-dialog.tsx",
  );
  assert(
    dialog.includes(
      "file:rounded file:border file:border-input file:bg-background",
    ),
    "must mirror branding-form.tsx's established file:* input styling",
  );
  const trueFalseStart = dialog.indexOf('type === "true_false" ? (');
  const trueFalseEnd = dialog.indexOf(") : null}", trueFalseStart);
  const trueFalseBlock = dialog.slice(trueFalseStart, trueFalseEnd);
  assert(
    !trueFalseBlock.includes('type="radio"'),
    "true/false radios must be gone - replaced by Button toggles",
  );
  assert(dialog.includes('variant={trueFalseAnswer ? "default" : "outline"}'));
});

test("question-form-dialog.tsx enforces the options cap of 6 in the UI too", () => {
  const dialog = read(
    "src/features/examinations/components/question-form-dialog.tsx",
  );
  assert(dialog.includes("options.length < 6"));
});

test("question-editor-sheet.tsx adds difficulty/type filter dropdowns over the already-fetched question list", () => {
  const sheet = read(
    "src/features/examinations/components/question-editor-sheet.tsx",
  );
  assert(sheet.includes('const ALL_VALUE = "__all__";'));
  assert(sheet.includes("difficultyFilter"));
  assert(sheet.includes("typeFilter"));
  assert(sheet.includes("filteredQuestions"));
  assert(
    sheet.includes("DIFFICULTY_LABELS[question.difficulty]"),
    "each question row should show its difficulty",
  );
});

test("assessment-question-edit-dialog.tsx requires pointsOverride and renders its field error", () => {
  const path =
    "src/features/examinations/components/assessment-question-edit-dialog.tsx";
  const dialog = read(path);
  const inputStart = dialog.indexOf('name="pointsOverride"');
  assert(inputStart !== -1, `${path} must have a pointsOverride input`);
  const inputBlockStart = dialog.lastIndexOf("<input", inputStart);
  const inputBlockEnd = dialog.indexOf("/>", inputStart);
  const inputBlock = dialog.slice(inputBlockStart, inputBlockEnd);
  assert(
    inputBlock.includes("required"),
    `${path}'s pointsOverride input must be required`,
  );
  assert(
    dialog.includes("error?.fieldErrors?.pointsOverride?.[0]"),
    `${path} must render a pointsOverride field error - required-without-this would recreate the silent-failure bug`,
  );
  assert(
    !dialog.includes("Use question's own points") &&
      !dialog.includes("Uses ${assessmentQuestion.questionPoints}"),
    `${path} must drop the now-stale "falls back to the question's own points" placeholder copy`,
  );
});

// The batch picker (assessment-question-picker.tsx) doesn't submit
// pointsOverride as a named form field - it's staged as client state and
// serialized into questionsJson - so it can't reuse the field-error
// pattern above. Its own points input still defaults staged questions to
// 1 and enforces a positive minimum, with addAssessmentQuestionsSchema
// (examination-schemas.ts) providing the actual server-side guarantee.
test("assessment-question-picker.tsx defaults staged points to 1 and enforces a positive minimum client-side", () => {
  const picker = read(
    "src/features/examinations/components/assessment-question-picker.tsx",
  );
  assert(picker.includes("stagedPoints[questionId] ?? 1"));
  assert(picker.includes("min={0.01}"));
});
