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
import { isAssessmentEditable } from "@/features/examinations/assessment-list-query";
import {
  getAssessment,
  getAssessmentTotalPoints,
  listAssessmentQuestions,
  listQuestionBanks,
} from "@/features/examinations/examination-queries";
import { AssessmentQuestionPicker } from "@/features/examinations/components/assessment-question-picker";

function AssessmentQuestionsPageFallback() {
  return <PageContentSkeleton />;
}

async function AssessmentQuestionsPageContent({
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
  const canManage = permissionCodes.includes("examinations.assessment.manage");

  if (!canManage) {
    return <TenantAccessUnavailable />;
  }
  if (!examinationsModuleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  const assessment = await getAssessment(tenantId, assessmentId);
  if (!assessment) {
    notFound();
  }

  const [banks, questions, totalPoints] = await Promise.all([
    listQuestionBanks(tenantId),
    listAssessmentQuestions(tenantId, assessmentId),
    getAssessmentTotalPoints(tenantId, tenantSlug, assessmentId),
  ]);

  return (
    <section className="mx-auto w-full max-w-7xl space-y-6 px-6 py-10 lg:px-8">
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
          Questions — {assessment.title}
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Browse across your question banks, filter by difficulty or type,
          auto-pick, and attach many questions at once.
        </p>
      </div>

      <AssessmentQuestionPicker
        assessment={assessment}
        banks={banks}
        editable={isAssessmentEditable(assessment.status)}
        initialQuestions={questions}
        initialTotalPoints={totalPoints}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
    </section>
  );
}

export default function AssessmentQuestionsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; assessmentId: string }>;
}) {
  return (
    <Suspense fallback={<AssessmentQuestionsPageFallback />}>
      <AssessmentQuestionsPageContent params={params} />
    </Suspense>
  );
}
