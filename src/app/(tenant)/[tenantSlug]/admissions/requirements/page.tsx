import { Suspense } from "react";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import {
  listAdmissionRequirementPeriodOptions,
  listAdmissionsRequirements,
  resolveAdmissionRequirementPeriodSelection,
} from "@/features/admissions/queries";
import { AdmissionsRequirementsList } from "@/features/admissions/components/admissions-requirements-list";

function AdmissionsRequirementsFallback() {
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

async function AdmissionsRequirementsPageContent({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<{ period?: string | string[] }>;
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

  const permissionCodes = context.data.membership.permissionCodes;
  const admissionsModuleActive =
    context.data.activeModuleSlugs.includes("admissions");

  const canRead = permissionCodes.some((code) =>
    ["admissions.requirements.read", "admissions.requirements.manage"].includes(
      code,
    ),
  );
  const canManage = permissionCodes.includes("admissions.requirements.manage");

  if (!canRead) {
    return <TenantAccessUnavailable />;
  }

  if (!admissionsModuleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  const periods = await listAdmissionRequirementPeriodOptions({
    tenantId,
    tenantSlug,
  });
  const periodParam = Array.isArray(resolvedSearchParams.period)
    ? resolvedSearchParams.period[0]
    : resolvedSearchParams.period;
  const { selectedPeriod, availableSourcePeriods, invalidRequestedPeriod } =
    resolveAdmissionRequirementPeriodSelection({
      periods,
      requestedPeriodId: periodParam,
    });
  const requirements = selectedPeriod
    ? await listAdmissionsRequirements({
        tenantId,
        admissionPeriodId: selectedPeriod.id,
      })
    : [];

  return (
    <section className="mx-auto w-full max-w-5xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Admissions
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Application requirements
        </h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Configure the fields, documents, and questions the public admissions
          application must collect for the selected admission period.
        </p>
      </div>

      <AdmissionsRequirementsList
        availableSourcePeriods={availableSourcePeriods}
        canManage={canManage}
        periods={periods}
        requirements={requirements}
        selectedPeriod={selectedPeriod}
        invalidRequestedPeriod={invalidRequestedPeriod}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
    </section>
  );
}

export default function AdmissionsRequirementsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<{ period?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<AdmissionsRequirementsFallback />}>
      <AdmissionsRequirementsPageContent
        params={params}
        searchParams={searchParams}
      />
    </Suspense>
  );
}
