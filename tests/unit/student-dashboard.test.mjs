import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// Story 9.5 (student-only - parent/guardian split to s13-5b, see the
// story file's own Scope note). Students already had working accounts
// and already reached /{tenantSlug} - they just hit NoDashboardYet()
// since Story 9.4's role switch never handled the "student" role slug.

const requiredPaths = [
  "supabase/migrations/000109_student_own_fee_summary.sql",
  "supabase/migrations/000110_student_fee_summary_active_student_check.sql",
  "src/app/(tenant)/[tenantSlug]/page.tsx",
  "src/features/examinations/assessment-publication-actions.ts",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const originalMigration = read(
  "supabase/migrations/000109_student_own_fee_summary.sql",
);
// 000110 (code review fix) re-defines the function via create-or-replace
// with the identical (uuid, text) signature - this is the live version.
const migration = read(
  "supabase/migrations/000110_student_fee_summary_active_student_check.sql",
);
const dashboardPage = read("src/app/(tenant)/[tenantSlug]/page.tsx");
const publicationActions = read(
  "src/features/examinations/assessment-publication-actions.ts",
);

// --- New self-service fee-summary RPC --------------------------------------

assert(
  migration.includes(
    "create or replace function public.get_own_student_fee_summary",
  ) &&
    migration.includes("security definer") &&
    migration.includes("v_auth_user_id uuid := auth.uid()"),
  "get_own_student_fee_summary should be a security-definer RPC resolving the caller's own identity via auth.uid(), not a permission code",
);
assert(
  migration.includes(
    "from public.finance_student_balances_base(p_tenant_id) b",
  ) &&
    !migration.includes("amount_due - amount_paid") &&
    // Whitespace/case-tolerant guard against any re-derivation of balance
    // status (e.g. a differently-indented or single-line CASE expression),
    // not just the one exact formatting the original check matched.
    !/case\s+when/i.test(migration),
  "The new RPC must read from finance_student_balances_base, not recompute balance/status logic independently",
);
assert(
  originalMigration.includes(
    "grant execute on function public.get_own_student_fee_summary(uuid, text) to authenticated;",
  ),
  "get_own_student_fee_summary should be granted to authenticated - the permission check lives inside the function body (none) via self-auth, not a role/permission gate",
);
assert(
  migration.includes(
    "create or replace function public.get_own_student_fee_summary",
  ) && migration.includes("(\n  p_tenant_id uuid,\n  p_tenant_slug text\n)"),
  "The code-review fix must keep the exact same function signature (create-or-replace, not a new overload) so it replaces rather than shadows the original",
);
assert(
  migration.includes("has_active_tenant_module(p_tenant_id, 'finance')"),
  "The new RPC should still respect Finance module activation",
);

// --- Code review fix: mirror get_published_assessment_result's students.status check --

assert(
  migration.includes("v_student public.students%rowtype") &&
    migration.includes("and s.status = 'active'") &&
    migration.includes("STUDENT_FEE_SUMMARY_STUDENT_NOT_FOUND"),
  "get_own_student_fee_summary must also check students.status = 'active', matching the exact precedent (get_published_assessment_result) it claims to mirror - otherwise a withdrawn/graduated/suspended student's account (whose user_profiles/membership were never separately revoked) still gets a live fee balance",
);

// --- Student dashboard wired into the existing role-branching switch ------

assert(
  dashboardPage.includes("async function StudentDashboard") &&
    dashboardPage.includes('roleTemplateSlug === "student"') &&
    dashboardPage.includes("<StudentDashboard context={context.data} />"),
  "StudentDashboard should be added as a new branch in the existing role-branching switch, matching every other role's pattern",
);

// --- Results card reuses the already-built self-service query -------------

assert(
  dashboardPage.includes(
    'import { listPublishedAssessmentResults } from "@/features/examinations/assessment-publication-actions";',
  ) &&
    dashboardPage.includes(
      "listPublishedAssessmentResults(tenant.id, tenant.slug)",
    ),
  "The results card must reuse listPublishedAssessmentResults, not a new duplicated query",
);
assert(
  publicationActions.includes(
    "export async function listPublishedAssessmentResults",
  ),
  "Sanity check: listPublishedAssessmentResults should still exist and be exported",
);

// --- Fee card reuses the new self-service RPC, not any staff-gated query --

assert(
  dashboardPage.includes('supabase.rpc("get_own_student_fee_summary"'),
  "The student fee card must call the new self-service RPC",
);

// --- Attendance/Announcements are honest, unconditional placeholders ------

assert(
  dashboardPage.includes('title="Attendance" value="Coming soon"') &&
    dashboardPage.includes('title="Announcements" value="Coming soon"'),
  "Attendance and Announcements should render as plain 'Coming soon' cards with no fabricated data",
);

console.log("Student dashboard (Story 9.5, student-only) verified.");
