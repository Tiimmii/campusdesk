import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { Button } from "@/components/ui/button";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import {
  listActiveAcademicLevelOptions,
  listActiveDepartmentOptions,
  listActiveSubjectOptions,
} from "@/features/academic-structure/queries";
import { getSubjectHasEnrollment } from "@/features/academic-structure/subject-enrollment-actions";
import {
  listAttendanceDevices,
  loadAttendanceSession,
} from "@/features/attendance/queries";
import { AttendanceSlotPicker } from "@/features/attendance/components/attendance-slot-picker";
import { AttendanceRosterForm } from "@/features/attendance/components/attendance-roster-form";
import { AttendanceModeToggle } from "@/features/attendance/components/attendance-mode-toggle";
import { AttendanceQrScanPanel } from "@/features/attendance/components/attendance-qr-scan-panel";
import { AttendanceDevicesSection } from "@/features/attendance/components/attendance-devices-section";
import { AttendanceDeviceSimulatorPanel } from "@/features/attendance/components/attendance-device-simulator-panel";
import { AttendanceFingerprintSection } from "@/features/attendance/components/attendance-fingerprint-section";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function firstValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function AttendanceFallback() {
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

async function AttendancePageContent({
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

  const canRead = context.data.membership.permissionCodes.some((code) =>
    ["attendance.record.read", "attendance.record.manage"].includes(code),
  );
  const canManage = context.data.membership.permissionCodes.includes(
    "attendance.record.manage",
  );

  if (!canRead) {
    return <TenantAccessUnavailable />;
  }

  if (!context.data.activeModuleSlugs.includes("attendance")) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;

  const [subjects, academicLevels, departments] = await Promise.all([
    listActiveSubjectOptions(tenantId),
    listActiveAcademicLevelOptions(tenantId),
    listActiveDepartmentOptions(tenantId),
  ]);

  const subjectId = firstValue(resolvedSearchParams.subjectId) ?? "";
  const academicLevelId =
    firstValue(resolvedSearchParams.academicLevelId) ?? "";
  const departmentId = firstValue(resolvedSearchParams.departmentId) ?? "";
  const sessionDate =
    firstValue(resolvedSearchParams.sessionDate) ??
    new Date().toISOString().slice(0, 10);

  // Story 3.6 - an enrollment-backed subject's URL omits academicLevelId
  // entirely (Scope Decision 7), so "no level in the URL" is only a valid,
  // loadable slot when the chosen subject actually has enrollment data -
  // otherwise it just means "level not chosen yet."
  let subjectHasEnrollment = false;
  if (subjectId) {
    const enrollmentCheck = await getSubjectHasEnrollment(tenantId, subjectId);
    subjectHasEnrollment =
      enrollmentCheck.ok && enrollmentCheck.data.hasEnrollment;
  }
  const hasSlot = Boolean(
    subjectId && sessionDate && (academicLevelId || subjectHasEnrollment),
  );
  const rawMode = firstValue(resolvedSearchParams.mode);
  // Live follow-up (2026-10-03): fingerprint capture deferred entirely -
  // no scanner-vendor integration exists or is scoped yet (see
  // deferred-work.md's "s17-4 live follow-up" entry) - ?mode=fingerprint
  // now downgrades to manual unconditionally, not just for a .read-only
  // user, since the whole mode is "coming soon" for everyone right now.
  const mode =
    rawMode === "fingerprint"
      ? "manual"
      : rawMode === "scan"
        ? "scan"
        : "manual";

  const session = hasSlot
    ? await loadAttendanceSession(
        tenantId,
        tenantSlug,
        subjectId,
        academicLevelId || null,
        departmentId || null,
        sessionDate,
      )
    : null;

  // Code review fix: this used to collapse a genuine query failure (RPC
  // not yet pushed, transient error, permission misconfiguration) into
  // the exact same UI state as "zero devices" via `?? []` - keep the
  // null-on-error distinct so AttendanceDevicesSection can show a real
  // error state instead of a misleading empty one.
  const devices = canManage
    ? await listAttendanceDevices(tenantId, tenantSlug)
    : [];

  return (
    <section className="mx-auto w-full max-w-4xl space-y-6 px-6 py-10 lg:px-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <p className="text-sm font-semibold uppercase tracking-normal text-primary">
            Attendance
          </p>
          <h1 className="text-3xl font-semibold tracking-normal">
            Record attendance
          </h1>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Pick a subject, level, and date to mark or correct today&apos;s
            attendance - no advance scheduling needed.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {/* Scope Decision 7 (Story 13.5) - read-only view, gated on
              canRead not canManage, mirrors the reports route's own gate. */}
          {canRead ? (
            <Button asChild variant="outline">
              <Link href={`/${tenantSlug}/attendance/reports`}>
                View reports
              </Link>
            </Button>
          ) : null}
          {/* Scope Decision 11 (Story 13.6) - configuring the threshold is
              a setup/admin action, gated on canManage. */}
          {canManage ? (
            <Button asChild variant="outline">
              <Link href={`/${tenantSlug}/attendance/settings`}>
                Notification settings
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      <AttendanceSlotPicker
        academicLevelId={academicLevelId}
        academicLevels={academicLevels}
        departmentId={departmentId}
        departments={departments}
        sessionDate={sessionDate}
        subjectId={subjectId}
        subjects={subjects}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />

      {!hasSlot ? (
        <p className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
          Choose a subject, academic level, and date above to load the class
          roster.
        </p>
      ) : session === null ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          Couldn&apos;t load this class - refresh to try again.
        </p>
      ) : (
        <>
          <AttendanceModeToggle
            canUseFingerprint={canManage}
            mode={mode}
            tenantSlug={tenantSlug}
          />

          {mode === "scan" ? (
            <AttendanceQrScanPanel
              academicLevelId={academicLevelId || null}
              departmentId={departmentId || null}
              // Slot-keyed key, same reasoning as AttendanceRosterForm
              // below - a fresh scan session (empty "scanned so far" list)
              // per slot, not carried over from a previous class.
              key={`scan-${subjectId}-${academicLevelId}-${departmentId}-${sessionDate}`}
              sessionDate={sessionDate}
              subjectId={subjectId}
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />
          ) : (
            <AttendanceRosterForm
              academicLevelId={academicLevelId || null}
              departmentId={departmentId || null}
              // Code review fix: without a key tied to the slot, switching
              // subject/level/department/date via the picker re-renders the
              // SAME component instance - its `marks` state (seeded once via
              // useState's lazy initializer) never resyncs to the new roster,
              // so stale marks from the previous slot could be submitted
              // alongside the new one. A slot-keyed key forces a full remount
              // (fresh state) on every slot change instead.
              key={`manual-${subjectId}-${academicLevelId}-${departmentId}-${sessionDate}`}
              roster={session.roster}
              sessionDate={sessionDate}
              subjectId={subjectId}
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />
          )}
        </>
      )}

      {canManage ? (
        <AttendanceDevicesSection
          academicLevels={academicLevels}
          departments={departments}
          devices={devices}
          subjects={subjects}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}

      {canManage ? <AttendanceFingerprintSection /> : null}

      {canManage && process.env.NODE_ENV !== "production" ? (
        <AttendanceDeviceSimulatorPanel />
      ) : null}
    </section>
  );
}

export default function AttendancePage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: SearchParams;
}) {
  return (
    <Suspense fallback={<AttendanceFallback />}>
      <AttendancePageContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
