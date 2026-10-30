import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { AssessmentWorkspace } from "@/features/examinations/components/assessment-workspace";
import {
  ModuleDisabledState,
  TenantAccessUnavailable,
  TenantSuspendedState,
} from "@/features/examinations/components/examinations-page-states";
import {
  listAssessments,
  listExaminationAcademicOptions,
} from "@/features/examinations/examination-queries";

function AssessmentsPageFallback() {
  return <PageContentSkeleton />;
}

async function AssessmentsPageContent({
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
  const canManage = permissionCodes.includes("examinations.assessment.manage");
  const canSupportSessions = permissionCodes.includes(
    "examinations.assessment_session.support",
  );
  const canGrade = permissionCodes.includes("examinations.assessment.grade");
  const canPublish = permissionCodes.includes(
    "examinations.assessment.publish",
  );
  const canApprove = permissionCodes.includes(
    "examinations.assessment.approve",
  );

  if (!canRead) {
    return <TenantAccessUnavailable />;
  }

  if (!examinationsModuleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  const [academicOptions, assessments] = await Promise.all([
    listExaminationAcademicOptions(tenantId),
    listAssessments(tenantId),
  ]);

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
        <h1 className="text-3xl font-semibold tracking-normal">Assessments</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Build assessments from your academic structures and question banks
          within your assigned scope.
        </p>
      </div>

      <AssessmentWorkspace
        academicOptions={academicOptions}
        canApprove={canApprove}
        canGrade={canGrade}
        canManage={canManage}
        canPublish={canPublish}
        canSupportSessions={canSupportSessions}
        currentProfileId={context.data.actor.profileId}
        initialAssessments={assessments}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
    </section>
  );
}

export default function AssessmentsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<AssessmentsPageFallback />}>
      <AssessmentsPageContent params={params} />
    </Suspense>
  );
}
