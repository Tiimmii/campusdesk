import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

// Rework phase 1: the tenant root is "Today" (features/desk). These carry
// over the invariants the eight role dashboards' tests used to guard.
const root = process.cwd();
const read = (file) => readFileSync(path.join(root, file), "utf8");

const page = read("src/app/(tenant)/[tenantSlug]/page.tsx");
const queries = read("src/features/desk/desk-queries.ts");
const view = read("src/features/desk/components/desk-view.tsx");
const migration = read("supabase/migrations/000179_desk_marking_queue.sql");
const search = read("src/features/desk/people-search-action.ts");

test("Today keeps the setup/suspended handling of the old dashboard", () => {
  assert.match(page, /allowSetupTenant: true/);
  assert.match(page, /allowSuspendedTenant: true/);
  assert.match(page, /This school workspace is suspended\./);
  assert.match(page, /Workspace access is not ready\./);
  assert.match(page, /account-activated/);
});

test("desk queries are server-only and never call the audited finance summary", () => {
  assert.ok(queries.startsWith('import "server-only";'));
  // get_finance_dashboard_summary writes a compliance audit row per call;
  // only the Finance page may call it.
  assert.doesNotMatch(
    queries,
    /getFinanceDashboardSummary|get_finance_dashboard_summary/,
  );
  assert.match(queries, /fetchStudentFeeBalances/);
});

test("students and families read only their own data through self-service RPCs", () => {
  assert.match(queries, /get_own_student_fee_summary/);
  assert.match(
    queries,
    /listPublishedAssessmentResults\(tenant\.id, tenant\.slug\)/,
  );
  assert.match(
    queries,
    /listStudentOpenAssessments\(tenant\.id, tenant\.slug\)/,
  );
  assert.match(queries, /getOwnLinkedStudents\(tenant\.id, tenant\.slug\)/);
  assert.match(queries, /getOwnLinkedStudentsFeeSummary/);
  assert.match(queries, /listOwnLinkedStudentsPublishedResults/);
});

test("every staff source is gated on its module and the source page's permission", () => {
  assert.match(
    queries,
    /examinations && has\(context, "examinations\.assessment\.grade"\)/,
  );
  assert.match(
    queries,
    /active\(context, "finance"\) && has\(context, "finance\.balances\.read"\)/,
  );
  assert.match(queries, /active\(context, "admissions"\) &&/);
  assert.match(queries, /has\(context, "examinations\.assessment\.approve"\)/);
  assert.match(queries, /has\(context, "custom_role\.manage"\)/);
});

test("a failed source is reported on the page, never shown as an empty queue", () => {
  assert.match(queries, /unavailable\.push\(label\)/);
  assert.match(view, /desk\.unavailable\.length > 0/);
});

test("the marking queue RPC uses the grading actor gate and assessment scope", () => {
  assert.match(migration, /security definer/);
  assert.match(
    migration,
    /resolve_examination_actor\([\s\S]*'examinations\.assessment\.grade'/,
  );
  assert.match(migration, /has_assessment_scope\(/);
  assert.match(migration, /from public, anon;/);
  assert.match(migration, /to authenticated;/);
});

test("people search runs as the viewer (no service role) and checks read permissions", () => {
  assert.doesNotMatch(
    search,
    /service.?role|createAdminClient|SUPABASE_SERVICE/i,
  );
  assert.match(search, /"records\.student\.read", "records\.student\.manage"/);
  assert.match(search, /"records\.staff\.read", "records\.staff\.manage"/);
  assert.match(
    search,
    /"records\.guardian\.read", "records\.guardian\.manage"/,
  );
});
