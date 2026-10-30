import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

test("Story 5.3 exposes a secure completeness view", () => {
  const migration = read(
    "supabase/migrations/000039_admissions_application_review.sql",
  );
  for (const token of [
    "create view public.admissions_application_completeness",
    "with (security_invoker = true)",
    "missing_required_count",
    "required_count",
    "answered_required_count",
    "grant select on public.admissions_application_completeness to authenticated",
    "admissions_requirements_select_application_review",
    "source_metadata->>'route' = '/api/public-admissions'",
  ])
    assert(migration.toLowerCase().includes(token), `missing ${token}`);
});

test("Story 5.3 application workspace covers every acceptance filter and detail", () => {
  const sources = [
    "src/features/admissions/application-filters.ts",
    "src/features/admissions/application-list-query.ts",
    "src/features/admissions/application-detail-query.ts",
    "src/features/admissions/application-review-actions.ts",
    "src/features/admissions/components/admissions-applications-table.tsx",
    "src/features/admissions/components/application-review-detail-sheet.tsx",
    "src/app/(tenant)/[tenantSlug]/admissions/applications/page.tsx",
  ]
    .map(read)
    .join("\n");
  for (const token of [
    "missingFields",
    "eligibility",
    "assessmentState",
    "decisionState",
    "admissions_application_answers",
    "audit_events",
    "updateApplicationDecision",
    "bulkUpdateApplicationDecisions",
    "createSignedUrl",
    "recordsModuleActive",
    "admissionsModuleActive",
  ])
    assert(sources.includes(token), `missing ${token}`);
});

test("assessment state exposes Story 5.4 workflow filters", () => {
  const table = read(
    "src/features/admissions/components/admissions-applications-table.tsx",
  );
  for (const label of ["No assessment", "Scheduled", "Completed", "Cancelled"])
    assert(table.includes(label), `missing assessment filter: ${label}`);
});

test("review hardening keeps decisions narrow and async reads guarded", () => {
  const decision = read(
    "src/features/admissions/components/application-decision-form.tsx",
  );
  const detail = read(
    "src/features/admissions/components/application-review-detail-sheet.tsx",
  );
  const hook = read(
    "src/features/admissions/components/use-application-list.ts",
  );
  assert(!decision.includes('name="firstName"'));
  assert(!decision.includes('name="email"'));
  assert(detail.includes("cancelled"));
  assert(detail.includes("previousValues"));
  assert(detail.includes("ApplicationDocumentLink"));
  assert(
    detail.includes("key={`${row.id}-${row.status}-${row.eligibilityStatus}`}"),
  );
  assert(hook.includes("Applications could not be loaded"));
  assert(hook.includes("window.clearTimeout"));
});

test("admissions applications table supports refreshed selection and bulk decisions", () => {
  const table = read(
    "src/features/admissions/components/admissions-applications-table.tsx",
  );
  const actions = read("src/features/admissions/application-review-actions.ts");
  const migration = read(
    "supabase/migrations/000042_admissions_bulk_decisions.sql",
  );
  for (const token of [
    "useBulkRowSelection",
    "BulkSelectionToolbar",
    "BulkActionConfirmDialog",
    "Select all eligible applications",
    "params.decisionState",
    "setSelected(refreshed)",
    "bulkUpdateApplicationDecisions",
    'row.status !== "converted"',
  ])
    assert(table.includes(token), `missing table token ${token}`);
  for (const token of [
    "bulkDecisionSchema",
    "isPublicAdmissionsApplication",
    "bulk_update_admissions_application_decisions",
    "/api/public-admissions",
    "Select only non-converted public admissions applications",
  ])
    assert(actions.includes(token), `missing action token ${token}`);
  for (const token of [
    "create or replace function public.bulk_update_admissions_application_decisions",
    "ADMISSIONS_BULK_DECISION_INVALID_SELECTION",
    "source_metadata->>'route' = '/api/public-admissions'",
    "public.update_prospect_record",
    "grant execute on function public.bulk_update_admissions_application_decisions",
  ])
    assert(migration.includes(token), `missing migration token ${token}`);
});
