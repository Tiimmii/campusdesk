import { Suspense } from "react";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import {
  listActiveAcademicLevelOptions,
  listActiveDepartmentOptions,
} from "@/features/academic-structure/queries";
import { getCurrentTenantBranding } from "@/features/branding/queries";
import { getAttendanceDashboardSummary } from "@/features/attendance/report-queries";
import { AttendanceReportFilters } from "@/features/attendance/components/attendance-report-filters";
import { AttendanceReportDashboard } from "@/features/attendance/components/attendance-report-dashboard";
import { AttendanceStudentReportTable } from "@/features/attendance/components/attendance-student-report-table";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function firstValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function ReportsFallback() {
  return <PageContentSkeleton />;
}

function TenantAccessUnavailable() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Access unavailable
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        Workspace access is not ready.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Your account is authenticated, but this workspace is not available for
        your profile.
      </p>
    </section>
  );
}

function TenantSuspendedState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Workspace suspended
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        This school workspace is suspended.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Protected school operations are unavailable until Platform reactivates this
        workspace.
      </p>
    </section>
  );
}

function ModuleDisabledState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Module disabled
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        Attendance is not enabled for this school.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Ask a School Administrator to activate the Attendance module.
      </p>
    </section>
  );
}

function defaultFromDate() {
  const date = new Date();
  date.setDate(date.getDate() - 30);
  return date.toISOString().slice(0, 10);
}

function defaultToDate() {
  return new Date().toISOString().slice(0, 10);
}

async function AttendanceReportsPageContent({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: SearchParams;
}) {
  await connection();
  const { tenantSlug } = await params;
  const resolvedSearchParams = await searchParams;

  const context = await resolveTenantContextBySlug(tenantSlug, {
    allowSetupTenant: true,
    allowSuspendedTenant: true,
  });

  if (!context.ok) {
    return <TenantAccessUnavailable />;
  }

  if (context.data.tenant.status === "suspended") {
    return <TenantSuspendedState />;
  }

  // Scope Decision 7 - gated on .read, not .manage: a read-only viewer
  // should still see trends.
  const canRead = context.data.membership.permissionCodes.includes(
    "attendance.record.read",
  );

  if (!canRead) {
    return <TenantAccessUnavailable />;
  }

  if (!context.data.activeModuleSlugs.includes("attendance")) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;

  const fromDate =
    firstValue(resolvedSearchParams.fromDate) ?? defaultFromDate();
  const toDate = firstValue(resolvedSearchParams.toDate) ?? defaultToDate();
  const academicLevelId =
    firstValue(resolvedSearchParams.academicLevelId) ?? "";
  const departmentId = firstValue(resolvedSearchParams.departmentId) ?? "";

  const [academicLevels, departments, branding, summaryResult] =
    await Promise.all([
      listActiveAcademicLevelOptions(tenantId),
      listActiveDepartmentOptions(tenantId),
      getCurrentTenantBranding(tenantId),
      getAttendanceDashboardSummary({
        tenantId,
        tenantSlug,
        fromDate,
        toDate,
        academicLevelId: academicLevelId || null,
        departmentId: departmentId || null,
      }),
    ]);

  return (
    <section className="mx-auto w-full max-w-5xl space-y-6 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Attendance
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Reports &amp; trends
        </h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Attendance summaries at the student, class, department, and
          institution level - combining every recording method.
        </p>
      </div>

      <AttendanceReportFilters
        academicLevelId={academicLevelId}
        academicLevels={academicLevels}
        departmentId={departmentId}
        departments={departments}
        fromDate={fromDate}
        tenantSlug={tenantSlug}
        toDate={toDate}
      />

      {!summaryResult.ok ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          {summaryResult.error.message}
        </p>
      ) : (
        <>
          <AttendanceReportDashboard
            branding={branding}
            summary={summaryResult.data}
          />
          <AttendanceStudentReportTable
            academicLevelId={academicLevelId || null}
            departmentId={departmentId || null}
            fromDate={fromDate}
            tenantId={tenantId}
            tenantSlug={tenantSlug}
            toDate={toDate}
          />
        </>
      )}
    </section>
  );
}

export default function AttendanceReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: SearchParams;
}) {
  return (
    <Suspense fallback={<ReportsFallback />}>
      <AttendanceReportsPageContent
        params={params}
        searchParams={searchParams}
      />
    </Suspense>
  );
}
