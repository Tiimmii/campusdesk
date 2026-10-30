import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { getAdmissionsExamSessionForGrading } from "@/features/admissions/exam-grading-actions";
import { AdmissionsExamGradingForm } from "@/features/admissions/components/admissions-exam-grading-form";

function GradingSessionPageFallback() {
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

async function GradingSessionContent({
  params,
}: {
  params: Promise<{
    tenantSlug: string;
    examId: string;
    sessionId: string;
  }>;
}) {
  await connection();
  const { tenantSlug, examId, sessionId } = await params;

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
  const result = await getAdmissionsExamSessionForGrading(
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
          href={`/${tenantSlug}/admissions/exams/${examId}/grading`}
        >
          ← Back to grading queue
        </Link>
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Admissions
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          {session.examTitle} — {session.prospectName}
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

      <AdmissionsExamGradingForm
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
    examId: string;
    sessionId: string;
  }>;
}) {
  return (
    <Suspense fallback={<GradingSessionPageFallback />}>
      <GradingSessionContent params={params} />
    </Suspense>
  );
}
