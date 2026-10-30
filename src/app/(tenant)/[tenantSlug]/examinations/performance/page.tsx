import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import {
  ModuleDisabledState,
  TenantAccessUnavailable,
  TenantSuspendedState,
} from "@/features/examinations/components/examinations-page-states";
import { getAssessmentPerformanceOverview } from "@/features/examinations/assessment-performance-queries";
import { AssessmentPerformanceTable } from "@/features/examinations/components/assessment-performance-table";

function PerformancePageFallback() {
  return <PageContentSkeleton />;
}

async function PerformancePageContent({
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
  const examinationsModuleActive =
    context.data.activeModuleSlugs.includes("examinations");
  const canRead = permissionCodes.includes("examinations.assessment.read");

  if (!canRead) {
    return <TenantAccessUnavailable />;
  }

  if (!examinationsModuleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  const result = await getAssessmentPerformanceOverview(tenantId, tenantSlug);

  if (!result.ok) {
    return <TenantAccessUnavailable />;
  }

  return (
    <section className="mx-auto w-full max-w-6xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <Link
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={`/${tenantSlug}/examinations`}
        >
          ← Back to examinations
        </Link>
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Examinations
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">Performance</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Graded results across your assessments, filterable by class and
          department. Open an assessment&rsquo;s grading queue for a per-student
          breakdown.
        </p>
      </div>

      <AssessmentPerformanceTable
        rows={result.data.rows}
        tenantSlug={tenantSlug}
      />
    </section>
  );
}

export default function PerformancePage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<PerformancePageFallback />}>
      <PerformancePageContent params={params} />
    </Suspense>
  );
}
