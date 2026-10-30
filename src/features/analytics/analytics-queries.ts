import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getFinanceDashboardSummary } from "@/features/finance/finance-queries";
import { getAssessmentPerformanceOverview } from "@/features/examinations/assessment-performance-queries";
import { listAdmissionPeriods } from "@/features/admissions/period-queries";
import type { FinanceCategorySummary } from "@/features/finance/finance-queries";

// Story 9.6 (Resolved Decision 3): every metric here reuses an
// already-correct, already-permission-gated summary function from its own
// domain feature folder - this file composes, it never recomputes. The
// only genuinely new query is the plain active-row counts (Records has no
// existing "just a count" helper - table components fetch full paginated
// rows client-side, not a server-side count) and the fixed-window audit
// total (mirrors getPlatformDashboardSummary's identical
// recentAuditTotalCount pattern, s13-4).

export type TenantAnalyticsSummary = {
  activeModuleSlugs: string[];
  records: {
    activeStudentCount: number;
    activeStaffCount: number;
  } | null;
  admissions: {
    periodCount: number;
    totalApplicantCount: number;
  } | null;
  finance: {
    categorySummary: FinanceCategorySummary[];
    totalOutstandingBalance: number;
  } | null;
  examinations: {
    completedAssessmentCount: number;
    totalSubmittedCount: number;
    totalGradedCount: number;
    averagePassRate: number | null;
  } | null;
  auditEventCountLast30Days: number;
};

const AUDIT_WINDOW_DAYS = 30;

// Code review fix (Blind Hunter + Edge Case Hunter): before this fix, a
// transient failure in ANY one of the five parallel branches below threw
// out of the whole Promise.all uncaught, replacing the entire page
// (including every other domain's already-succeeded data) with the
// generic tenant error boundary - and the examinations branch alone
// silently substituted fabricated zeros on failure, making a real backend
// error indistinguishable from "this school genuinely has zero exams."
// Every optional section now degrades to null on its own failure (the UI
// already treats null as "omit this section," the same as module-inactive)
// instead of either crashing the page or lying with a fake zero. Logged
// server-side so a real failure is still visible in application logs, not
// silently swallowed.
async function settleOrNull<T>(
  promise: Promise<T>,
  label: string,
): Promise<T | null> {
  try {
    return await promise;
  } catch (error) {
    console.error(`[analytics] ${label} failed`, error);
    return null;
  }
}

// students.status and staff.employment_status are different column names
// for the same "is this person currently active" concept (000018/000020) -
// AC1 asks for "active students" specifically, not just non-deleted rows.
async function countActiveRows(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  table: "students" | "staff",
  statusColumn: "status" | "employment_status",
  tenantId: string,
) {
  const { count, error } = await supabase
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq(statusColumn, "active")
    .is("deleted_at", null);
  if (error) {
    throw new Error(`ANALYTICS_${table.toUpperCase()}_COUNT_FAILED`);
  }
  return count ?? 0;
}

async function getAuditEventCountLast30Days(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  tenantId: string,
) {
  const dateFrom = new Date(
    Date.now() - AUDIT_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const { data, error } = await supabase.rpc("list_audit_events", {
    p_tenant_id: tenantId,
    p_date_from: dateFrom,
    p_page: 1,
    p_page_size: 1,
  });
  if (error) {
    throw new Error("ANALYTICS_AUDIT_COUNT_FAILED");
  }
  const rows = (data ?? []) as { total_count: number }[];
  return rows[0]?.total_count ?? 0;
}

export async function getTenantAnalyticsSummary(
  tenantId: string,
  tenantSlug: string,
  activeModuleSlugs: string[],
): Promise<TenantAnalyticsSummary> {
  const supabase = await createServerSupabaseClient();

  const recordsActive = activeModuleSlugs.includes("records");
  const admissionsActive = activeModuleSlugs.includes("admissions");
  const financeActive = activeModuleSlugs.includes("finance");
  const examinationsActive = activeModuleSlugs.includes("examinations");

  const [
    records,
    admissions,
    finance,
    examinations,
    auditEventCountLast30Days,
  ] = await Promise.all([
    recordsActive
      ? settleOrNull(
          Promise.all([
            countActiveRows(supabase, "students", "status", tenantId),
            countActiveRows(supabase, "staff", "employment_status", tenantId),
          ]).then(([activeStudentCount, activeStaffCount]) => ({
            activeStudentCount,
            activeStaffCount,
          })),
          "records",
        )
      : Promise.resolve(null),
    admissionsActive
      ? settleOrNull(
          listAdmissionPeriods({ tenantId, tenantSlug }).then((periods) => ({
            periodCount: periods.length,
            totalApplicantCount: periods.reduce(
              (sum, period) => sum + period.applicantCount,
              0,
            ),
          })),
          "admissions",
        )
      : Promise.resolve(null),
    financeActive
      ? settleOrNull(
          getFinanceDashboardSummary(tenantId, tenantSlug).then((summary) => ({
            categorySummary: summary.categorySummary,
            totalOutstandingBalance: summary.balanceSummary.reduce(
              (sum, row) => sum + row.totalBalanceDue,
              0,
            ),
          })),
          "finance",
        )
      : Promise.resolve(null),
    examinationsActive
      ? settleOrNull(
          getAssessmentPerformanceOverview(tenantId, tenantSlug).then(
            (result) => {
              if (!result.ok) {
                // Thrown, not defaulted to zeros - settleOrNull turns this
                // into a null section (omitted, like module-inactive),
                // never a fabricated "zero exams conducted" that would be
                // indistinguishable from a real zero.
                throw new Error(
                  `ANALYTICS_EXAMINATIONS_SUMMARY_FAILED: ${result.error.code}`,
                );
              }
              const rows = result.data.rows;
              const passRates = rows
                .map((row) => row.passRate)
                .filter((value): value is number => value !== null);
              return {
                completedAssessmentCount: rows.filter(
                  (row) => row.status === "completed",
                ).length,
                totalSubmittedCount: rows.reduce(
                  (sum, row) => sum + row.submittedCount,
                  0,
                ),
                totalGradedCount: rows.reduce(
                  (sum, row) => sum + row.gradedCount,
                  0,
                ),
                averagePassRate:
                  passRates.length > 0
                    ? passRates.reduce((sum, value) => sum + value, 0) /
                      passRates.length
                    : null,
              };
            },
          ),
          "examinations",
        )
      : Promise.resolve(null),
    settleOrNull(
      getAuditEventCountLast30Days(supabase, tenantId),
      "audit",
    ).then((value) => value ?? 0),
  ]);

  return {
    activeModuleSlugs,
    records,
    admissions,
    finance,
    examinations,
    auditEventCountLast30Days,
  };
}
