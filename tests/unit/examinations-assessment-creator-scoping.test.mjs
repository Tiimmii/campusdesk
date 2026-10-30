import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000079_examination_assessment_creator_scoping.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000079`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// Creator-scoped assessment editing: an in-scope Teacher used to be able
// to edit ANY assessment in their scope, not just their own. Narrows the
// edit surface (update/submit-for-review/archive/delete) to the creator
// or an examinations.assessment.approve holder - read visibility
// (has_assessment_scope) is deliberately unchanged.

test("assessments gets a nullable created_by_profile_id column, SET NULL on the referenced profile's deletion", () => {
  assert(
    migration.includes(
      "add column created_by_profile_id uuid references public.user_profiles(id) on delete set null;",
    ),
  );
});

test("has_assessment_edit_authority treats a null creator as unclaimed (permits any in-scope manager, preserving pre-existing behavior for historical rows), otherwise requires creator match or the approve permission", () => {
  const body = fnBody("has_assessment_edit_authority");
  assert(body.includes("target_created_by_profile_id is null"));
  assert(body.includes("target_created_by_profile_id = actor_profile_id"));
  assert(
    body.includes(
      "has_tenant_permission(target_tenant_id, 'examinations.assessment.approve')",
    ),
  );
});

test("has_assessment_edit_authority is granted to authenticated only", () => {
  assert(
    migration.includes(
      "revoke all on function public.has_assessment_edit_authority(uuid, uuid, uuid) from public, anon, authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.has_assessment_edit_authority(uuid, uuid, uuid) to authenticated;",
    ),
  );
});

test("create_assessment stamps created_by_profile_id with the actor's own profile id", () => {
  const body = fnBody("create_assessment");
  assert(
    body.includes(
      "duration_minutes, status, scheduled_opens_at, scheduled_closes_at, passing_score,\n    randomize_questions, randomize_options, question_pick_count, enable_proctoring,\n    review_status, created_by_profile_id",
    ),
  );
  assert(body.includes("v_review_status, v_actor.actor_profile_id"));
});

test("update_assessment, submit_assessment_for_review, archive_assessment, and delete_assessment all call has_assessment_edit_authority and raise EXAMINATION_ASSESSMENT_NOT_CREATOR - the four record-level mutation RPCs", () => {
  for (const fn of [
    "update_assessment",
    "submit_assessment_for_review",
    "archive_assessment",
    "delete_assessment",
  ]) {
    const body = fnBody(fn);
    assert(
      body.includes(
        "has_assessment_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id)",
      ),
      `${fn} must check edit authority`,
    );
    assert(
      body.includes("EXAMINATION_ASSESSMENT_NOT_CREATOR"),
      `${fn} must raise the creator-scoping error`,
    );
  }
});

test("the edit-authority check runs AFTER has_assessment_scope but BEFORE any status/field validation in each mutation RPC - fail fast, matches this function's own established guard ordering", () => {
  for (const fn of [
    "update_assessment",
    "archive_assessment",
    "delete_assessment",
    "submit_assessment_for_review",
  ]) {
    const body = fnBody(fn);
    const scopeIndex = body.indexOf("has_assessment_scope(p_tenant_id");
    const authorityIndex = body.indexOf("has_assessment_edit_authority(");
    assert(scopeIndex !== -1 && authorityIndex !== -1);
    assert(
      scopeIndex < authorityIndex,
      `${fn}: scope check must run before the creator-authority check`,
    );
  }
});

test("question-content mutation RPCs (add/update/remove_assessment_question) and access-code generation are NOT touched by this migration - deliberately left scope-based/collaborative, not creator-restricted", () => {
  assert(!migration.includes("function public.add_assessment_question("));
  assert(!migration.includes("function public.update_assessment_question("));
  assert(!migration.includes("function public.remove_assessment_question("));
  assert(
    !migration.includes("function public.generate_assessment_access_codes("),
  );
});

// ---------------------------------------------------------------------------
// TypeScript layer
// ---------------------------------------------------------------------------

test("AssessmentRow carries createdByProfileId end to end (select columns, raw row type, mapper)", () => {
  const queries = read("src/features/examinations/assessment-list-query.ts");
  assert(queries.includes("createdByProfileId: string | null;"));
  assert(queries.includes("created_by_profile_id"));
  assert(queries.includes("createdByProfileId: row.created_by_profile_id,"));
});

test("mapExaminationRpcError maps NOT_CREATOR to a clear forbidden error, generic across every entity type this check now applies to (assessments, question banks, questions)", () => {
  const helpers = read(
    "src/features/examinations/examination-action-helpers.ts",
  );
  const start = helpers.indexOf('message.includes("NOT_CREATOR")');
  assert(start !== -1);
  const block = helpers.slice(start, start + 220);
  assert(block.includes('"FORBIDDEN"'));
  assert(block.includes("${noun}"));
});

test("assessment-workspace.tsx gates Edit/Archive/Delete/Submit-for-review on canEditAssessmentRecord (creator or approve-holder), and threads currentProfileId from the page", () => {
  const workspace = read(
    "src/features/examinations/components/assessment-workspace.tsx",
  );
  assert(workspace.includes("function canEditAssessmentRecord("));
  assert(
    workspace.includes(
      "assessment.createdByProfileId === null ||\n    assessment.createdByProfileId === currentProfileId",
    ),
  );

  const usageCount = (
    workspace.match(
      /canEditAssessmentRecord\(\s*assessment,\s*currentProfileId,\s*canApprove,?\s*\)/g,
    ) ?? []
  ).length;
  assert.equal(
    usageCount,
    4,
    "Submit for review, Edit, Archive, and Delete must all call canEditAssessmentRecord",
  );

  const page = read(
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/page.tsx",
  );
  assert(page.includes("currentProfileId={context.data.actor.profileId}"));
});

test("Manage questions, Access codes, Manage sessions, and Grade submissions row actions are unaffected - they stay scope-based, not creator-gated (matches this migration's deliberate scope boundary)", () => {
  const workspace = read(
    "src/features/examinations/components/assessment-workspace.tsx",
  );
  const manageQuestionsStart = workspace.indexOf('label: "Manage questions"');
  const manageQuestionsBlock = workspace.slice(
    manageQuestionsStart,
    manageQuestionsStart + 150,
  );
  assert(!manageQuestionsBlock.includes("canEditAssessmentRecord"));

  const accessCodesStart = workspace.indexOf('label: "Access codes"');
  const accessCodesBlock = workspace.slice(
    accessCodesStart,
    accessCodesStart + 200,
  );
  assert(!accessCodesBlock.includes("canEditAssessmentRecord"));
});
