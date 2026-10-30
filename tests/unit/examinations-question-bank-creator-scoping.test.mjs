import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000089_question_bank_and_question_creator_scoping.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000089`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// User request: mirror creator-scoped assessment editing (000079) onto
// Question Banks and Questions. Confirmed directly: everyone can still
// VIEW every bank/question in scope (examinations.question_bank.read is
// untouched); a Teacher can only edit/archive/delete the ones they
// created; the override group is explicitly "HODs, ICT guys, and School
// Admin" - the union of examinations.assessment.approve (hod/school_
// administrator) and examinations.assessment_session.support (ict_
// administrator/school_administrator) - deliberately wider than
// assessments' own creator-scoping (HOD/School Admin only, no ICT).

test("has_question_bank_edit_authority checks creator-or-unclaimed OR either override permission - the union that adds up to HOD+ICT+School Admin, distinct from has_assessment_edit_authority's narrower HOD/School-Admin-only group", () => {
  const start = migration.indexOf(
    "create function public.has_question_bank_edit_authority(",
  );
  assert(start !== -1);
  const end = migration.indexOf("$$;", start);
  const body = migration.slice(start, end);
  assert(body.includes("target_created_by_profile_id is null"));
  assert(body.includes("target_created_by_profile_id = actor_profile_id"));
  assert(body.includes("'examinations.assessment.approve'"));
  assert(body.includes("'examinations.assessment_session.support'"));
  assert(body.includes("language sql"));
  assert(body.includes("stable"));
});

test("all six question_bank/question mutation RPCs (update/archive/delete x2) call has_question_bank_edit_authority right after their existing scope check, raising a distinct NOT_CREATOR code each", () => {
  const cases = [
    ["update_question_bank", "EXAMINATION_QUESTION_BANK_NOT_CREATOR"],
    ["archive_question_bank", "EXAMINATION_QUESTION_BANK_NOT_CREATOR"],
    ["delete_question_bank", "EXAMINATION_QUESTION_BANK_NOT_CREATOR"],
    ["update_question", "EXAMINATION_QUESTION_NOT_CREATOR"],
    ["archive_question", "EXAMINATION_QUESTION_NOT_CREATOR"],
    ["delete_question", "EXAMINATION_QUESTION_NOT_CREATOR"],
  ];
  for (const [fn, code] of cases) {
    const body = fnBody(fn);
    assert(
      body.includes(
        "has_question_bank_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id)",
      ),
      `${fn} must check has_question_bank_edit_authority against v_existing's own created_by_profile_id`,
    );
    assert(body.includes(code), `${fn} must raise ${code}`);
  }
});

test("create_question_bank/create_question themselves are untouched by this migration - only update/archive/delete needed the creator check, matching create_assessment's own precedent (creating is never creator-gated)", () => {
  assert(!migration.includes("function public.create_question_bank("));
  assert(!migration.includes("function public.create_question("));
});

test("every pre-existing guard on the six forward-fixed functions survives - scope checks, staleness checks, dependent-record guards, duplicate-name handling", () => {
  assert(fnBody("update_question_bank").includes("has_question_bank_scope"));
  assert(
    fnBody("update_question_bank").includes(
      "EXAMINATION_QUESTION_BANK_INVALID_SUBJECT",
    ),
  );
  assert(migration.includes("EXAMINATION_QUESTION_BANK_DUPLICATE_NAME"));
  assert(
    fnBody("delete_question_bank").includes(
      "EXAMINATION_QUESTION_BANK_HAS_ASSESSMENTS",
    ),
  );
  assert(
    fnBody("delete_question").includes("EXAMINATION_QUESTION_HAS_ASSESSMENTS"),
  );
  assert(
    fnBody("archive_question_bank").includes(
      "EXAMINATION_QUESTION_BANK_ALREADY_ARCHIVED",
    ),
  );
  assert(
    fnBody("archive_question").includes(
      "EXAMINATION_QUESTION_ALREADY_ARCHIVED",
    ),
  );
  for (const fn of [
    "update_question_bank",
    "archive_question_bank",
    "delete_question_bank",
    "update_question",
    "archive_question",
    "delete_question",
  ]) {
    assert(
      fnBody(fn).includes("#variable_conflict use_column"),
      `${fn} must keep the ambiguous-column pragma`,
    );
  }
});

// ---------------------------------------------------------------------------
// TypeScript layer
// ---------------------------------------------------------------------------

test("the error mapper's NOT_CREATOR message is generic (uses the noun param), not assessment-specific text, so it reads correctly for 'question bank'/'question' too", () => {
  const helpers = read(
    "src/features/examinations/examination-action-helpers.ts",
  );
  const start = helpers.indexOf('if (message.includes("NOT_CREATOR")) {');
  assert(start !== -1);
  const end = helpers.indexOf("\n  }", start);
  const body = helpers.slice(start, end);
  assert(body.includes("${noun}"));
  assert(!body.toLowerCase().includes("assessment"));
});

test("QuestionBankWorkspace and QuestionEditorSheet both compute canEditRecord per row/question via a canOverrideCreatorLock + currentProfileId prop pair, and gate Edit/Archive/Delete (not 'Manage questions'/viewing) on it", () => {
  const workspace = read(
    "src/features/examinations/components/question-bank-workspace.tsx",
  );
  assert(workspace.includes("function canEditQuestionBankRecord("));
  assert(workspace.includes("canOverrideCreatorLock: boolean;"));
  assert(workspace.includes("currentProfileId: string;"));
  assert(
    workspace.includes(
      "canManage &&\n                                canEditRecord",
    ),
  );
  assert(
    !workspace.includes(
      'label: "Manage questions",\n                              available:',
    ),
    "viewing questions must stay ungated by the creator lock",
  );

  const sheet = read(
    "src/features/examinations/components/question-editor-sheet.tsx",
  );
  assert(sheet.includes("function canEditQuestionRecord("));
  assert(sheet.includes("canOverrideCreatorLock: boolean;"));
  assert(sheet.includes("currentProfileId: string;"));
  assert(sheet.includes("available: canEditRecord"));
});

test("the question-banks page threads canOverrideCreatorLock as the OR of examinations.assessment.approve and examinations.assessment_session.support, plus the actor's own profile id", () => {
  const page = read(
    "src/app/(tenant)/[tenantSlug]/examinations/question-banks/page.tsx",
  );
  assert(page.includes('"examinations.assessment.approve"'));
  assert(page.includes('"examinations.assessment_session.support"'));
  assert(
    page.includes("canOverrideCreatorLock={canApprove || canSupportSessions}"),
  );
  assert(page.includes("currentProfileId={context.data.actor.profileId}"));
});
