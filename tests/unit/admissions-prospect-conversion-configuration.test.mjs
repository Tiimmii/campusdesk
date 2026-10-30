import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("conversion migration provides atomic lineage, permissions, and terminal guards", async () => {
  const sql = await read(
    "supabase/migrations/000041_admissions_prospect_conversion.sql",
  );
  for (const token of [
    "create table public.admissions_conversions",
    "admissions.conversion.manage",
    "convert_admissions_prospect",
    "admissions.prospect_converted",
    "records.student.created_from_prospect",
    "already_converted",
    "guard_converted_prospect_guardian",
    "has_student_scope",
    "source_metadata->>'route' = '/api/public-admissions'",
  ])
    assert.match(sql, new RegExp(token.replaceAll(".", "\\.")));
});

test("conversion is wired through a dedicated action and critical panel", async () => {
  const [schema, action, panel, detail, constants] = await Promise.all([
    read("src/features/admissions/conversion-schema.ts"),
    read("src/features/admissions/conversion-action.ts"),
    read("src/features/admissions/components/prospect-conversion-dialog.tsx"),
    read(
      "src/features/admissions/components/application-review-detail-sheet.tsx",
    ),
    read("src/features/records/prospect-constants.ts"),
  ]);
  assert.match(schema, /confirm-prospect-conversion/);
  assert.match(action, /convert_admissions_prospect/);
  assert.match(action, /deliverStudentInvitation/);
  assert.match(action, /already_converted/);
  assert.ok(
    action.indexOf('rpc("convert_admissions_prospect"') <
      action.indexOf("await deliverStudentInvitation"),
    "the durable conversion runs before invitation delivery",
  );
  assert.match(panel, /Resulting student record/);
  assert.match(panel, /Audit consequence/);
  assert.match(panel, /Conversion blockers/);
  assert.match(panel, /accountRequirement === "required"/);
  assert.match(panel, /accountRequirement === "optional"/);
  assert.match(panel, /accounts are disabled for this school/);
  assert.match(panel, /disabled=\{blocked\}/);
  assert.match(panel, /setRequestAccount\(accountRequirement === "required"\)/);
  assert.match(detail, /ProspectConversionDialog/);
  assert.match(constants, /converted/);
});

test("conversion status stays terminal in filters and decision UI", async () => {
  const [filters, list, decision] = await Promise.all([
    read("src/features/admissions/application-filters.ts"),
    read("src/features/admissions/application-list-query.ts"),
    read("src/features/admissions/components/application-decision-form.tsx"),
  ]);
  assert.match(filters, /converted/);
  assert.match(list, /accepted,waitlisted,rejected,converted/);
  assert.match(decision, /status === "converted"/);
  assert.match(decision, /option.value !== "converted"/);
});

test("conversion preview fails closed and uses effective placement scope", async () => {
  const [query, detail] = await Promise.all([
    read("src/features/admissions/application-detail-query.ts"),
    read(
      "src/features/admissions/components/application-review-detail-sheet.tsx",
    ),
  ]);
  assert.match(query, /canConvert && conversionResult.error/);
  assert.match(query, /Placement choices could not be loaded/);
  assert.match(query, /scopeIds\(conversionScope, "academicLevelIds"\)/);
  assert.match(query, /core-first-name/);
  assert.match(query, /core-last-name/);
  assert.match(detail, /requiresDepartment/);
});
