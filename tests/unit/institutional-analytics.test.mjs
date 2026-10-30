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

// Story 9.6, restructured per direct user feedback (2026-08-15): the
// tenant-side standalone /{tenantSlug}/analytics page and its
// analytics.institutional.read permission were removed - analytics is now
// embedded directly in the School Administrator dashboard instead (gated
// by the existing role branch, not a separate permission). The Platform side
// (/platform/analytics) is unchanged.

const requiredPaths = [
  "supabase/migrations/000115_platform_record_growth_series.sql",
  "supabase/migrations/000116_platform_record_growth_series_validation_fix.sql",
  "supabase/migrations/000118_remove_dead_analytics_permission.sql",
  "src/features/analytics/analytics-queries.ts",
  "src/features/analytics/platform-growth-query.ts",
  "src/features/analytics/components/tenant-analytics-view.tsx",
  "src/features/analytics/components/platform-growth-chart.tsx",
  "src/features/analytics/components/platform-module-adoption-chart.tsx",
  "src/features/analytics/components/platform-tenant-status-chart.tsx",
  "src/app/(tenant)/[tenantSlug]/page.tsx",
  "src/app/(platform)/platform/analytics/page.tsx",
  "src/components/app-shell/platform-sidebar-nav.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const removalMigration = read(
  "supabase/migrations/000118_remove_dead_analytics_permission.sql",
);
const growthMigration = read(
  "supabase/migrations/000115_platform_record_growth_series.sql",
);
const growthMigrationFix = read(
  "supabase/migrations/000116_platform_record_growth_series_validation_fix.sql",
);
const tenantQueries = read("src/features/analytics/analytics-queries.ts");
const growthQuery = read("src/features/analytics/platform-growth-query.ts");
const tenantPage = read("src/app/(tenant)/[tenantSlug]/page.tsx");
const platformPage = read("src/app/(platform)/platform/analytics/page.tsx");
const platformNav = read("src/components/app-shell/platform-sidebar-nav.tsx");
const navGroups = read("src/components/app-shell/tenant-nav-groups.ts");
const tenantAnalyticsView = read(
  "src/features/analytics/components/tenant-analytics-view.tsx",
);
const platformGrowthChart = read(
  "src/features/analytics/components/platform-growth-chart.tsx",
);
const platformModuleAdoptionChart = read(
  "src/features/analytics/components/platform-module-adoption-chart.tsx",
);
const platformTenantStatusChart = read(
  "src/features/analytics/components/platform-tenant-status-chart.tsx",
);

// --- Analytics folded into the dashboard, not a separate page/permission -

assert(
  !existsSync(
    path.join(root, "src/app/(tenant)/[tenantSlug]/analytics/page.tsx"),
  ),
  "The standalone /{tenantSlug}/analytics page must be removed - analytics now lives in the dashboard",
);
assert(
  !navGroups.includes("analytics.institutional.read") &&
    !navGroups.includes("href: `/${tenantSlug}/analytics`"),
  "tenant-nav-groups.ts must no longer link to a separate analytics route",
);
assert(
  removalMigration.includes(
    "delete from public.permissions\nwhere code = 'analytics.institutional.read';",
  ),
  "The now-dead analytics.institutional.read permission must be removed, not left as orphaned schema",
);
assert(
  tenantPage.includes(
    'import { getTenantAnalyticsSummary } from "@/features/analytics/analytics-queries";',
  ) &&
    tenantPage.includes(
      'import { TenantAnalyticsView } from "@/features/analytics/components/tenant-analytics-view";',
    ),
  "The tenant dashboard page must import the analytics composition function and view component",
);
assert(
  tenantPage.includes("[analyticsSummary, branding]") &&
    tenantPage.includes(
      "getTenantAnalyticsSummary(tenant.id, tenant.slug, activeModuleSlugs)",
    ) &&
    tenantPage.includes("<TenantAnalyticsView") &&
    tenantPage.includes("summary={analyticsSummary}"),
  "SchoolAdministratorDashboard must fetch and render the analytics view directly",
);

// --- User-reported: analytics charts didn't match tenant branding --------

assert(
  tenantAnalyticsView.includes("branding: CurrentTenantBranding") &&
    tenantAnalyticsView.includes(
      'import type { CurrentTenantBranding } from "@/features/branding/queries";',
    ) &&
    tenantAnalyticsView.includes("resolveChartColor(") &&
    tenantAnalyticsView.includes("branding.primaryColor"),
  "TenantAnalyticsView must accept tenant branding and use it for its chart colors, not a hardcoded neutral palette",
);
assert(
  tenantPage.includes(
    'import { getCurrentTenantBranding } from "@/features/branding/queries";',
  ) && tenantPage.includes("branding={branding}"),
  "The tenant dashboard page must fetch and pass this tenant's own branding to the analytics view",
);

// --- Tenant analytics composition: reuse, not duplication -----------------

assert(
  tenantQueries.includes(
    'import { getFinanceDashboardSummary } from "@/features/finance/finance-queries";',
  ) &&
    tenantQueries.includes(
      'import { getAssessmentPerformanceOverview } from "@/features/examinations/assessment-performance-queries";',
    ) &&
    tenantQueries.includes(
      'import { listAdmissionPeriods } from "@/features/admissions/period-queries";',
    ),
  "getTenantAnalyticsSummary must reuse Finance/Examinations/Admissions' existing summary functions, not recompute them",
);
assert(
  tenantQueries.includes('supabase.rpc("list_audit_events"'),
  "Audit coverage must reuse the existing list_audit_events RPC",
);
assert(
  tenantQueries.includes('statusColumn: "status" | "employment_status"') &&
    tenantQueries.includes('.eq(statusColumn, "active")'),
  "Active student/staff counts must filter on each table's own active-status column (students.status vs staff.employment_status), not just deleted_at",
);
assert(
  tenantQueries.includes("recordsActive") &&
    tenantQueries.includes("admissionsActive") &&
    tenantQueries.includes("financeActive") &&
    tenantQueries.includes("examinationsActive"),
  "Every reused per-domain query must be module-gated, not called unconditionally regardless of tenant configuration",
);
assert(
  tenantQueries.includes("async function settleOrNull") &&
    tenantQueries.includes(
      "console.error(`[analytics] ${label} failed`, error)",
    ),
  "getTenantAnalyticsSummary must catch and log each optional section's own failure, not let one failure crash the whole composed summary",
);
assert(
  !tenantQueries.includes("completedAssessmentCount: 0,") &&
    tenantQueries.includes("ANALYTICS_EXAMINATIONS_SUMMARY_FAILED"),
  "The examinations branch must throw (and be caught by settleOrNull) on a real failure, not fabricate a fake all-zero summary indistinguishable from a genuine zero",
);

// --- Tenant analytics view: charts, not duplicate stat cards -------------
// The dashboard's own DashboardCardGrid already shows students/staff/
// admissions/finance/examinations plain numbers - this view must add the
// genuinely new content (charts), not repeat those cards.

assert(
  tenantAnalyticsView.includes("<BarChart") &&
    tenantAnalyticsView.includes("<LineChart") &&
    tenantAnalyticsView.includes("<PieChart"),
  "Tenant analytics view must use a mix of chart types (bar/line/pie), not just bar charts everywhere",
);
assert(
  tenantAnalyticsView.includes("ChartKindToggle"),
  "Tenant analytics view must offer a chart-type toggle where a bar chart could also be read as a trend line",
);

// --- Nav wiring: Platform analytics link untouched by this restructure ------

assert(
  platformNav.includes('{ label: "Analytics", href: "/platform/analytics"'),
  "Platform sidebar must still include an Analytics link",
);

// --- Platform growth RPC: platform-role gated, union over 4 record types ----

assert(
  growthMigration.includes(
    "create or replace function public.get_platform_record_growth_series",
  ) &&
    growthMigration.includes("security definer") &&
    growthMigration.includes("has_platform_role('platform_super_admin')"),
  "get_platform_record_growth_series must be a security-definer RPC gated on has_platform_role('platform_super_admin')",
);
for (const table of [
  "from public.students s",
  "from public.staff st",
  "from public.guardians g",
  "from public.prospects p",
]) {
  assert(
    growthMigration.includes(table),
    `get_platform_record_growth_series must union over ${table}`,
  );
}
assert(
  growthMigration.includes("p_tenant_id is null or") &&
    growthMigration.includes("p_record_type is null or"),
  "get_platform_record_growth_series must support both an aggregate (null tenant/type) view and a drill-down (specific tenant/type) view",
);
assert(
  growthMigration.includes(
    "grant execute on function public.get_platform_record_growth_series(uuid, text, date, date, text) to authenticated;",
  ),
  "get_platform_record_growth_series should be granted to authenticated - the real gate is the internal has_platform_role check, matching get_platform_tenant_record_counts' identical grant shape",
);
assert(
  growthMigrationFix.includes(
    "create or replace function public.get_platform_record_growth_series",
  ) &&
    growthMigrationFix.includes(
      "if p_bucket is null or p_bucket not in ('week', 'month') then",
    ),
  "get_platform_record_growth_series's live definition must reject a null p_bucket explicitly, not silently collapse every bucket via date_trunc(null, ...)",
);
assert(
  growthMigrationFix.includes(
    "if p_date_from is null or p_date_to is null then",
  ) && growthMigrationFix.includes("if p_date_from > p_date_to then"),
  "get_platform_record_growth_series's live definition must explicitly reject null or inverted date ranges, not silently return zero rows",
);

// --- Platform growth query wrapper + chart reuse the existing tenant-list RPC

assert(
  growthQuery.includes("supabase.rpc(") &&
    growthQuery.includes('"get_platform_record_growth_series"'),
  "fetchPlatformRecordGrowthSeries must call the new RPC",
);
assert(
  platformPage.includes(
    'import { fetchDistinctAuditTenants } from "@/features/audit/audit-log-query";',
  ),
  "The Platform analytics page must reuse fetchDistinctAuditTenants for the tenant filter, not a new tenant-list query",
);
assert(
  platformPage.includes(
    'import { getPlatformDashboardSummary } from "@/features/tenants/platform-queries";',
  ) && platformPage.includes("moduleAdoption={dashboardSummary.moduleAdoption}"),
  "The Platform analytics page must reuse getPlatformDashboardSummary's existing moduleAdoption array for the module chart, not a new query",
);
assert(
  platformPage.includes("tenantCounts={dashboardSummary.tenantCounts}") &&
    platformPage.includes(
      "subscriptionCounts={dashboardSummary.subscriptionCounts}",
    ),
  "The Platform analytics page must reuse getPlatformDashboardSummary's existing tenantCounts/subscriptionCounts for the status chart, not a new query",
);

// --- Code review fix: growth chart no longer double-fetches on mount ----

assert(
  platformGrowthChart.includes("isFirstRenderRef") &&
    platformGrowthChart.includes("isFirstRenderRef.current = false"),
  "The growth chart's filter-refetch effect must skip its initial mount run - initialPoints already covers the default filters",
);
assert(
  /return \(\) => \{\s*requestIdRef\.current \+= 1;\s*\}/.test(
    platformGrowthChart,
  ),
  "The growth chart's refetch effect must return a cleanup function invalidating any in-flight request on unmount/re-run",
);
assert(
  platformGrowthChart.includes("if (!event.target.value) return;"),
  "The growth chart's date inputs must ignore a cleared (empty-string) value rather than sending it straight through as p_date_from/p_date_to",
);
assert(
  platformGrowthChart.includes("fixedTenantId?: string | null;") &&
    platformGrowthChart.includes("fixedTenantId === null ? ("),
  "PlatformGrowthChart must support a fixedTenantId that hides the school selector, for embedding on a single school's own detail page",
);

// --- User-requested: extract (view + export) aggregate data, not just ----
// visualize it - CSV export for the growth series (chart data, not raw
// student records - see the story's own scope note on this distinction).

assert(
  platformGrowthChart.includes("function pointsToCsv") &&
    platformGrowthChart.includes("function downloadCsv") &&
    platformGrowthChart.includes("Export CSV"),
  "The growth chart must offer a CSV export of the exact aggregate data it renders",
);

// --- User-requested: chart-type variety, not just bar charts everywhere --

assert(
  platformModuleAdoptionChart.includes("<PieChart>") &&
    platformModuleAdoptionChart.includes('kind === "bar"'),
  "Module adoption must offer a bar/pie toggle, not only ever a bar chart",
);
assert(
  platformTenantStatusChart.includes("<PieChart>") &&
    platformTenantStatusChart.includes("function renderBreakdownChart"),
  "Tenant status/subscription charts must offer a bar/pie toggle, not only ever a bar chart",
);

// --- AC3: no advanced analytics infrastructure ----------------------------

const combinedNewSource = [
  tenantQueries,
  growthQuery,
  tenantPage,
  platformPage,
  tenantAnalyticsView,
  platformGrowthChart,
  platformModuleAdoptionChart,
  platformTenantStatusChart,
].join("\n");
for (const forbiddenToken of [
  "predictive",
  "forecast",
  "ai-assisted",
  "machine learning",
  "recommendation",
]) {
  assert(
    !combinedNewSource.toLowerCase().includes(forbiddenToken.toLowerCase()),
    `AC3 forbids advanced/predictive analytics - found forbidden term: ${forbiddenToken}`,
  );
}

console.log(
  "Basic institutional analytics (Story 9.6, restructured) verified.",
);
