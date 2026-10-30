import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { fetchAdmissionsExamPackages } from "@/features/admissions/exam-package-list-query";
import { getAdmissionsExamPackageResults } from "@/features/admissions/exam-package-results-actions";
import { ExamPackageResultsTable } from "@/features/admissions/components/exam-package-results-table";

function ExamPackageResultsPageFallback() {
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
        Admissions and Examinations must both be enabled for this school.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Ask Platform or a School Administrator to activate both modules.
      </p>
    </section>
  );
}

async function ExamPackageResultsContent({
  params,
}: {
  params: Promise<{ tenantSlug: string; packageId: string }>;
}) {
  await connection();
  const { tenantSlug, packageId } = await params;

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
  const canManage = permissionCodes.includes("admissions.exam.manage");

  if (!canManage) {
    return <TenantAccessUnavailable />;
  }
  if (
    !context.data.activeModuleSlugs.includes("admissions") ||
    !context.data.activeModuleSlugs.includes("examinations")
  ) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  const supabase = await createServerSupabaseClient();
  const examPackages = await fetchAdmissionsExamPackages(supabase, tenantId);
  const examPackage = examPackages.find(
    (candidate) => candidate.id === packageId,
  );

  if (!examPackage) {
    notFound();
  }

  const result = await getAdmissionsExamPackageResults(
    tenantId,
    tenantSlug,
    packageId,
  );
  if (!result.ok) {
    notFound();
  }

  return (
    <section className="mx-auto w-full max-w-6xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <Link
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={`/${tenantSlug}/admissions/exam-packages`}
        >
          ← Back to exam packages
        </Link>
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Admissions
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Results — {examPackage.title}
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          One row per prospect, one column per exam in this package. Each exam
          is judged against its own passing score - there is no combined score
          across exams.
        </p>
      </div>

      <ExamPackageResultsTable
        canManage={canManage}
        packageTitle={examPackage.title}
        results={result.data.results}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
    </section>
  );
}

export default function ExamPackageResultsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; packageId: string }>;
}) {
  return (
    <Suspense fallback={<ExamPackageResultsPageFallback />}>
      <ExamPackageResultsContent params={params} />
    </Suspense>
  );
}
