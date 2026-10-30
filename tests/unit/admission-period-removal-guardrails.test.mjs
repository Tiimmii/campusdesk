import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

test("Story 9.6 migration adds a safe, audited destructive-removal RPC", () => {
  const migration = read(
    "supabase/migrations/000050_admission_period_removal_guardrails.sql",
  );

  for (const token of [
    "create or replace function public.admission_period_removal_impact",
    "create or replace function public.delete_admission_period",
    "security definer",
    "for update",
    "ADMISSION_PERIOD_NOT_FOUND",
    "ADMISSION_PERIOD_STALE",
    "ADMISSION_PERIOD_CONFIRMATION_MISMATCH",
    "delete from public.admission_periods",
    "'admission_period.deleted'",
    "insert into public.audit_events",
    "grant execute on function public.delete_admission_period",
  ]) {
    assert(migration.includes(token), `missing migration token: ${token}`);
  }
});

test("Story 9.6 gates admission_period_removal_impact through the actor-authorization check", () => {
  // admission_period_removal_impact is security definer, which bypasses RLS
  // entirely. Without its own resolve_admission_period_actor call, any
  // authenticated user of any tenant could pass an arbitrary tenant/period
  // ID pair and read another school's related-record counts. Assert the
  // function's own definition block (not just anywhere in the file) calls
  // the shared authorization helper before returning any counts.
  const migration = read(
    "supabase/migrations/000050_admission_period_removal_guardrails.sql",
  );
  const start = migration.indexOf(
    "create or replace function public.admission_period_removal_impact",
  );
  const end = migration.indexOf(
    "create or replace function public.delete_admission_period",
  );
  assert(start !== -1 && end !== -1 && start < end);
  const impactFunctionBody = migration.slice(start, end);
  assert(
    impactFunctionBody.includes(
      "resolve_admission_period_actor(p_tenant_id, p_tenant_slug)",
    ),
    "admission_period_removal_impact must call resolve_admission_period_actor before counting related records",
  );
  assert(
    impactFunctionBody.includes("p_tenant_slug text"),
    "admission_period_removal_impact must accept p_tenant_slug to authorize with",
  );
});

test("Story 9.6 keeps raw delete revoked and gates on impact before deleting", () => {
  const migration = read(
    "supabase/migrations/000050_admission_period_removal_guardrails.sql",
  );
  const baseMigration = read(
    "supabase/migrations/000043_admission_periods.sql",
  );

  assert(
    baseMigration.includes(
      "revoke insert, update, delete on public.admission_periods from authenticated",
    ),
    "raw delete on admission_periods must stay revoked from authenticated",
  );
  assert(
    !migration.includes("grant delete on public.admission_periods"),
    "this migration must not re-grant raw delete",
  );
  assert(
    migration.includes(
      "p_confirmation_title is null or p_confirmation_title <> v_existing.title",
    ),
  );
});

test("Story 9.6 adds a client-safe impact-preview query, not a server-only one", () => {
  const impactQuery = read(
    "src/features/admissions/period-removal-impact-query.ts",
  );
  const periodQueries = read("src/features/admissions/period-queries.ts");

  assert(
    !impactQuery.includes('import "server-only"'),
    "the removal-impact query must be client-safe since the dialog fetches it client-side",
  );
  for (const token of [
    "fetchAdmissionPeriodRemovalImpact",
    "admissionPeriodRemovalImpactTotal",
    "admission_period_removal_impact",
  ]) {
    assert(impactQuery.includes(token), `missing impact-query token: ${token}`);
  }
  assert(
    !periodQueries.includes("RemovalImpact"),
    "the removal-impact read must not live in the server-only period-queries.ts module",
  );
});

test("Story 9.6 wires the delete Server Action with server-side confirmation re-check", () => {
  const schemas = read("src/features/admissions/period-schemas.ts");
  const actions = read("src/features/admissions/period-actions.ts");

  assert(schemas.includes("deleteAdmissionPeriodSchema"));
  assert(schemas.includes("confirm-admission-period-delete"));
  assert(schemas.includes("confirmationTitle"));

  for (const token of [
    "export async function deleteAdmissionPeriod",
    "delete_admission_period",
    "fetchAdmissionPeriodRemovalImpact",
    "admissionPeriodRemovalImpactTotal(impact) > 0",
    "ADMISSION_PERIOD_CONFIRMATION_MISMATCH",
  ]) {
    assert(actions.includes(token), `missing action token: ${token}`);
  }
});

test("Story 9.6 scales confirmation friction with impact in the delete dialog", () => {
  const dialog = read(
    "src/features/admissions/components/admission-period-delete-dialog.tsx",
  );

  for (const token of [
    "requiresTypedConfirmation",
    "confirm-admission-period-delete",
    "Type the period&apos;s exact title to confirm",
    "fetchAdmissionPeriodRemovalImpact",
  ]) {
    assert(dialog.includes(token), `missing dialog token: ${token}`);
  }
});

test("Story 9.6 wires delete into the workspace and updates the stale archive-dialog copy", () => {
  const workspace = read(
    "src/features/admissions/components/admission-periods-workspace.tsx",
  );
  const archiveDialog = read(
    "src/features/admissions/components/admission-period-archive-dialog.tsx",
  );

  assert(workspace.includes("AdmissionPeriodDeleteDialog"));
  assert(workspace.includes("setDeleteTarget"));
  assert(
    !archiveDialog.includes("Story 9.6 will add"),
    "the archive dialog's forward-reference to this story should be updated now that it exists",
  );
});
