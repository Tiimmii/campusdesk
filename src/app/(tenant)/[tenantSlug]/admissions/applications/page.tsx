import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { PageContentSkeleton } from "@/components/app/loading-states";
import { Button } from "@/components/ui/button";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import {
  applicationListHref,
  parseApplicationListParams,
} from "@/features/admissions/application-filters";
import { AdmissionsApplicationsSection } from "@/features/admissions/components/admissions-applications-section";
import {
  listAdmissionPeriods,
  selectAdmissionPeriod,
} from "@/features/admissions/period-queries";
type SearchParams = Promise<Record<string, string | string[] | undefined>>;
function State({
  eyebrow,
  title,
  body,
}: {
  eyebrow: string;
  title: string;
  body: string;
}) {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        {eyebrow}
      </p>
      <h1 className="text-3xl font-semibold">{title}</h1>
      <p className="text-sm leading-6 text-muted-foreground">{body}</p>
    </section>
  );
}
async function Content({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: SearchParams;
}) {
  await connection();
  const { tenantSlug } = await params;
  const context = await resolveTenantContextBySlug(tenantSlug, {
    allowSetupTenant: true,
    allowSuspendedTenant: true,
  });
  if (!context.ok)
    return (
      <State
        eyebrow="Access unavailable"
        title="Workspace access is not ready."
        body="Your account cannot access this workspace."
      />
    );
  if (context.data.tenant.status === "suspended")
    return (
      <State
        eyebrow="Workspace suspended"
        title="This school workspace is suspended."
        body="Protected school operations are unavailable."
      />
    );
  const codes = context.data.membership.permissionCodes;
  const admissionsModuleActive =
    context.data.activeModuleSlugs.includes("admissions");
  const recordsModuleActive =
    context.data.activeModuleSlugs.includes("records");
  const canRead = codes.includes("records.prospect.read");
  const canManage = codes.includes("records.prospect.manage");
  const canConvert = codes.includes("admissions.conversion.manage");
  const canManageStudents = codes.includes("records.student.manage");
  const canReadGuardians = codes.includes("records.guardian.read");
  if (!canRead)
    return (
      <State
        eyebrow="Access unavailable"
        title="Application review is unavailable."
        body="Your role does not include prospect review permission."
      />
    );
  if (!admissionsModuleActive)
    return (
      <State
        eyebrow="Module disabled"
        title="Admissions is not enabled."
        body="Activate the Admissions module to review applications."
      />
    );
  if (!recordsModuleActive)
    return (
      <State
        eyebrow="Records required"
        title="Application records are unavailable."
        body="Admissions review depends on the Records module. Activate Records to view prospect applications."
      />
    );
  const parsedListParams = parseApplicationListParams(await searchParams);
  const periods = await listAdmissionPeriods({
    tenantId: context.data.tenant.id,
    tenantSlug,
  });
  const selectedPeriod = selectAdmissionPeriod(
    periods,
    parsedListParams.periodId,
  );
  if (!selectedPeriod)
    return (
      <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
        <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
          Admissions
        </p>
        <h1 className="text-3xl font-semibold">
          Create an admission period first.
        </h1>
        <p className="text-sm leading-6 text-muted-foreground">
          Applications are reviewed inside an admission period so different
          intakes never mix.
        </p>
        <Button asChild className="w-fit">
          <Link href={`/${tenantSlug}/admissions`}>
            Manage admission periods
          </Link>
        </Button>
      </section>
    );
  if (
    parsedListParams.periodId &&
    parsedListParams.periodId !== selectedPeriod.id
  ) {
    redirect(
      applicationListHref(tenantSlug, {
        ...parsedListParams,
        periodId: selectedPeriod.id,
      }),
    );
  }
  const listParams = {
    ...parsedListParams,
    periodId: selectedPeriod.id,
  };
  return (
    <section className="mx-auto w-full max-w-7xl space-y-8 px-6 py-10 lg:px-8">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="space-y-2">
          <p className="text-sm font-semibold uppercase text-primary">
            Admissions
          </p>
          <h1 className="text-3xl font-semibold">Applications review</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Review submitted application data, completeness, eligibility,
            decisions, guardians, and audit history.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href={`/${tenantSlug}/admissions`}>Back to admissions</Link>
        </Button>
      </div>
      <AdmissionsApplicationsSection
        tenantId={context.data.tenant.id}
        tenantSlug={tenantSlug}
        params={listParams}
        canManage={canManage}
        canConvert={canConvert}
        canManageStudents={canManageStudents}
        conversionScope={context.data.membership.scope}
        canReadGuardians={canReadGuardians}
        periods={periods}
        selectedPeriod={selectedPeriod}
      />
    </section>
  );
}
export default function Page({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: SearchParams;
}) {
  return (
    <Suspense fallback={<PageContentSkeleton />}>
      <Content params={params} searchParams={searchParams} />
    </Suspense>
  );
}
