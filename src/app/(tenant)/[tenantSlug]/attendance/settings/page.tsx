import { Suspense } from "react";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import {
  getAttendanceNotificationSettings,
  getAttendanceParentVisibilitySetting,
} from "@/features/attendance/notification-settings-actions";
import {
  AttendanceNotificationSettingsForm,
  AttendanceParentVisibilitySettingForm,
} from "@/features/attendance/components/attendance-notification-settings-form";

function SettingsFallback() {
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

async function AttendanceSettingsPageContent({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  await connection();
  const { tenantSlug } = await params;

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

  // Scope Decision 11 - configuring the threshold is a setup/admin
  // action, gated on .manage (unlike Story 13.5's .read-gated reports).
  const canManage = context.data.membership.permissionCodes.includes(
    "attendance.record.manage",
  );

  if (!canManage) {
    return <TenantAccessUnavailable />;
  }

  if (!context.data.activeModuleSlugs.includes("attendance")) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;

  // Independent reads for two distinct settings concerns (Scope Decision
  // 9, Story 13.7) - run concurrently, not sequentially, matching
  // project-context.md's own "independent lookups via Promise.all" rule.
  const [settingsResult, visibilityResult] = await Promise.all([
    getAttendanceNotificationSettings({ tenantId, tenantSlug }),
    getAttendanceParentVisibilitySetting({ tenantId, tenantSlug }),
  ]);

  return (
    <section className="mx-auto w-full max-w-xl space-y-6 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Attendance
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Notification settings
        </h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Choose how many absences within a given number of days trigger an
          attendance pattern alert to Parents and relevant staff.
        </p>
      </div>

      {!settingsResult.ok ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          {settingsResult.error.message}
        </p>
      ) : (
        <AttendanceNotificationSettingsForm
          initialSettings={settingsResult.data}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      )}

      <div className="space-y-2">
        <h2 className="text-xl font-semibold tracking-normal">
          Parent visibility
        </h2>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Control whether parents and guardians can view their own child&apos;s
          attendance record.
        </p>
      </div>

      {!visibilityResult.ok ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          {visibilityResult.error.message}
        </p>
      ) : (
        <AttendanceParentVisibilitySettingForm
          initialSetting={visibilityResult.data}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      )}
    </section>
  );
}

export default function AttendanceSettingsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<SettingsFallback />}>
      <AttendanceSettingsPageContent params={params} />
    </Suspense>
  );
}
