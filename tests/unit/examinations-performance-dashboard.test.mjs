import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000081_examination_performance_dashboard.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000081`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// Examinations dashboard: /examinations becomes a real metrics dashboard
// (KPI tiles + charts, tenant-branded), role-scoped via the SAME
// has_assessment_scope mechanism already enforced server-side in
// get_assessment_performance_overview - an HOD's department-restricted
// scope naturally gives "staff below them," a School Administrator's
// typically unrestricted scope naturally gives "everyone," no new
// staff-hierarchy concept was built. created_by_profile_id (000079) is
// what makes the new per-teacher breakdown possible for the first time.

test("000081 explicitly drops get_assessment_performance_overview before recreating it - RETURNS TABLE column-list changes are rejected by create or replace (confirmed live via a scratch pg_temp function test: 'cannot change return type of existing function')", () => {
  assert(
    migration.includes(
      "drop function if exists public.get_assessment_performance_overview(uuid, text);",
    ),
  );
  assert(
    migration.includes(
      "create function public.get_assessment_performance_overview(",
    ),
  );
});

test("get_assessment_performance_overview now also returns review_status, created_by_profile_id, and created_by_display_name (joined from user_profiles), on top of every pre-existing column", () => {
  const body = fnBody("get_assessment_performance_overview");
  assert(
    body.includes(
      "review_status text,\n  created_by_profile_id uuid,\n  created_by_display_name text",
    ),
  );
  assert(
    body.includes(
      "left join public.user_profiles creator on creator.id = a.created_by_profile_id",
    ),
  );
  assert(body.includes("a.review_status,"));
  assert(body.includes("a.created_by_profile_id,"));
  assert(body.includes("creator.display_name"));
});

test("get_assessment_performance_overview still scopes rows via has_assessment_scope and resolve_examination_actor with .read (unchanged authorization) and is still granted to authenticated only", () => {
  const body = fnBody("get_assessment_performance_overview");
  assert(
    body.includes(
      "resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.read')",
    ),
  );
  assert(
    body.includes(
      "has_assessment_scope(p_tenant_id, a.academic_level_id, a.department_id)",
    ),
  );
  assert(
    migration.includes(
      "revoke all on function public.get_assessment_performance_overview(uuid, text) from public, anon, authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.get_assessment_performance_overview(uuid, text) to authenticated;",
    ),
  );
});

test("every pre-existing metric column (submitted_count, graded_count, average_score, pass_rate, etc.) is untouched - this is a pure column addition, not a rewrite", () => {
  const body = fnBody("get_assessment_performance_overview");
  for (const token of [
    "coalesce(stats.submitted_count, 0)::integer,",
    "coalesce(stats.graded_count, 0)::integer,",
    "stats.average_score,",
    "coalesce(points.total_points, 0),",
  ]) {
    assert(body.includes(token), `missing pre-existing token: ${token}`);
  }
});

// ---------------------------------------------------------------------------
// TypeScript layer
// ---------------------------------------------------------------------------

test("AssessmentPerformanceRow and its raw/mapper carry reviewStatus/createdByProfileId/createdByDisplayName end to end", () => {
  const queries = read(
    "src/features/examinations/assessment-performance-queries.ts",
  );
  assert(queries.includes("reviewStatus: string;"));
  assert(queries.includes("createdByProfileId: string | null;"));
  assert(queries.includes("createdByDisplayName: string | null;"));
  assert(queries.includes("review_status: string;"));
  assert(queries.includes("created_by_profile_id: string | null;"));
  assert(queries.includes("created_by_display_name: string | null;"));
  assert(queries.includes("reviewStatus: row.review_status,"));
  assert(queries.includes("createdByProfileId: row.created_by_profile_id,"));
  assert(
    queries.includes("createdByDisplayName: row.created_by_display_name,"),
  );
});

test("ExaminationsDashboard filters to the viewer's own assessments when they cannot approve, and shows every scoped row (plus a per-teacher breakdown) when they can", () => {
  const dashboard = read(
    "src/features/examinations/components/examinations-dashboard.tsx",
  );
  assert(
    dashboard.includes(
      "canApprove\n    ? rows\n    : rows.filter((row) => row.createdByProfileId === currentProfileId);",
    ),
  );
  assert(dashboard.includes("canApprove ? (\n            <Card>"));
  assert(dashboard.includes("Assessments by staff member"));
});

test("ExaminationsDashboard uses tenant branding colors (primary/accent/highlight/notification) with theme-var fallbacks, not just a single primary-color line", () => {
  const dashboard = read(
    "src/features/examinations/components/examinations-dashboard.tsx",
  );
  assert(dashboard.includes("resolveChartColor(\n    branding.primaryColor,"));
  assert(dashboard.includes("resolveChartColor(\n    branding.accentColor,"));
  assert(
    dashboard.includes("resolveChartColor(\n    branding.highlightColor,"),
  );
  assert(
    dashboard.includes("resolveChartColor(\n    branding.notificationColor,"),
  );
  assert(
    dashboard.includes(
      "pendingReviewCount > 0\n                  ? { borderColor: notificationColor }",
    ) || dashboard.includes("borderColor: notificationColor"),
    "the pending-review KPI tile should stand out with the notification color when non-zero",
  );
});

test("ExaminationsDashboard renders 4 KPI tiles (total assessments, pass rate, grading progress, pending review) and 2-3 charts (status donut, pass rate by subject, per-teacher for approvers)", () => {
  const dashboard = read(
    "src/features/examinations/components/examinations-dashboard.tsx",
  );
  assert(dashboard.includes("Total assessments"));
  assert(dashboard.includes("Overall pass rate"));
  assert(dashboard.includes("Grading progress"));
  assert(dashboard.includes("Pending review"));
  assert(dashboard.includes("Status breakdown"));
  assert(dashboard.includes("Pass rate by subject"));
  assert(dashboard.includes("PieChart"));
  assert(dashboard.includes("BarChart"));
});

test("the /examinations page fetches performance + branding, degrades gracefully on RPC failure (matches Finance's own dashboard-fetch precedent), and renders the dashboard above the existing nav cards", () => {
  const page = read("src/app/(tenant)/[tenantSlug]/examinations/page.tsx");
  assert(
    page.includes(
      "getAssessmentPerformanceOverview(tenantId, tenantSlug).catch(",
    ),
  );
  assert(page.includes("getCurrentTenantBranding(tenantId)"));
  assert(page.includes("canApprove={canApprove}"));
  assert(page.includes("currentProfileId={context.data.actor.profileId}"));

  const dashboardIndex = page.indexOf("<ExaminationsDashboard");
  const navCardsIndex = page.indexOf(
    'className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"',
  );
  assert(dashboardIndex !== -1 && navCardsIndex !== -1);
  assert(
    dashboardIndex < navCardsIndex,
    "the dashboard must render above the nav-card grid, per the confirmed layout choice",
  );
});

// ---------------------------------------------------------------------------
// Exam-taking runtime branding (user feedback: "exam UI is so bland")
// ---------------------------------------------------------------------------

test("AssessmentSessionRuntime accepts branding and renders Google Fonts + font stack + logo + primaryColor accents, across every status branch (submitted/expired/no-questions/main)", () => {
  const runtime = read(
    "src/features/examinations/components/assessment-session-runtime.tsx",
  );
  assert(runtime.includes("branding: PublicExaminationsBranding"));
  assert(runtime.includes("function SessionShell("));
  assert(
    (runtime.match(/<SessionShell/g) ?? []).length === 4,
    "all four return branches (submitted/expired/no-questions/main) must use the shared branded shell",
  );
  assert(runtime.includes("GOOGLE_FONTS_HREF"));
  assert(runtime.includes("resolveFontStack(branding.fontFamily)"));
  assert(runtime.includes("branding.logoUrl"));
});

test("QuestionNavigator's current-question indicator uses the tenant's primaryColor when set, falling back to the app's default theme primary otherwise", () => {
  const runtime = read(
    "src/features/examinations/components/assessment-session-runtime.tsx",
  );
  const start = runtime.indexOf("function QuestionNavigator(");
  const end = runtime.indexOf("function SessionShell(");
  const body = runtime.slice(start, end);
  assert(body.includes("primaryColor?: string"));
  assert(body.includes("border-primary bg-primary text-primary-foreground"));
  assert(
    body.includes(
      "{ backgroundColor: primaryColor, borderColor: primaryColor }",
    ),
  );
});

test("both the resumed-session page and the entry-form page thread entry.branding through to AssessmentSessionRuntime/AssessmentEntryForm", () => {
  const page = read(
    "src/app/(public)/exam/[tenantSlug]/[assessmentId]/page.tsx",
  );
  assert(page.includes("branding={entry.branding}"));
  const occurrences = (page.match(/branding=\{entry\.branding\}/g) ?? [])
    .length;
  assert.equal(
    occurrences,
    2,
    "both AssessmentSessionRuntime and AssessmentEntryForm must receive entry.branding",
  );
});
