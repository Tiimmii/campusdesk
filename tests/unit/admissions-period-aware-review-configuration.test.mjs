import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

test("Story 9.4 replaces the review projection with period-aware lineage", () => {
  const migration = read(
    "supabase/migrations/000048_period_aware_admissions_review.sql",
  );

  for (const token of [
    "create or replace view public.admissions_application_completeness",
    "with (security_invoker = true)",
    "admission_period_id",
    "requirement.admission_period_id = effective_period.admission_period_id",
    "answer.admission_period_id = effective_period.admission_period_id",
    "source_metadata->>'route' = '/api/public-admissions'",
    "grant select on public.admissions_application_completeness to authenticated",
  ]) {
    assert(migration.includes(token), `missing migration token: ${token}`);
  }
});

test("Story 9.4 carries selected period through URLs, list queries, and review UI", () => {
  const filters = read("src/features/admissions/application-filters.ts");
  const listQuery = read("src/features/admissions/application-list-query.ts");
  const page = read(
    "src/app/(tenant)/[tenantSlug]/admissions/applications/page.tsx",
  );
  const table = read(
    "src/features/admissions/components/admissions-applications-table.tsx",
  );
  const periods = read(
    "src/features/admissions/components/admission-periods-workspace.tsx",
  );

  assert(filters.includes("periodId"));
  assert(filters.includes('value("period")'));
  assert(listQuery.includes('.eq("admission_period_id", admissionPeriodId)'));
  assert(periods.includes("selectAdmissionPeriod"));
  for (const token of [
    "listAdmissionPeriods",
    "selectedPeriod",
    "readOnly",
    "applicantCount",
  ]) {
    assert(page.includes(token) || table.includes(token), `missing ${token}`);
  }
  assert(
    periods.includes("/admissions/applications?period=${selectedPeriod.id}"),
  );
});

test("Story 9.4 validates period lineage for detail and decision mutations", () => {
  const detail = read("src/features/admissions/application-detail-query.ts");
  const actions = read("src/features/admissions/application-review-actions.ts");
  const migration = read(
    "supabase/migrations/000048_period_aware_admissions_review.sql",
  );

  for (const source of [detail, actions]) {
    assert(source.includes("admissionPeriodId"));
    assert(source.includes("admission_period_id"));
  }
  assert(actions.includes("ADMISSION_PERIOD_READ_ONLY"));
  assert(actions.includes("p_admission_period_id"));
  assert(migration.includes("ADMISSIONS_BULK_DECISION_PERIOD_MISMATCH"));
  assert(migration.includes("ADMISSION_PERIOD_READ_ONLY"));
});

test("Story 9.4 makes historical review controls explicitly read-only", () => {
  const table = read(
    "src/features/admissions/components/admissions-applications-table.tsx",
  );
  const detail = read(
    "src/features/admissions/components/application-review-detail-sheet.tsx",
  );

  assert(table.includes("Closed historical review"));
  assert(table.includes("Archived historical record"));
  assert(detail.includes("periodReadOnly"));
  assert(detail.includes("Historical admission periods are read-only"));
});
