import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import {
  getOwnLinkedStudentAttendanceLog,
  getOwnLinkedStudentsAttendanceSummary,
} from "@/features/attendance/own-attendance-queries";
import { OwnAttendanceSummary } from "@/features/attendance/components/own-attendance-summary";
import { OwnAttendanceLog } from "@/features/attendance/components/own-attendance-log";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function firstValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function MyAttendanceFallback() {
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

// Scope Decision 8/AC1 - deliberately the SAME terminal state regardless of
// the underlying reason (visibility disabled, no resolvable guardian
// account, or genuinely zero linked students) - own-attendance-queries.ts's
// own null/empty-on-error convention never surfaces which one it was, and
// my-fees/page.tsx's own identical `!summary && categoryBreakdown.length
// === 0` check makes the same deliberate non-distinction. Never a raw
// error either way.
function NotAvailableState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Not available
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        No attendance information to show.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        This page isn&rsquo;t available for your account right now.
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

async function ParentAttendance({
  tenantId,
  tenantSlug,
  fromDate,
  toDate,
  studentId,
}: {
  tenantId: string;
  tenantSlug: string;
  fromDate: string;
  toDate: string;
  studentId: string;
}) {
  const summary = await getOwnLinkedStudentsAttendanceSummary(
    tenantId,
    tenantSlug,
    fromDate,
    toDate,
  );

  if (summary.length === 0) {
    return <NotAvailableState />;
  }

  // Scope Decision 6 - auto-select when there's only one linked child;
  // otherwise the parent picks one via OwnAttendanceSummary's own cards
  // (a ?studentId= URL param, same useTransition-driven navigation as the
  // date range filter below).
  //
  // Code review fix: a stale/forged ?studentId= (e.g. a child removed from
  // this guardian's links, or a value from a different date range that no
  // longer has any record) used to short-circuit the `||` below even when
  // it matched nothing in `summary`, silently bypassing single-child
  // auto-select and showing no log at all. Only trust it when it actually
  // names one of this guardian's own currently-returned children.
  const requestedStudentId = summary.some((row) => row.studentId === studentId)
    ? studentId
    : "";
  const selectedStudentId =
    requestedStudentId || (summary.length === 1 ? summary[0].studentId : "");
  const selectedStudent = summary.find(
    (row) => row.studentId === selectedStudentId,
  );

  const log = selectedStudent
    ? await getOwnLinkedStudentAttendanceLog(
        tenantId,
        tenantSlug,
        selectedStudent.studentId,
        fromDate,
        toDate,
      )
    : null;

  return (
    <section className="mx-auto w-full max-w-3xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <Link
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={`/${tenantSlug}`}
        >
          ← Back to dashboard
        </Link>
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Attendance
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          My attendance
        </h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Summary totals and a day-by-day log for each of your linked children,
          for a date range you choose.
        </p>
      </div>

      <OwnAttendanceSummary
        fromDate={fromDate}
        rows={summary}
        selectedStudentId={selectedStudent?.studentId ?? null}
        tenantSlug={tenantSlug}
        toDate={toDate}
      />

      {selectedStudent ? (
        <OwnAttendanceLog
          entries={log ?? []}
          studentName={`${selectedStudent.firstName} ${selectedStudent.lastName}`}
        />
      ) : null}
    </section>
  );
}

async function MyAttendancePageContent({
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

  if (!context.data.activeModuleSlugs.includes("attendance")) {
    return <ModuleDisabledState />;
  }

  const roleTemplateSlug = context.data.membership.roleTemplateSlug;
  const tenantId = context.data.tenant.id;

  // No student-role branch (Dev Notes, Scope Decision 1's own note) - a
  // student viewing their own attendance is a plausible future extension,
  // not asked for in this story's AC.
  if (roleTemplateSlug !== "parent_guardian") {
    return <NotAvailableState />;
  }

  const fromDate =
    firstValue(resolvedSearchParams.fromDate) ?? defaultFromDate();
  const toDate = firstValue(resolvedSearchParams.toDate) ?? defaultToDate();
  const studentId = firstValue(resolvedSearchParams.studentId) ?? "";

  return (
    <ParentAttendance
      fromDate={fromDate}
      studentId={studentId}
      tenantId={tenantId}
      tenantSlug={tenantSlug}
      toDate={toDate}
    />
  );
}

export default function MyAttendancePage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: SearchParams;
}) {
  return (
    <Suspense fallback={<MyAttendanceFallback />}>
      <MyAttendancePageContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
