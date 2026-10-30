import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000088_examinations_reference_data_visibility_and_creator_tracking.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000088`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// Two bugs from one screenshot: (1) the Assessments table showed "Unknown
// subject" for every row as HOD (confirmed to also affect Teacher) -
// subjects/academic_levels/departments are only readable by actors holding
// academic_structure.read (school_administrator/ict_administrator only,
// 000008) - the embed silently comes back null under RLS for every other
// role, not an error. Same gate also blocked the Add-assessment/Add-
// question-bank dialogs' subject dropdowns for Teacher. (2) "show created
// by" for assessments/questions/question banks - assessments already had
// created_by_profile_id (000079) but never joined a display name;
// questions/question_banks never tracked a creator at all, and even once
// added, the SAME read-permission gate (this time on user_profiles) would
// have hidden the name from HOD/Teacher too.

test("subjects/academic_levels/departments each get an ADDITIONAL narrow SELECT policy for examinations permission holders - the base academic_structure.read gate is untouched, matching 000040's own admissions-review precedent for the same kind of narrow broadening", () => {
  for (const table of ["subjects", "academic_levels", "departments"]) {
    assert(
      migration.includes(
        `create policy ${table}_select_examinations_access\non public.${table} for select`,
      ),
      `${table} must get the new policy`,
    );
  }
  const start = migration.indexOf(
    "create policy subjects_select_examinations_access",
  );
  const end = migration.indexOf(
    "create policy academic_levels_select_examinations_access",
  );
  const policy = migration.slice(start, end);
  assert(
    policy.includes("has_active_tenant_module(tenant_id, 'examinations')"),
  );
  assert(policy.includes("'examinations.assessment.read'"));
  assert(policy.includes("'examinations.assessment.manage'"));
  assert(policy.includes("'examinations.question_bank.read'"));
  assert(policy.includes("'examinations.question_bank.manage'"));
  assert(
    !migration.includes("drop policy") ||
      !migration.includes("academic_structure_"),
    "the original academic_structure.read-gated policies from 000008 must not be touched",
  );
});

test("user_profiles gets a narrow SELECT policy so a creator's display name is visible to anyone who could see the assessment/question/question bank they created - mirrors user_profiles_select_tenant_staff's exact membership-join shape (000020), substituted to examinations permissions instead of membership.read", () => {
  const start = migration.indexOf(
    "create policy user_profiles_select_examinations_creators",
  );
  assert(start !== -1);
  const policy = migration.slice(start);
  assert(policy.includes("m.user_profile_id = user_profiles.id"));
  assert(policy.includes("m.deleted_at is null"));
  assert(
    policy.includes("has_active_tenant_module(m.tenant_id, 'examinations')"),
  );
  assert(policy.includes("'examinations.assessment.read'"));
  assert(policy.includes("'examinations.question_bank.manage'"));
});

test("question_banks and questions both gain created_by_profile_id, and create_question_bank/create_question both stamp it from the actor - mirrors create_assessment's exact 000079 precedent (null for legacy rows, no backfill)", () => {
  assert(
    migration.includes(
      "alter table public.question_banks\n  add column created_by_profile_id uuid references public.user_profiles(id) on delete set null;",
    ),
  );
  assert(
    migration.includes(
      "alter table public.questions\n  add column created_by_profile_id uuid references public.user_profiles(id) on delete set null;",
    ),
  );

  const bankBody = fnBody("create_question_bank");
  assert(
    bankBody.includes(
      "question_banks (tenant_id, name, description, subject_id, academic_level_id, department_id, created_by_profile_id)",
    ),
  );
  assert(bankBody.includes("v_actor.actor_profile_id)"));

  const questionBody = fnBody("create_question");
  assert(questionBody.includes("difficulty, created_by_profile_id)"));
  assert(questionBody.includes("#variable_conflict use_column"));
  assert(bankBody.includes("#variable_conflict use_column"));
});

test("create_question_bank and create_question keep every pre-existing validation guard - pure additive change, not a rewrite", () => {
  const bankBody = fnBody("create_question_bank");
  assert(bankBody.includes("EXAMINATION_QUESTION_BANK_INVALID_SUBJECT"));
  assert(bankBody.includes("has_question_bank_scope"));
  assert(bankBody.includes("EXAMINATION_QUESTION_BANK_DUPLICATE_NAME"));

  const questionBody = fnBody("create_question");
  assert(questionBody.includes("EXAMINATION_QUESTION_INVALID_TYPE"));
  assert(questionBody.includes("EXAMINATION_QUESTION_TOO_MANY_OPTIONS"));
  assert(questionBody.includes("EXAMINATION_QUESTION_INVALID_ANSWER"));
});

// ---------------------------------------------------------------------------
// TypeScript layer
// ---------------------------------------------------------------------------

test("assessment-list-query.ts joins user_profiles(display_name) and exposes createdByDisplayName", () => {
  const query = read("src/features/examinations/assessment-list-query.ts");
  assert(query.includes("createdByDisplayName: string | null;"));
  assert(query.includes("user_profiles(display_name)"));
  assert(
    query.includes(
      "createdByDisplayName: row.user_profiles?.display_name ?? null,",
    ),
  );
});

test("question-bank-list-query.ts and question-list-query.ts both expose createdByProfileId/createdByDisplayName", () => {
  const bankQuery = read(
    "src/features/examinations/question-bank-list-query.ts",
  );
  assert(bankQuery.includes("createdByProfileId: string | null;"));
  assert(bankQuery.includes("createdByDisplayName: string | null;"));
  assert(bankQuery.includes("created_by_profile_id, subjects(name)"));
  assert(
    bankQuery.includes(
      "createdByDisplayName: row.user_profiles?.display_name ?? null,",
    ),
  );

  const questionQuery = read(
    "src/features/examinations/question-list-query.ts",
  );
  assert(questionQuery.includes("createdByProfileId: string | null;"));
  assert(questionQuery.includes("createdByDisplayName: string | null;"));
  assert(
    questionQuery.includes(
      "updated_at, created_by_profile_id, user_profiles(display_name)",
    ),
  );
});

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------

test("the Assessments table has a 'Created by' column showing createdByDisplayName", () => {
  const workspace = read(
    "src/features/examinations/components/assessment-workspace.tsx",
  );
  assert(workspace.includes("<TableHead>Created by</TableHead>"));
  assert(workspace.includes('{assessment.createdByDisplayName ?? "—"}'));
});

test("the Question Banks table has a 'Created by' column showing createdByDisplayName", () => {
  const workspace = read(
    "src/features/examinations/components/question-bank-workspace.tsx",
  );
  assert(workspace.includes("<TableHead>Created by</TableHead>"));
  assert(workspace.includes('{bank.createdByDisplayName ?? "—"}'));
});

test("the question editor sheet shows 'Created by' under each question's prompt", () => {
  const sheet = read(
    "src/features/examinations/components/question-editor-sheet.tsx",
  );
  assert(sheet.includes("Created by"));
  assert(sheet.includes('{question.createdByDisplayName ?? "—"}'));
});
