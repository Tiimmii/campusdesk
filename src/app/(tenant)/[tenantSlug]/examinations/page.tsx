import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { getCurrentTenantBranding } from "@/features/branding/queries";
import {
  GOOGLE_FONTS_HREF,
  resolveFontStack,
} from "@/features/branding/font-stacks";
import { getAssessmentPerformanceOverview } from "@/features/examinations/assessment-performance-queries";
import { ExaminationsDashboard } from "@/features/examinations/components/examinations-dashboard";
import {
  ModuleDisabledState,
  TenantAccessUnavailable,
  TenantSuspendedState,
} from "@/features/examinations/components/examinations-page-states";

function ExaminationsPageFallback() {
  return <PageContentSkeleton />;
}

async function ExaminationsPageContent({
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
  const canReadQuestionBanks = permissionCodes.includes(
    "examinations.question_bank.read",
  );
  const canReadAssessments = permissionCodes.includes(
    "examinations.assessment.read",
  );
  const canApprove = permissionCodes.includes(
    "examinations.assessment.approve",
  );

  // /examinations is the shared entry point for every Examinations-permitted
  // role - the bar to enter is "holds either read permission at all"; each
  // card below is then independently gated on its own specific permission,
  // matching the fine-grained-permission convention Finance's /finance hub
  // already established.
  if (!canReadQuestionBanks && !canReadAssessments) {
    return <TenantAccessUnavailable />;
  }

  if (!examinationsModuleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  // Same degrade-gracefully shape as /finance's own dashboard fetch - a
  // transient RPC failure must never take the whole shared hub down for
  // every Examinations-permitted role, not just canReadAssessments holders.
  const [performance, branding] = await Promise.all([
    canReadAssessments
      ? getAssessmentPerformanceOverview(tenantId, tenantSlug).catch(
          (error) => {
            console.error(
              `[examinations] performance overview failed for tenant ${tenantId}:`,
              error,
            );
            return null;
          },
        )
      : Promise.resolve(null),
    getCurrentTenantBranding(tenantId),
  ]);

  const fontStack = resolveFontStack(branding.fontFamily);

  return (
    <>
      {fontStack ? <link href={GOOGLE_FONTS_HREF} rel="stylesheet" /> : null}
      <section
        className="mx-auto w-full max-w-6xl space-y-6 px-6 py-10 lg:px-8"
        style={fontStack ? { fontFamily: fontStack } : undefined}
      >
        <div className="space-y-2">
          <p
            className="text-sm font-semibold uppercase tracking-normal text-primary"
            style={
              branding.primaryColor
                ? { color: branding.primaryColor }
                : undefined
            }
          >
            Examinations
          </p>
          <h1 className="text-3xl font-semibold tracking-normal">
            Examinations
          </h1>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            Question banks and assessments within your assigned academic scope.
          </p>
        </div>

        {canReadAssessments ? (
          performance?.ok ? (
            <ExaminationsDashboard
              branding={branding}
              canApprove={canApprove}
              currentProfileId={context.data.actor.profileId}
              rows={performance.data.rows}
            />
          ) : (
            <div className="rounded-lg border p-4 text-sm text-muted-foreground">
              Couldn&apos;t load the dashboard overview right now. Try
              refreshing the page.
            </div>
          )
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {canReadQuestionBanks ? (
            <Link
              className="block rounded-lg border p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              href={`/${tenantSlug}/examinations/question-banks`}
            >
              <h2 className="font-semibold">Question banks</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Reusable multiple-choice, true/false, and short-answer
                questions.
              </p>
            </Link>
          ) : null}
          {canReadAssessments ? (
            <Link
              className="block rounded-lg border p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              href={`/${tenantSlug}/examinations/assessments`}
            >
              <h2 className="font-semibold">Assessments</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Assessments built from academic structures and question banks.
              </p>
            </Link>
          ) : null}
          {canReadAssessments ? (
            <Link
              className="block rounded-lg border p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              href={`/${tenantSlug}/examinations/performance`}
            >
              <h2 className="font-semibold">Performance</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Graded results across assessments, filterable by class and
                department.
              </p>
            </Link>
          ) : null}
        </div>
      </section>
    </>
  );
}

export default function ExaminationsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<ExaminationsPageFallback />}>
      <ExaminationsPageContent params={params} />
    </Suspense>
  );
}
