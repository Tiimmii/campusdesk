import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import {
  ModuleDisabledState,
  TenantAccessUnavailable,
  TenantSuspendedState,
} from "@/features/examinations/components/examinations-page-states";
import { listAssessments } from "@/features/examinations/examination-queries";
import { listAssessmentSubmissionsForGrading } from "@/features/examinations/assessment-grading-actions";
import { GradingQueueTable } from "@/features/examinations/components/grading-queue-table";

function GradingQueueFallback() {
  return <PageContentSkeleton />;
}

async function GradingQueueContent({
  params,
}: {
  params: Promise<{ tenantSlug: string; assessmentId: string }>;
}) {
  await connection();
  const { tenantSlug, assessmentId } = await params;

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
  const canGrade = permissionCodes.includes("examinations.assessment.grade");

  if (!canGrade) {
    return <TenantAccessUnavailable />;
  }
  if (!examinationsModuleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  const assessments = await listAssessments(tenantId);
  const assessment = assessments.find((a) => a.id === assessmentId);

  if (!assessment) {
    notFound();
  }

  const result = await listAssessmentSubmissionsForGrading(
    tenantId,
    tenantSlug,
    assessmentId,
  );
  // Code review fix: a failure (e.g. FORBIDDEN for an out-of-scope
  // teacher) previously rendered identically to "no submissions yet" -
  // masking an authorization error as an empty state. Match the sibling
  // detail page's notFound() on the same failure instead.
  if (!result.ok) {
    notFound();
  }
  const submissions = result.data.submissions;

  return (
    <section className="mx-auto w-full max-w-5xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <Link
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={`/${tenantSlug}/examinations/assessments`}
        >
          ← Back to assessments
        </Link>
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Examinations
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Grade submissions — {assessment.title}
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Only submitted attempts appear here. Objective questions are
          auto-graded on submission; short-answer questions need a manual score
          and optional feedback.
        </p>
      </div>

      <GradingQueueTable
        assessmentId={assessmentId}
        assessmentTitle={assessment.title}
        submissions={submissions}
        tenantSlug={tenantSlug}
      />
    </section>
  );
}

export default function GradingQueuePage({
  params,
}: {
  params: Promise<{ tenantSlug: string; assessmentId: string }>;
}) {
  return (
    <Suspense fallback={<GradingQueueFallback />}>
      <GradingQueueContent params={params} />
    </Suspense>
  );
}
