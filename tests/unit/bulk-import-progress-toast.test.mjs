import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// User asked for a live-updating toast while a staff/student bulk import
// runs, instead of a static "Processing..." sentence shown once, then
// silence until the job finished. Nothing tracked progress between
// 'processing' and the terminal write before this (complete_staff_bulk_
// import_job/complete_student_bulk_import_job write final counts exactly
// once, at the very end - see 000023/000024). This adds a rows_processed
// column + a service_role-only idempotent RPC per domain
// (000103_bulk_import_row_progress.sql), written once per row inside the
// Inngest function's existing per-row step, and a client-side polling hook
// that drives one sonner toast through queued -> processing -> terminal.

test("migration 000103 adds rows_processed to both bulk-import tables and a service_role-only, idempotent (greatest()) progress RPC per domain", () => {
  const migration = read(
    "supabase/migrations/000103_bulk_import_row_progress.sql",
  );
  assert.match(
    migration,
    /alter table public\.staff_bulk_imports\s+add column rows_processed integer not null default 0;/,
  );
  assert.match(
    migration,
    /alter table public\.student_bulk_imports\s+add column rows_processed integer not null default 0;/,
  );
  assert.match(
    migration,
    /create or replace function public\.set_staff_bulk_import_progress/,
  );
  assert.match(
    migration,
    /create or replace function public\.set_student_bulk_import_progress/,
  );
  assert.match(
    migration,
    /set rows_processed = greatest\(rows_processed, p_rows_processed\)/g,
  );
  // service_role only - never authenticated/anon/public, matching
  // mark_staff_bulk_import_processing's identical established pattern.
  assert.match(
    migration,
    /revoke execute on function public\.set_staff_bulk_import_progress\(uuid, integer\)\s+from public, anon, authenticated;\s+grant execute on function public\.set_staff_bulk_import_progress\(uuid, integer\)\s+to service_role;/,
  );
  assert.match(
    migration,
    /revoke execute on function public\.set_student_bulk_import_progress\(uuid, integer\)\s+from public, anon, authenticated;\s+grant execute on function public\.set_student_bulk_import_progress\(uuid, integer\)\s+to service_role;/,
  );
});

test("migration 000103 also resets rows_processed to 0 inside both retry RPCs, so a retry's progress doesn't inherit a stale, never-decreasing count from the original run", () => {
  const migration = read(
    "supabase/migrations/000103_bulk_import_row_progress.sql",
  );
  assert.match(
    migration,
    /create or replace function public\.retry_staff_bulk_import_job/,
  );
  assert.match(
    migration,
    /create or replace function public\.retry_student_bulk_import_job/,
  );
  const resetCount = (
    migration.match(/set status = 'queued', rows_processed = 0/g) ?? []
  ).length;
  assert.equal(
    resetCount,
    2,
    "both retry RPCs must reset rows_processed alongside status",
  );
});

test("staff-bulk-import.ts writes progress inside its existing per-row step (no new Inngest step) using an absolute rowIndex + 1 value", () => {
  const content = read("src/lib/inngest/functions/staff-bulk-import.ts");
  assert.match(content, /set_staff_bulk_import_progress/);
  assert.match(content, /p_rows_processed: rowIndex \+ 1/);
});

test("student-bulk-import.ts writes progress via a small dedicated step after its per-row step (that callback has too many return points to safely inline)", () => {
  const content = read("src/lib/inngest/functions/student-bulk-import.ts");
  assert.match(content, /step\.run\(`progress-\$\{row\.rowNumber\}`/);
  assert.match(content, /set_student_bulk_import_progress/);
  assert.match(content, /p_rows_processed: rowIndex \+ 1/);
});

test("useBulkImportProgressToast polls the job row via the browser Supabase client (not a new Server Action, not Realtime - neither exists elsewhere in this codebase) and drives one toast by a shared id through queued/processing/terminal states", () => {
  const content = read(
    "src/features/records/use-bulk-import-progress-toast.ts",
  );
  assert.match(content, /^"use client";/);
  assert.match(content, /createBrowserSupabaseClient/);
  assert.match(content, /setInterval/);
  assert.match(content, /toast\.loading\(/);
  assert.match(content, /toast\.success\(/);
  assert.match(content, /toast\.error\(/);
  assert.match(content, /\{ id: toastId \}/);
  // A safety net against a runaway interval if a job never reaches a
  // terminal status - not an expected/typical duration.
  assert.match(content, /MAX_POLL_DURATION_MS/);
  // Interval must be cleared on unmount, not just on terminal status.
  assert.match(content, /clearInterval/);
  assert.match(content, /useEffect\(\(\) => \{\s*return \(\) => \{/);
});

test("both bulk-import forms wire the progress toast into their confirm handler instead of a one-shot toast.success after triggering the import", () => {
  for (const path of [
    "src/features/records/components/staff-bulk-import-form.tsx",
    "src/features/records/components/student-bulk-import-form.tsx",
  ]) {
    const content = read(path);
    assert.match(
      content,
      /import \{ useBulkImportProgressToast \} from "@\/features\/records\/use-bulk-import-progress-toast";/,
      `${path} must import the shared hook`,
    );
    assert.match(
      content,
      /startProgressToast\(result\.data\.id\)/,
      `${path} must start the progress toast with the new job's id`,
    );
  }
});

test("both bulk-import job cards wire the progress toast into their retry-confirm handler too, not just the initial import", () => {
  for (const path of [
    "src/features/records/components/staff-bulk-import-job-card.tsx",
    "src/features/records/components/student-bulk-import-job-card.tsx",
  ]) {
    const content = read(path);
    assert.match(
      content,
      /import \{ useBulkImportProgressToast \} from "@\/features\/records\/use-bulk-import-progress-toast";/,
      `${path} must import the shared hook`,
    );
    assert.match(
      content,
      /startProgressToast\(result\.data\.id\)/,
      `${path} must start the progress toast on retry too`,
    );
  }
});
