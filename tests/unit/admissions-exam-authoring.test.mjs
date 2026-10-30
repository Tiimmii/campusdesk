import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000091_admissions_exam_authoring.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000091`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// Admissions <-> Examinations integration, Phase 1 (authoring only): real
// entrance exams for prospects. Deliberately NOT literal public.assessments
// rows - a new, admissions-owned schema, gated on BOTH the admissions and
// examinations modules being active. Content is reused from existing
// Examinations question banks via a narrow additional RLS policy, mirroring
// 000088's precedent exactly.

test("admissions_exams has no subject/academic_level/department scoping (prospects have no current placement) but does have every delivery-settings column assessments has", () => {
  const start = migration.indexOf("create table public.admissions_exams (");
  const end = migration.indexOf("\n);", start);
  const body = migration.slice(start, end);
  assert(!body.includes("subject_id"));
  assert(!body.includes("academic_level_id"));
  assert(!body.includes("department_id"));
  assert(!body.includes("review_status"));
  for (const column of [
    "duration_minutes",
    "passing_score",
    "randomize_questions",
    "randomize_options",
    "question_pick_count",
    "enable_proctoring",
    "reveal_results_immediately",
    "scheduled_opens_at",
    "scheduled_closes_at",
    "created_by_profile_id",
  ]) {
    assert(body.includes(column), `admissions_exams must have ${column}`);
  }
});

test("admissions_exam_questions mirrors assessment_questions' exact shape: FK to questions, sequence + points_override, unique on (exam, question) and (exam, sequence)", () => {
  const start = migration.indexOf(
    "create table public.admissions_exam_questions (",
  );
  const end = migration.indexOf("\n);", start);
  const body = migration.slice(start, end);
  assert(
    body.includes(
      "question_id uuid not null references public.questions(id) on delete restrict",
    ),
  );
  assert(body.includes("sequence integer not null check"));
  assert(body.includes("points_override numeric"));
  assert(
    body.includes(
      "admissions_exam_questions_exam_question_key unique (admissions_exam_id, question_id)",
    ),
  );
  assert(
    body.includes(
      "admissions_exam_questions_exam_sequence_key unique (admissions_exam_id, sequence)",
    ),
  );
});

test("admissions_exam_packages and admissions_exam_package_items exist as a pure grouping construct - package items reference admissions_exams, not a new session/identity concept", () => {
  assert(migration.includes("create table public.admissions_exam_packages ("));
  assert(
    migration.includes(
      "admission_period_id uuid references public.admission_periods(id)",
    ),
  );
  const itemsStart = migration.indexOf(
    "create table public.admissions_exam_package_items (",
  );
  const itemsEnd = migration.indexOf("\n);", itemsStart);
  const itemsBody = migration.slice(itemsStart, itemsEnd);
  assert(
    itemsBody.includes(
      "package_id uuid not null references public.admissions_exam_packages(id) on delete cascade",
    ),
  );
  assert(
    itemsBody.includes(
      "admissions_exam_id uuid not null references public.admissions_exams(id) on delete restrict",
    ),
  );
});

test("admissions.exam.manage is registered under the admissions module and granted to admissions_officer and school_administrator only", () => {
  assert(migration.includes("'admissions.exam.manage'::text code"));
  assert(
    migration.includes(
      "join public.modules module on module.slug = 'admissions'",
    ),
  );
  assert(
    migration.includes(
      "values ('school_administrator', true), ('admissions_officer', true)",
    ),
  );
});

test("question_banks/questions get a narrow additional SELECT policy for admissions.exam.manage holders, requiring BOTH admissions and examinations modules active - mirrors 000088's subjects_select_examinations_access shape exactly", () => {
  for (const policy of [
    "question_banks_select_admissions_exam_access",
    "questions_select_admissions_exam_access",
  ]) {
    const start = migration.indexOf(`create policy ${policy}`);
    assert(start !== -1, `${policy} must exist`);
    const end = migration.indexOf(");", start);
    const body = migration.slice(start, end);
    assert(body.includes("has_active_tenant_module(tenant_id, 'admissions')"));
    assert(
      body.includes("has_active_tenant_module(tenant_id, 'examinations')"),
    );
    assert(
      body.includes(
        "has_tenant_permission(tenant_id, 'admissions.exam.manage')",
      ),
    );
  }
});

test("resolve_admissions_exam_actor requires BOTH modules active (a single ADMISSIONS_EXAM_MODULE_DISABLED check covering either), raises ADMISSIONS_EXAM_FORBIDDEN on missing permission, and resolves audit module_id from the admissions module", () => {
  const body = fnBody("resolve_admissions_exam_actor");
  assert(
    body.includes(
      "not public.has_active_tenant_module(p_tenant_id, 'admissions')",
    ),
  );
  assert(
    body.includes(
      "not public.has_active_tenant_module(p_tenant_id, 'examinations')",
    ),
  );
  assert(body.includes("ADMISSIONS_EXAM_MODULE_DISABLED"));
  assert(body.includes("ADMISSIONS_EXAM_FORBIDDEN"));
  assert(body.includes("mo.slug = 'admissions'"));
});

test("create_admissions_exam validates title/duration/status/schedule-window/passing-score/question-pick-count and stamps created_by_profile_id - no subject/scope validation, no review-approval branch", () => {
  const body = fnBody("create_admissions_exam");
  assert(body.includes("ADMISSIONS_EXAM_TITLE_REQUIRED"));
  assert(body.includes("ADMISSIONS_EXAM_INVALID_DURATION"));
  assert(body.includes("ADMISSIONS_EXAM_INVALID_STATUS"));
  assert(body.includes("ADMISSIONS_EXAM_SCHEDULE_REQUIRED"));
  assert(body.includes("ADMISSIONS_EXAM_INVALID_SCHEDULE_WINDOW"));
  assert(body.includes("ADMISSIONS_EXAM_INVALID_PASSING_SCORE"));
  assert(body.includes("ADMISSIONS_EXAM_INVALID_QUESTION_PICK_COUNT"));
  assert(body.includes("v_actor.actor_profile_id"));
  assert(!body.includes("REVIEW_REQUIRED"));
  assert(!body.includes("has_assessment_scope"));
});

test("update_admissions_exam is only editable while draft/scheduled, and archive_admissions_exam guards already-archived - both use optimistic concurrency via expected_updated_at", () => {
  assert(
    fnBody("update_admissions_exam").includes("ADMISSIONS_EXAM_NOT_EDITABLE"),
  );
  assert(fnBody("update_admissions_exam").includes("ADMISSIONS_EXAM_STALE"));
  assert(
    fnBody("archive_admissions_exam").includes(
      "ADMISSIONS_EXAM_ALREADY_ARCHIVED",
    ),
  );
  assert(fnBody("archive_admissions_exam").includes("ADMISSIONS_EXAM_STALE"));
});

test("add_admissions_exam_questions checks has_question_bank_scope (reuses the existing scope system) but has no assessment-scope-mismatch check, since admissions_exams carries no scope fields to mismatch against", () => {
  const body = fnBody("add_admissions_exam_questions");
  assert(
    body.includes(
      "has_question_bank_scope(p_tenant_id, v_bank.academic_level_id, v_bank.department_id)",
    ),
  );
  assert(!body.includes("SCOPE_MISMATCH"));
  assert(body.includes("ADMISSIONS_EXAM_QUESTION_POINTS_REQUIRED"));
  assert(body.includes("ADMISSIONS_EXAM_NOT_EDITABLE"));
});

test("remove_admissions_exam_question does not yet reference session tables (they don't exist until Phase 2) - forward-fix note present", () => {
  const body = fnBody("remove_admissions_exam_question");
  assert(!body.includes("admissions_exam_session_answers"));
  assert(!body.includes("admissions_exam_session_questions"));
  assert(
    migration.includes("forward-fixed once those tables land"),
    "the migration header must flag this as an intentional, forward-fixed gap",
  );
});

test("package authoring RPCs exist: create/update/archive package, batch-add exams to a package, remove a single package item", () => {
  for (const fn of [
    "create_admissions_exam_package",
    "update_admissions_exam_package",
    "archive_admissions_exam_package",
    "add_admissions_exams_to_package",
    "remove_admissions_exam_from_package",
  ]) {
    assert(migration.includes(`function public.${fn}(`), `${fn} must exist`);
  }
  assert(
    fnBody("create_admissions_exam_package").includes(
      "ADMISSIONS_EXAM_PACKAGE_TITLE_REQUIRED",
    ),
  );
  assert(
    fnBody("add_admissions_exams_to_package").includes(
      "ADMISSIONS_EXAM_PACKAGE_ITEMS_REQUIRED",
    ),
  );
});

test("every new RPC's execute grant follows the established pattern: revoked from public/anon, granted to authenticated only", () => {
  const fns = [
    "create_admissions_exam(uuid, text, jsonb)",
    "update_admissions_exam(uuid, text, uuid, timestamptz, jsonb)",
    "archive_admissions_exam(uuid, text, uuid, timestamptz)",
    "add_admissions_exam_questions(uuid, text, jsonb)",
    "remove_admissions_exam_question(uuid, text, uuid, timestamptz)",
    "create_admissions_exam_package(uuid, text, jsonb)",
    "update_admissions_exam_package(uuid, text, uuid, timestamptz, jsonb)",
    "archive_admissions_exam_package(uuid, text, uuid, timestamptz)",
    "add_admissions_exams_to_package(uuid, text, jsonb)",
    "remove_admissions_exam_from_package(uuid, text, uuid)",
  ];
  for (const fn of fns) {
    assert(
      migration.includes(
        `revoke all on function public.${fn} from public, anon;`,
      ),
      `${fn} must be revoked from public/anon`,
    );
    assert(
      migration.includes(
        `grant execute on function public.${fn} to authenticated;`,
      ),
      `${fn} must be granted to authenticated`,
    );
  }
});
