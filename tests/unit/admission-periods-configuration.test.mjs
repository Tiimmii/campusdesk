import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";

function read(path) {
  return readFileSync(path, "utf8");
}

const migration = read("supabase/migrations/000043_admission_periods.sql");
const pgTap = read("supabase/tests/admission_periods.sql");
const constants = read("src/features/admissions/period-constants.ts");
const schemas = read("src/features/admissions/period-schemas.ts");
const queries = read("src/features/admissions/period-queries.ts");
const actions = read("src/features/admissions/period-actions.ts");
const page = read("src/app/(tenant)/[tenantSlug]/admissions/page.tsx");
const workspace = read(
  "src/features/admissions/components/admission-periods-workspace.tsx",
);
const createDialog = read(
  "src/features/admissions/components/admission-period-create-dialog.tsx",
);
const editDialog = read(
  "src/features/admissions/components/admission-period-edit-dialog.tsx",
);
const archiveDialog = read(
  "src/features/admissions/components/admission-period-archive-dialog.tsx",
);

test("admission periods migration creates tenant-scoped RLS table and permissions", () => {
  for (const token of [
    "create table public.admission_periods",
    "tenant_id uuid not null references public.tenants",
    "status text not null default 'draft'",
    "opens_at timestamptz",
    "closes_at timestamptz",
    "configuration jsonb not null default '{}'::jsonb",
    "admission_periods_date_window_valid",
    "admission_periods_slug_route_safe",
    "uidx_admission_periods_tenant_slug_active",
    "alter table public.admission_periods enable row level security",
    "admission_periods_select_permitted",
    "'admissions.periods.read'",
    "'admissions.periods.manage'",
  ]) {
    assert.ok(migration.includes(token), `missing migration token: ${token}`);
  }

  assert.ok(
    !/create policy .*admission_periods.*for (insert|update|delete)/i.test(
      migration,
    ),
    "admission_periods must not expose direct insert/update/delete policies",
  );
});

test("admission periods migration provides audited RPC write boundaries", () => {
  for (const token of [
    "resolve_admission_period_actor",
    "create_admission_period",
    "update_admission_period",
    "archive_admission_period",
    "admission_period_accepting_state",
    "ADMISSION_PERIOD_DUPLICATE_SLUG",
    "ADMISSION_PERIOD_INVALID_DATES",
    "ADMISSION_PERIOD_INVALID_STATUS",
    "ADMISSION_PERIOD_NOT_FOUND",
    "ADMISSION_PERIOD_MODULE_DISABLED",
    "ADMISSION_PERIOD_FORBIDDEN",
    "'admission_period.created'",
    "'admission_period.updated'",
    "'admission_period.archived'",
  ]) {
    assert.ok(migration.includes(token), `missing RPC token: ${token}`);
  }

  assert.ok(
    migration.includes("insert into public.audit_events"),
    "period mutations must write audit events in the database transaction",
  );
});

test("admission periods migration backfills existing tenant-global admissions safely", () => {
  for (const token of [
    "Backfill one default period",
    "admissions_requirements",
    "source_metadata->>'route' = '/api/public-admissions'",
    "Current Admissions",
    "current-admissions",
    "on conflict (tenant_id, slug)",
  ]) {
    assert.ok(migration.includes(token), `missing backfill token: ${token}`);
  }
});

test("period constants and schemas model lifecycle, slug, dates, and confirmations", () => {
  for (const token of [
    "ADMISSION_PERIOD_STATUS_VALUES",
    "draft",
    "scheduled",
    "open",
    "closed",
    "archived",
    "ADMISSION_PERIOD_STATUS_LABELS",
    "deriveAdmissionPeriodAcceptingState",
    "Public applications open",
    "Public applications unavailable",
  ]) {
    assert.ok(constants.includes(token), `missing constants token: ${token}`);
  }

  for (const token of [
    "createAdmissionPeriodSchema",
    "updateAdmissionPeriodSchema",
    "archiveAdmissionPeriodSchema",
    "confirm-admission-period-create",
    "confirm-admission-period-update",
    "confirm-admission-period-archive",
    "slugField",
    "opensAt",
    "closesAt",
  ]) {
    assert.ok(schemas.includes(token), `missing schema token: ${token}`);
  }
});

test("period queries and actions use the expected server-safe boundaries", () => {
  for (const token of [
    '.from("admission_periods")',
    "admission_period_accepting_state",
    "publicLinkPreview",
    "applicantCount",
    "archiveAdmissionPeriod",
  ]) {
    assert.ok(queries.includes(token), `missing query token: ${token}`);
  }

  for (const token of [
    '"use server"',
    "admissions.periods.manage",
    "create_admission_period",
    "update_admission_period",
    "archive_admission_period",
    "revalidatePath(admissionsPath",
    "mapAdmissionPeriodRpcError",
  ]) {
    assert.ok(actions.includes(token), `missing action token: ${token}`);
  }

  assert.ok(
    !actions.includes('from("admission_periods").insert') &&
      !actions.includes('from("admission_periods").update') &&
      !actions.includes('from("admission_periods").delete'),
    "actions must call RPCs rather than direct table writes",
  );
});

test("admissions workspace is period-oriented and avoids casual hard deletion", () => {
  for (const token of [
    "Admission periods",
    "Create admission period",
    "Public link preview",
    "Application window",
    "Close/archive is the safe path",
    "Application requirements",
    "Applications review",
  ]) {
    assert.ok(
      `${page}\n${workspace}`.includes(token),
      `missing workspace copy: ${token}`,
    );
  }

  for (const source of [workspace, createDialog, editDialog, archiveDialog]) {
    assert.ok(
      !source.includes("deleteAdmissionPeriod") &&
        !source.includes("Delete admission period") &&
        !source.includes("delete this period and all applicants"),
      "Story 9.1 UI must not expose destructive hard-delete period actions",
    );
  }
});

test("pgTAP covers the admission periods behavior contract", () => {
  for (const token of [
    "admission_periods table exists",
    "authenticated has no direct insert/update/delete on admission_periods",
    "school administrator can create an audited admission period",
    "duplicate slug is rejected per tenant",
    "invalid date window is rejected",
    "accepting state is open inside its window",
    "closed period is not accepting applications",
    "archiving writes an audit event",
    "backfill creates a current admissions period",
  ]) {
    assert.ok(pgTap.includes(token), `missing pgTAP assertion: ${token}`);
  }
});
