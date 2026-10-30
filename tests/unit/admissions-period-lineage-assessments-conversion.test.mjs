import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

test("Story 9.5 migration adds first-class period lineage with backfill", () => {
  const migration = read(
    "supabase/migrations/000049_period_lineage_assessments_conversions.sql",
  );

  for (const token of [
    "alter table public.admissions_assessments",
    "alter table public.admissions_conversions",
    "add column if not exists admission_period_id uuid references public.admission_periods(id) on delete set null",
    "create index if not exists idx_admissions_assessments_tenant_period",
    "create index if not exists idx_admissions_conversions_tenant_period",
    "update public.admissions_assessments aa",
    "update public.admissions_conversions ac",
  ]) {
    assert(migration.includes(token), `missing migration token: ${token}`);
  }
});

test("Story 9.5 sets assessment lineage on creation only, never on update/cancel", () => {
  const migration = read(
    "supabase/migrations/000049_period_lineage_assessments_conversions.sql",
  );

  assert(
    migration.includes(
      "insert into public.admissions_assessments (\n      tenant_id, prospect_id, admission_period_id",
    ),
    "expected admission_period_id in the insert column list",
  );

  const updateStart = migration.indexOf(
    "update public.admissions_assessments\n    set academic_session_id",
  );
  assert(updateStart !== -1, "expected the assessment UPDATE statement");
  const updateEnd = migration.indexOf(
    "where admissions_assessments.id = p_id",
    updateStart,
  );
  const updateSetClause = migration.slice(updateStart, updateEnd);
  assert(
    !updateSetClause.includes("admission_period_id ="),
    "admission_period_id must not be reassigned by the update branch",
  );
});

test("Story 9.5 records conversion lineage without the misleading-audit-payload mistake", () => {
  const migration = read(
    "supabase/migrations/000049_period_lineage_assessments_conversions.sql",
  );

  for (const token of [
    "v_admission_period_id := coalesce(",
    "insert into public.admissions_conversions(\n    tenant_id, prospect_id, student_id, admission_period_id",
    "this RPC has never checked Admission Period status, and Story",
  ]) {
    assert(migration.includes(token), `missing migration token: ${token}`);
  }
});

test("Story 9.5 makes assessment_states genuinely period-scoped", () => {
  const migration = read(
    "supabase/migrations/000049_period_lineage_assessments_conversions.sql",
  );

  assert(!migration.includes("Story 9.5 adds assessment.admission_period_id"));
  for (const token of [
    "assessment.admission_period_id = effective_period.admission_period_id",
    "assessment.admission_period_id is null",
    "with (security_invoker = true)",
    "source_metadata->>'route' = '/api/public-admissions'",
    "grant select on public.admissions_application_completeness to authenticated",
  ]) {
    assert(migration.includes(token), `missing migration token: ${token}`);
  }
});

test("Story 9.5 adds a narrow, opt-in conversion carve-out to period mutability", () => {
  const mutability = read("src/features/admissions/period-mutability.ts");
  const conversion = read("src/features/admissions/conversion-action.ts");
  const assessments = read("src/features/admissions/assessment-actions.ts");

  for (const token of [
    "allowAcceptedProspectConversion",
    'prospect.status === "accepted"',
    "status,admission_period_id,source_metadata",
  ]) {
    assert(mutability.includes(token), `missing mutability token: ${token}`);
  }

  assert(
    conversion.includes("allowAcceptedProspectConversion: true"),
    "convertProspect must request the carve-out",
  );
  assert(
    !assessments.includes("allowAcceptedProspectConversion"),
    "assessment mutations must not use the conversion carve-out",
  );
});

test("Story 9.5 shows the conversion dialog for closed-period accepted applicants with distinct copy", () => {
  const detailSheet = read(
    "src/features/admissions/components/application-review-detail-sheet.tsx",
  );

  assert(
    detailSheet.includes("administrative completion"),
    "expected copy distinguishing administrative completion from new submissions",
  );
  assert(
    !detailSheet.includes(
      "Conversion is unavailable for historical admission periods.",
    ),
    "the old unconditional closed-period conversion block should be removed",
  );
});

test("Story 9.5 scopes the assessments detail query to the selected period with a legacy fallback", () => {
  const detailQuery = read(
    "src/features/admissions/application-detail-query.ts",
  );

  assert(
    detailQuery.includes(
      "admission_period_id.eq.${admissionPeriodId},admission_period_id.is.null",
    ),
    "expected the established legacy-fallback .or() pattern on the assessments query",
  );
});
