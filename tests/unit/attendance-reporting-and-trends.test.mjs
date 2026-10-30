import { readFileSync } from "node:fs";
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

// S17-5 (Epic 13, Story 13.5): attendance reporting and trends. Two-tier
// convention (pgTAP for the migration/RPCs, this file for TS/JS wiring) -
// pgTAP already covers every RPC/permission/scope/correctness property in
// supabase/tests/attendance_reporting_and_trends.sql.

const reportQueriesSource = read("src/features/attendance/report-queries.ts");
const dashboardSource = read(
  "src/features/attendance/components/attendance-report-dashboard.tsx",
);
const studentTableSource = read(
  "src/features/attendance/components/attendance-student-report-table.tsx",
);
const filtersSource = read(
  "src/features/attendance/components/attendance-report-filters.tsx",
);
const reportsPageSource = read(
  "src/app/(tenant)/[tenantSlug]/attendance/reports/page.tsx",
);
const attendancePageSource = read(
  "src/app/(tenant)/[tenantSlug]/attendance/page.tsx",
);
const navGroupsSource = read("src/components/app-shell/tenant-nav-groups.ts");
const intakeSource = read("supabase/functions/attendance-intake/index.ts");
const deviceIntakeSource = read(
  "supabase/functions/attendance-device-intake/index.ts",
);

// Scope Decision 2 - two new RPCs, correctly named and called.
assert(
  reportQueriesSource.includes('"get_attendance_dashboard_summary"'),
  "getAttendanceDashboardSummary calls get_attendance_dashboard_summary",
);
assert(
  reportQueriesSource.includes('"list_student_attendance_summary"'),
  "listStudentAttendanceSummary calls list_student_attendance_summary",
);

// Scope Decision 7 - gated on .read, not .manage, for both queries and the
// reports route itself.
assert(
  (reportQueriesSource.match(/"attendance\.record\.read"/g) ?? []).length >= 2,
  "both report Server Actions authorize against attendance.record.read",
);
assert(
  reportsPageSource.includes('"attendance.record.read"') &&
    !reportsPageSource.includes('"attendance.record.manage"'),
  "the reports route is gated on attendance.record.read only, not .manage",
);

// This story touches no Edge Function (Dev Notes) - attendance-intake and
// attendance-device-intake are unmodified by this story's own work.
assert(
  !intakeSource.includes("attendance-report") &&
    !intakeSource.includes("dashboard-summary"),
  "attendance-intake was not touched by this reporting story",
);
assert(
  !deviceIntakeSource.includes("report"),
  "attendance-device-intake was not touched by this reporting story",
);

// Numeric handling: the jsonb-returning dashboard summary must NOT apply
// PostgREST numeric-as-string coercion (jsonb-embedded numerics arrive as
// real JSON numbers), while the plain `returns table(...)` student list
// summary MUST (mirrors getAssessmentPerformanceOverview's own established
// reasoning) - both are real, opposite-direction mistakes worth pinning.
assert(
  reportQueriesSource.includes("toNumberOrNull"),
  "listStudentAttendanceSummary coerces its numeric attendance_rate column",
);
assert(
  !/getAttendanceDashboardSummary[\s\S]*?toNumberOrNull/.test(
    reportQueriesSource.slice(
      0,
      reportQueriesSource.indexOf("listStudentAttendanceSummary"),
    ),
  ),
  "getAttendanceDashboardSummary does not double-coerce its already-numeric jsonb fields",
);

// Subtask 3.2 - real recharts visuals via the established ChartContainer/
// resolveChartColor pattern, not a bespoke/bare chart.
assert(
  dashboardSource.includes("recharts") &&
    dashboardSource.includes("ChartContainer") &&
    dashboardSource.includes("resolveChartColor"),
  "AttendanceReportDashboard uses recharts + ChartContainer + resolveChartColor",
);
assert(
  dashboardSource.includes("<LineChart") &&
    dashboardSource.includes("<BarChart"),
  "AttendanceReportDashboard renders both line and bar chart variants",
);

// Scope Decision 4 - the central correctness property: nothing in the UI
// layer groups by method, only by status/date/level/department.
assert(
  !dashboardSource.toLowerCase().includes("method") &&
    !studentTableSource.toLowerCase().includes("method"),
  "the report UI never groups or filters by recording method - method-agnostic counting is enforced at the RPC layer only",
);

// Subtask 3.4 - search-as-you-type, not a picker/selection flow.
assert(
  studentTableSource.includes("window.setTimeout") &&
    studentTableSource.includes("listStudentAttendanceSummary"),
  "AttendanceStudentReportTable debounces search input against listStudentAttendanceSummary",
);
assert(
  !studentTableSource.includes("onRequestRemove") &&
    !studentTableSource.includes("@/components/ui/dialog"),
  "the student report table is a plain browsing table, not a selection dialog",
);

// Subtask 3.3 - URL-backed filters (docs/rendering-and-interaction-patterns.md).
assert(
  filtersSource.includes("useRouter") && filtersSource.includes("router.push"),
  "AttendanceReportFilters pushes filter changes into the URL, not local-only state",
);

// Subtask 3.5 - a link from /attendance to /attendance/reports, and no new
// sidebar nav entry (Scope Decision 6).
assert(
  attendancePageSource.includes("/attendance/reports"),
  "the attendance page links to /attendance/reports",
);
assert(
  !navGroupsSource.includes("/attendance/reports"),
  "no new tenant-nav-groups.ts entry was added for /attendance/reports (Scope Decision 6)",
);

console.log("Attendance reporting and trends wiring verified.");
