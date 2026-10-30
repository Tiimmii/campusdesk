import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// Live feedback: schools need a way to force an assessment to be sat only
// via a staff-issued access code + PIN (e.g. an ICT-lab-controlled
// sitting), hidden from a logged-in student's own dashboard/results list,
// regardless of whether that student has a real login account. Confirmed
// via investigation that access codes were ALREADY issuable to students
// with accounts (000076 deliberately dropped that exclusion) - this only
// adds the ability to REQUIRE the access-code path for a specific
// assessment, not the access-code mechanism itself.

const requiredPaths = [
  "supabase/migrations/000125_examination_access_code_only_delivery.sql",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const migration = read(
  "supabase/migrations/000125_examination_access_code_only_delivery.sql",
);
const schemas = read("src/features/examinations/examination-schemas.ts");
const actions = read("src/features/examinations/assessment-actions.ts");
const actionHelpers = read(
  "src/features/examinations/examination-action-helpers.ts",
);
const listQuery = read("src/features/examinations/assessment-list-query.ts");
const dialogs = read(
  "src/features/examinations/components/assessment-dialogs.tsx",
);

// --- Migration: new column + the 4 touched RPCs ----------------------------

assert(
  migration.includes(
    "alter table public.assessments\nadd column access_code_only boolean not null default false;",
  ) ||
    (migration.includes("add column access_code_only boolean") &&
      migration.includes("default false")),
  "assessments must gain access_code_only, defaulting to false (backward compatible)",
);

for (const fnName of [
  "create_assessment",
  "update_assessment",
  "list_student_open_assessments",
  "start_assessment_session",
]) {
  assert(
    migration.includes(`create or replace function public.${fnName}(`),
    `Migration must forward-fix ${fnName} to reference access_code_only`,
  );
}
assert(
  migration.includes("insert into public.assessments (") &&
    migration.includes(
      "access_code_only, review_status, created_by_profile_id",
    ),
  "create_assessment must persist access_code_only on insert",
);
assert(
  migration.includes("access_code_only = v_access_code_only,"),
  "update_assessment must persist access_code_only on update",
);
assert(
  migration.includes("and a.access_code_only = false"),
  "list_student_open_assessments must exclude access_code_only assessments from the student's own list",
);
assert(
  migration.includes("if v_assessment.access_code_only then") &&
    migration.includes(
      "raise exception 'EXAMINATION_SESSION_ACCESS_CODE_ONLY';",
    ),
  "start_assessment_session must be the real enforcement point, not just list-hiding - a student who knows the assessment id must still be rejected",
);
assert(
  migration.includes(
    "redeem_assessment_access_code is completely unaffected",
  ) || migration.toLowerCase().includes("redeem_assessment_access_code"),
  "The migration must document that the access-code redemption path itself stays untouched",
);

// --- TypeScript: schema, actions, error mapping -----------------------------

assert(
  schemas.includes("accessCodeOnly: checkboxField"),
  "createAssessmentSchema/updateAssessmentSchema must add accessCodeOnly",
);
assert(
  (actions.match(/formValue\(formData, "accessCodeOnly"\)/g) ?? []).length ===
    2,
  "Both createAssessment and updateAssessment must parse accessCodeOnly from the form",
);
assert(
  (actions.match(/access_code_only: parsed\.data\.accessCodeOnly,/g) ?? [])
    .length === 2,
  "Both createAssessment and updateAssessment must forward access_code_only in the RPC payload",
);
assert(
  actionHelpers.includes('message.includes("SESSION_ACCESS_CODE_ONLY")') &&
    actionHelpers.includes("access code and PIN issued by your school"),
  "The shared error mapper must give a clear, non-generic message for the new rejection code",
);

// --- TypeScript: AssessmentRow carries the new field ------------------------

assert(
  listQuery.includes("accessCodeOnly: boolean;") &&
    listQuery.includes("access_code_only: boolean;") &&
    listQuery.includes("accessCodeOnly: row.access_code_only,") &&
    listQuery.includes("access_code_only,"),
  "AssessmentRow, its raw row type, the select-columns string, and the mapper must all carry access_code_only",
);

// --- UI: staff-facing delivery-settings checkbox ----------------------------

assert(
  dialogs.includes('name="accessCodeOnly"') &&
    dialogs.includes("defaultChecked={defaults?.accessCodeOnly ?? false}") &&
    dialogs.includes("Access code only"),
  "AssessmentFields' Delivery settings fieldset must offer the Access code only toggle",
);

console.log("Assessment access-code-only delivery mode verified.");
