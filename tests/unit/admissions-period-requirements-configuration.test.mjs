import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";

function read(path) {
  return readFileSync(path, "utf8");
}

const migration = read(
  "supabase/migrations/000044_period_admissions_requirements.sql",
);
const pgTap = read("supabase/tests/admissions_period_requirements.sql");
const queries = read("src/features/admissions/queries.ts");
const actions = read("src/features/admissions/actions.ts");
const schemas = read("src/features/admissions/schemas.ts");
const requirementsPage = read(
  "src/app/(tenant)/[tenantSlug]/admissions/requirements/page.tsx",
);
const periodsWorkspace = read(
  "src/features/admissions/components/admission-periods-workspace.tsx",
);
const list = read(
  "src/features/admissions/components/admissions-requirements-list.tsx",
);
const createDialog = read(
  "src/features/admissions/components/admissions-requirement-create-dialog.tsx",
);
const editDialog = read(
  "src/features/admissions/components/admissions-requirement-edit-dialog.tsx",
);
const archiveDialog = read(
  "src/features/admissions/components/admissions-requirement-archive-dialog.tsx",
);
const publicQueries = read("src/features/admissions/public-portal-queries.ts");

test("migration makes admissions requirements period-scoped without direct writes", () => {
  for (const token of [
    "alter table public.admissions_requirements",
    "admission_period_id uuid",
    "references public.admission_periods(id)",
    "uidx_admissions_requirements_tenant_period_field_key",
    "where kind = 'field' and status = 'active'",
    "validate_admissions_requirement_period_tenant",
    "admissions_requirements_period_tenant_guard",
    "Backfill existing tenant-global requirements",
    "Current Admissions",
    "copy_admissions_requirements_to_period",
    "initialize_admissions_period_requirements",
  ]) {
    assert.ok(migration.includes(token), `missing migration token: ${token}`);
  }

  assert.ok(
    !/create policy .*admissions_requirements.*for (insert|update|delete)/i.test(
      migration,
    ),
    "period-scoped requirements must still avoid direct insert/update/delete policies",
  );
});

test("period-aware RPCs validate tenant, period, module, permission, and audit lineage", () => {
  for (const token of [
    "resolve_admissions_requirement_actor",
    "p_admission_period_id",
    "ADMISSIONS_REQUIREMENTS_PERIOD_REQUIRED",
    "ADMISSIONS_REQUIREMENTS_PERIOD_NOT_FOUND",
    "ADMISSIONS_REQUIREMENTS_PERIOD_ARCHIVED",
    "ADMISSIONS_REQUIREMENTS_COPY_SOURCE_NOT_FOUND",
    "ADMISSIONS_REQUIREMENTS_ALREADY_INITIALIZED",
    "requirementsInitializedAt",
    "requirementsInitializationMode",
    "requirementsCopiedCount",
    "v_count = 0",
    "admissionPeriodId",
    "admission_period_id",
    "'admissions_requirements.copied'",
    "'admissions_requirements.initialized'",
    "previous_values",
    "new_values",
  ]) {
    assert.ok(migration.includes(token), `missing RPC/audit token: ${token}`);
  }
});

test("schemas actions and queries require a selected admission period", () => {
  for (const token of [
    "admissionPeriodId",
    "copyAdmissionsRequirementsSchema",
    "initializeAdmissionsRequirementsSchema",
  ]) {
    assert.ok(schemas.includes(token), `missing schema token: ${token}`);
  }

  for (const token of [
    "admissionPeriodId",
    "copy_admissions_requirements_to_period",
    "initialize_admissions_period_requirements",
    "periodRequirementsPath",
    "revalidatePath(admissionsPath",
    "ADMISSIONS_REQUIREMENTS_PERIOD_NOT_FOUND",
  ]) {
    assert.ok(actions.includes(token), `missing actions token: ${token}`);
  }

  for (const token of [
    "admissionPeriodId",
    '.eq("admission_period_id", input.admissionPeriodId)',
    "listAdmissionRequirementPeriodOptions",
    "getPublicAdmissionPeriodRequirements",
    "selectedPeriod",
    "availableSourcePeriods",
    "PERIOD_SELECTION_PRIORITY",
    "invalidRequestedPeriod",
    "requirementsInitialized",
  ]) {
    assert.ok(queries.includes(token), `missing queries token: ${token}`);
  }
});

test("requirements UI is oriented around the selected admission period", () => {
  const sources = `${requirementsPage}\n${periodsWorkspace}\n${list}\n${createDialog}\n${editDialog}\n${archiveDialog}`;
  for (const token of [
    "searchParams",
    "period",
    "selectedPeriod",
    "Configure requirements",
    "Copy from previous period",
    "Start blank",
    "Public link preview",
    "no longer valid",
    "initialized with no extra requirements",
    "This change affects only",
    "admissionPeriodId",
  ]) {
    assert.ok(sources.includes(token), `missing UI token: ${token}`);
  }
});

test("public portal keeps legacy tenant route working and exposes period-scoped seam", () => {
  for (const token of [
    "resolvePublicAdmissionsPortal",
    "resolvePublicAdmissionPeriodPortal",
    "isPeriodAccepting",
    '.eq("status", "open")',
    "current-admissions",
    "getPublicAdmissionPeriodRequirements",
    "admissionPeriodId",
  ]) {
    assert.ok(
      publicQueries.includes(token),
      `missing public seam token: ${token}`,
    );
  }
});

test("pgTAP covers period requirements behavior", () => {
  for (const token of [
    "select plan(",
    "admission_period_id column exists",
    "field requirements are unique per period",
    "copy creates independent rows",
    "editing one period does not mutate another period",
    "archived period blocks requirement mutations",
    "requirement audit includes admission period lineage",
    "archived_at",
  ]) {
    assert.ok(pgTap.includes(token), `missing pgTAP token: ${token}`);
  }
});
