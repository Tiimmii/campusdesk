import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { Button } from "@/components/ui/button";
import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import {
  ModuleDisabledState,
  TenantAccessUnavailable,
  TenantSuspendedState,
} from "@/features/examinations/components/examinations-page-states";
import { listStudentOpenAssessments } from "@/features/examinations/assessment-session-actions";

function MyAssessmentsFallback() {
  return <PageContentSkeleton />;
}

// Mirrors /examinations/results' own ResultsUnavailableState precedent -
// deliberately neutral, since by the time this renders, tenant/module
// checks have already passed and the only realistic remaining causes are
// "not a student" or a rare profile edge case.
function AssessmentsUnavailableState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Not available
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        No assessments to show.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        This page isn&rsquo;t available for your account right now.
      </p>
    </section>
  );
}

function formatWindow(opensAt: string | null, closesAt: string | null) {
  if (!opensAt || !closesAt) return null;
  const formatter = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return `${formatter.format(new Date(opensAt))} – ${formatter.format(new Date(closesAt))}`;
}

async function MyAssessmentsPageContent({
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

  const examinationsModuleActive =
    context.data.activeModuleSlugs.includes("examinations");
  if (!examinationsModuleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  const result = await listStudentOpenAssessments(tenantId, tenantSlug);

  // No permission is required beyond having a linked student account -
  // mirrors listPublishedAssessmentResults' own precedent exactly.
  if (!result.ok) {
    return <AssessmentsUnavailableState />;
  }

  const assessments = result.data.assessments;

  return (
    <section className="mx-auto w-full max-w-4xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <Link
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={`/${tenantSlug}`}
        >
          ← Back to dashboard
        </Link>
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Examinations
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          My assessments
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Assessments currently open for you to sit. Assessments marked
          &ldquo;access code only&rdquo; won&rsquo;t appear here - your school
          will give you a code and PIN for those separately.
        </p>
      </div>

      {assessments.length === 0 ? (
        <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
          No assessments are currently open for you.
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {assessments.map((assessment) => {
            const window = formatWindow(
              assessment.scheduledOpensAt,
              assessment.scheduledClosesAt,
            );
            return (
              <div
                className="flex flex-col gap-3 rounded-lg border p-4"
                key={assessment.id}
              >
                <div className="space-y-1">
                  <p className="font-medium">{assessment.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {assessment.durationMinutes} min
                    {window ? ` · Open ${window}` : null}
                  </p>
                </div>
                <Button asChild className="self-start" size="sm">
                  <Link href={`/exam/${tenantSlug}/${assessment.id}`}>
                    Start
                  </Link>
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default function MyAssessmentsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<MyAssessmentsFallback />}>
      <MyAssessmentsPageContent params={params} />
    </Suspense>
  );
}
