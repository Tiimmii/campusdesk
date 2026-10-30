import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { ExamPackageWorkspace } from "@/features/admissions/components/exam-package-workspace";
import {
  fetchAdmissionPeriodOptions,
  fetchAdmissionsExamPackages,
} from "@/features/admissions/exam-package-list-query";

function ExamPackagesPageFallback() {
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

// Requires BOTH Admissions and Examinations active, same as the exams page -
// packages reference admissions_exams rows, which are themselves gated on
// both modules.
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

async function ExamPackagesPageContent({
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
  const [examPackages, admissionPeriodOptions] = await Promise.all([
    fetchAdmissionsExamPackages(supabase, tenantId),
    fetchAdmissionPeriodOptions(supabase, tenantId),
  ]);

  return (
    <section className="mx-auto w-full max-w-6xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <Link
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={`/${tenantSlug}/admissions`}
        >
          ← Back to admissions
        </Link>
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Admissions
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Exam packages
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Group entrance exams together for one admission cycle so they can be
          assigned to a batch of prospects and reviewed as a set.
        </p>
      </div>

      <ExamPackageWorkspace
        admissionPeriodOptions={admissionPeriodOptions}
        canManage={canManage}
        initialExamPackages={examPackages}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
    </section>
  );
}

export default function ExamPackagesPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<ExamPackagesPageFallback />}>
      <ExamPackagesPageContent params={params} />
    </Suspense>
  );
}
