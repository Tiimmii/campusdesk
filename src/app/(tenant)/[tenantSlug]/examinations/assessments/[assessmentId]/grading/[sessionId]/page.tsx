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
import { getAssessmentSessionForGrading } from "@/features/examinations/assessment-grading-actions";
import { AssessmentGradingForm } from "@/features/examinations/components/assessment-grading-form";

function GradingSessionFallback() {
  return <PageContentSkeleton />;
}

async function GradingSessionContent({
  params,
}: {
  params: Promise<{
    tenantSlug: string;
    assessmentId: string;
    sessionId: string;
  }>;
}) {
  await connection();
  const { tenantSlug, assessmentId, sessionId } = await params;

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
  const result = await getAssessmentSessionForGrading(
    tenantId,
    tenantSlug,
    sessionId,
  );

  if (!result.ok) {
    notFound();
  }

  const session = result.data;
  const answeredCount = session.questions.filter(
    (question) => question.answerId !== null,
  ).length;

  return (
    <section className="mx-auto w-full max-w-4xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <Link
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={`/${tenantSlug}/examinations/assessments/${assessmentId}/grading`}
        >
          ← Back to grading queue
        </Link>
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Examinations
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          {session.assessmentTitle} — {session.studentName}
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Submitted{" "}
          {session.submittedAt
            ? new Date(session.submittedAt).toLocaleString()
            : "—"}
          . {answeredCount} of {session.questions.length} questions answered.
          Current total: {session.totalScore ?? "not fully graded yet"}
        </p>
      </div>

      <AssessmentGradingForm
        session={session}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
    </section>
  );
}

export default function GradingSessionPage({
  params,
}: {
  params: Promise<{
    tenantSlug: string;
    assessmentId: string;
    sessionId: string;
  }>;
}) {
  return (
    <Suspense fallback={<GradingSessionFallback />}>
      <GradingSessionContent params={params} />
    </Suspense>
  );
}
