import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000082_ambiguous_column_sweep_fix.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000082`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// A background research agent systematically audited every `returns
// table` plpgsql function across all 81 migration files for the
// ambiguous-column bug class (see 000078/000080's headers) after it
// recurred a fourth and fifth time. It found 13 more confirmed instances,
// each verified by hand (full body read, target column confirmed real,
// false positives like INSERT column lists / SET targets / qualified
// references / JSONB string-literal keys ruled out) before this fix was
// written. Most consequential: revoke_student_account_access and
// revoke_staff_account_access (this session's own identity-account-
// management feature) had never actually worked.

const FIXED_FUNCTIONS = [
  "update_admissions_requirement_row",
  "archive_admissions_requirement_row",
  "delete_admission_period",
  "delete_fee_category",
  "delete_payment_category",
  "delete_fee_structure",
  "delete_question_bank",
  "delete_question",
  "grade_assessment_session_answer",
  "publish_assessment_results",
  "revoke_student_account_access",
  "revoke_staff_account_access",
  "delete_assessment",
];

test("000082 adds #variable_conflict use_column to all 13 confirmed-broken functions", () => {
  for (const fn of FIXED_FUNCTIONS) {
    assert(
      fnBody(fn).includes("#variable_conflict use_column"),
      `${fn} must have the pragma`,
    );
  }
});

test("000082 is a same-signature, body-only fix for every function - no drop statements anywhere", () => {
  assert(!migration.includes("drop function"));
});

test("update_admissions_requirement_row/archive_admissions_requirement_row fixed are the LEGACY 4-arg/3-arg wrapper overloads (uuid, text, uuid, jsonb) / (uuid, text, uuid) - not the period-aware 5-arg/4-arg siblings, which already had the pragma and are untouched here", () => {
  assert(
    migration.includes(
      "create or replace function public.update_admissions_requirement_row(\n  p_tenant_id uuid,\n  p_tenant_slug text,\n  p_id uuid,\n  p_payload jsonb\n)",
    ),
  );
  const updateBody = fnBody("update_admissions_requirement_row");
  assert(
    updateBody.includes(
      "from public.update_admissions_requirement_row(\n    p_tenant_id,\n    p_tenant_slug,\n    v_period_id,\n    p_id,\n    p_payload\n  ) as updated;",
    ),
    "must still delegate to the period-aware 5-arg sibling, unchanged",
  );

  assert(
    migration.includes(
      "create or replace function public.archive_admissions_requirement_row(\n  p_tenant_id uuid,\n  p_tenant_slug text,\n  p_id uuid\n)",
    ),
  );
});

test("revoke_student_account_access and revoke_staff_account_access each had TWO ambiguous statements (user_profiles + memberships updates) - both fixed by the one pragma, and every other guard (self-forbidden, scope, tenant status) is untouched", () => {
  for (const fn of [
    "revoke_student_account_access",
    "revoke_staff_account_access",
  ]) {
    const body = fnBody(fn);
    assert(body.includes("set status = 'disabled'\n  where id ="));
    assert(body.includes("set status = 'revoked'\n  where id ="));
    assert(body.includes("ACCOUNT_MANAGEMENT_SELF_FORBIDDEN"));
    assert(
      body.includes("ACCOUNT_MANAGEMENT_SCOPE_DENIED") ||
        fn === "revoke_staff_account_access",
    );
    assert(
      !body.includes("deleted_at = now()"),
      `${fn} must still not set deleted_at - that regression check from 000073 must still hold`,
    );
  }
});

test("delete_assessment keeps its 000079 creator-authority check (has_assessment_edit_authority) alongside the new pragma - this fix must not silently drop that guard", () => {
  const body = fnBody("delete_assessment");
  assert(
    body.includes(
      "has_assessment_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id)",
    ),
  );
  assert(body.includes("EXAMINATION_ASSESSMENT_NOT_CREATOR"));
});

test("grade_assessment_session_answer and publish_assessment_results keep every pre-existing guard (session must be submitted/completed, scope check, grading-complete check) - pure pragma addition, no logic removed", () => {
  const gradeBody = fnBody("grade_assessment_session_answer");
  assert(gradeBody.includes("EXAMINATION_SESSION_NOT_SUBMITTED"));
  assert(gradeBody.includes("EXAMINATION_SCORE_OUT_OF_RANGE"));
  assert(gradeBody.includes("recompute_assessment_session_grading"));

  const publishBody = fnBody("publish_assessment_results");
  assert(publishBody.includes("EXAMINATION_ASSESSMENT_NOT_COMPLETED"));
  assert(publishBody.includes("EXAMINATION_GRADING_INCOMPLETE"));
  assert(publishBody.includes("EXAMINATION_NO_SUBMISSIONS_TO_PUBLISH"));
});

test("the three finance delete RPCs and the two examinations delete RPCs keep their pre-existing referential guards (fee-structure/assessment-question dependency checks) alongside the pragma", () => {
  assert(
    fnBody("delete_fee_category").includes(
      "FINANCE_FEE_CATEGORY_HAS_FEE_STRUCTURES",
    ),
  );
  assert(
    fnBody("delete_question_bank").includes(
      "EXAMINATION_QUESTION_BANK_HAS_ASSESSMENTS",
    ),
  );
  assert(
    fnBody("delete_question").includes("EXAMINATION_QUESTION_HAS_ASSESSMENTS"),
  );
});

// ---------------------------------------------------------------------------
// Systemic guard: whichever migration LAST redefines each of these 13
// functions (by filename-sorted order) must keep the pragma. Deliberately
// broader than earlier per-feature guards in this session - covers the
// whole sweep in one test so a future edit anywhere can't silently drop
// protection on any of them.
// ---------------------------------------------------------------------------

test("Systemic guard: whichever migration LAST redefines each of the 13 swept functions keeps #variable_conflict use_column", () => {
  const migrationsDir = "supabase/migrations";
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort();

  for (const fnName of FIXED_FUNCTIONS) {
    let latestFile = null;
    let latestBody = null;
    for (const file of files) {
      const content = read(`${migrationsDir}/${file}`);
      let searchFrom = 0;
      // Some functions (the two admissions-requirements wrappers) share a
      // name with a genuine overload in the same file - find the LAST
      // occurrence in the file, matching this session's other guards'
      // "last definition wins" reasoning, applied per-file too.
      let start = -1;
      while (true) {
        const idx = content.indexOf(`function public.${fnName}(`, searchFrom);
        if (idx === -1) break;
        start = idx;
        searchFrom = idx + 1;
      }
      if (start === -1) continue;
      const end = content.indexOf("\n$$;", start);
      latestFile = file;
      latestBody = content.slice(start, end);
    }

    assert(latestFile, `${fnName} must be defined somewhere`);
    assert(
      latestBody.includes("#variable_conflict use_column"),
      `${latestFile} (the current definition of ${fnName}) must keep the pragma`,
    );
  }
});
