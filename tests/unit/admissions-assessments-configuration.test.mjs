import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("assessment migration provides guarded persistence, RPCs, and audit", async () => {
  const sql = await read(
    "supabase/migrations/000040_admissions_assessments.sql",
  );
  for (const token of [
    "create table public.admissions_assessments",
    "create_admissions_assessment",
    "update_admissions_assessment",
    "records.prospect.manage",
    "admissions_assessment.created",
    "admissions_assessment.updated",
    "admissions_assessment.cancelled",
    "INVALID_ASSESSMENT_TRANSITION",
    "p_expected_updated_at",
    "'/api/public-admissions'",
  ])
    assert.match(sql, new RegExp(token.replaceAll(".", "\\.")));
});

test("application review replaces the assessment stub with real states", async () => {
  const [filters, query, table] = await Promise.all([
    read("src/features/admissions/application-filters.ts"),
    read("src/features/admissions/application-list-query.ts"),
    read(
      "src/features/admissions/components/admissions-applications-table.tsx",
    ),
  ]);
  assert.match(filters, /"none" \| "scheduled" \| "completed" \| "cancelled"/);
  assert.match(query, /assessment_states/);
  assert.match(query, /\.contains\("assessment_states"/);
  assert.doesNotMatch(table, /Story 5\.4/);
});

// User request (post-launch, once real online exams existed for both
// students and prospects): the manual "Assessments" block in the Admissions
// application review panel - schedule/score/cancel a C.A. or exam by hand -
// is no longer shown there. Confirmed with the user this is a UI-only
// removal: assessment-form.tsx/assessment-cancel-form.tsx/assessment-actions.ts
// and their own schema/RPC tests below are deliberately left intact and
// untouched, in case this manual-logging capability gets wired up somewhere
// else later. Only the review panel stopped rendering it.
test("application review panel no longer renders the manual Assessments block, but the manual-logging form/actions files are untouched", async () => {
  const [detail, form, actions] = await Promise.all([
    read(
      "src/features/admissions/components/application-review-detail-sheet.tsx",
    ),
    read("src/features/admissions/components/assessment-form.tsx"),
    read("src/features/admissions/assessment-actions.ts"),
  ]);
  assert.doesNotMatch(detail, /AssessmentForm/);
  assert.doesNotMatch(detail, /AssessmentCancelForm/);
  assert.doesNotMatch(detail, /Manually managed/);
  assert.doesNotMatch(detail, /examinationsModuleActive/);
  assert.match(form, /academicSessionId/);
  assert.match(form, /academicTermId/);
  assert.match(form, /academicLevelId/);
  assert.match(actions, /cancel_admissions_assessment/);
  assert.match(actions, /p_expected_updated_at/);
});

test("server action modules export async actions only", async () => {
  const [assessmentActions, conversionActions, actionStates] =
    await Promise.all([
      read("src/features/admissions/assessment-actions.ts"),
      read("src/features/admissions/conversion-action.ts"),
      read("src/features/admissions/action-states.ts"),
    ]);
  assert.doesNotMatch(assessmentActions, /export const initialAssessment/);
  assert.doesNotMatch(conversionActions, /export const initialConversion/);
  assert.match(actionStates, /export const initialAssessmentActionState/);
  assert.match(actionStates, /export const initialConversionActionState/);
});

test("assessment validation enforces durable outcome rules", async () => {
  const { saveAssessmentSchema } =
    await import("../../src/features/admissions/assessment-schemas.ts");
  const base = {
    tenantId: "b4100000-0000-4000-8000-000000000001",
    tenantSlug: "assessment-school",
    prospectId: "b4300000-0000-4000-8000-000000000001",
    title: "Entrance test",
    scheduledAt: "",
    status: "scheduled",
    score: "",
    maximumScore: "",
    outcomeReference: "",
    notes: "",
    academicSessionId: "",
    academicTermId: "",
    academicLevelId: "",
  };
  assert.equal(saveAssessmentSchema.safeParse(base).success, true);
  assert.equal(
    saveAssessmentSchema.safeParse({ ...base, status: "completed" }).success,
    false,
  );
  assert.equal(
    saveAssessmentSchema.safeParse({
      ...base,
      status: "completed",
      score: "80",
      maximumScore: "50",
    }).success,
    false,
  );
  assert.equal(
    saveAssessmentSchema.safeParse({
      ...base,
      status: "completed",
      outcomeReference: "Passed panel review",
    }).success,
    true,
  );
  assert.equal(
    saveAssessmentSchema.safeParse({ ...base, score: "   " }).success,
    true,
  );
  assert.equal(
    saveAssessmentSchema.safeParse({ ...base, score: "not-a-number" }).success,
    false,
  );
  assert.equal(
    saveAssessmentSchema.safeParse({
      ...base,
      scheduledAt: "2026-08-01T09:00",
    }).success,
    false,
  );
  assert.equal(
    saveAssessmentSchema.safeParse({
      ...base,
      academicTermId: "b4500000-0000-4000-8000-000000000001",
    }).success,
    false,
  );
  assert.equal(
    saveAssessmentSchema.safeParse({ ...base, status: "cancelled" }).success,
    false,
  );
});
