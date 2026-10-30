import { Suspense } from "react";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { AdmissionPeriodsWorkspace } from "@/features/admissions/components/admission-periods-workspace";
import { listAdmissionPeriods } from "@/features/admissions/period-queries";

function AdmissionsHubFallback() {
  // The top progress bar (NextTopLoader, root layout) is the primary
  // loading signal - this neutral skeleton only exists to avoid a blank
  // content flash between the shell rendering and real content arriving.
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
        school.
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
        Admissions is not enabled for this school.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Ask Platform or a School Administrator to activate the Admissions module.
      </p>
    </section>
  );
}

async function AdmissionsHubPageContent({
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

  const permissionCodes = context.data.membership.permissionCodes;
  const admissionsModuleActive =
    context.data.activeModuleSlugs.includes("admissions");

  const canReadRequirements = permissionCodes.some((code) =>
    ["admissions.requirements.read", "admissions.requirements.manage"].includes(
      code,
    ),
  );
  const canReadPeriods = permissionCodes.some((code) =>
    ["admissions.periods.read", "admissions.periods.manage"].includes(code),
  );
  const canManagePeriods = permissionCodes.includes(
    "admissions.periods.manage",
  );
  const canReadApplications = permissionCodes.includes("records.prospect.read");
  // Entrance exams are gated as their own admissions-owned concept requiring
  // BOTH modules active (000091's resolve_admissions_exam_actor), not just
  // Admissions like every other card here.
  const canManageExams =
    permissionCodes.includes("admissions.exam.manage") &&
    context.data.activeModuleSlugs.includes("examinations");

  if (
    !canReadPeriods &&
    !canReadRequirements &&
    !canReadApplications &&
    !canManageExams
  ) {
    return <TenantAccessUnavailable />;
  }

  if (!admissionsModuleActive) {
    return <ModuleDisabledState />;
  }

  const periods = canReadPeriods
    ? await listAdmissionPeriods({
        tenantId: context.data.tenant.id,
        tenantSlug,
      })
    : [];

  return (
    <AdmissionPeriodsWorkspace
      canManageExams={canManageExams}
      canManagePeriods={canManagePeriods}
      canReadApplications={canReadApplications}
      canReadRequirements={canReadRequirements}
      periods={periods}
      tenantId={context.data.tenant.id}
      tenantSlug={tenantSlug}
    />
  );
}

export default function AdmissionsHubPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<AdmissionsHubFallback />}>
      <AdmissionsHubPageContent params={params} />
    </Suspense>
  );
}
