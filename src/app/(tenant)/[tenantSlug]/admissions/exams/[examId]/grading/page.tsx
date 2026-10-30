import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { fetchAdmissionsExams } from "@/features/admissions/exam-list-query";
import { listAdmissionsExamSubmissionsForGrading } from "@/features/admissions/exam-grading-actions";
import { AdmissionsExamGradingQueueTable } from "@/features/admissions/components/admissions-exam-grading-queue-table";

function GradingQueuePageFallback() {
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

// Requires BOTH Admissions and Examinations active, matching every other
// admissions exam page (exams/page.tsx, exam-packages/page.tsx) - grading
// is gated on admissions.exam.manage, the same permission that gates
// authoring these exams in the first place.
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

async function GradingQueueContent({
  params,
}: {
  params: Promise<{ tenantSlug: string; examId: string }>;
}) {
  await connection();
  const { tenantSlug, examId } = await params;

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
  const exams = await fetchAdmissionsExams(supabase, tenantId);
  const exam = exams.find((candidate) => candidate.id === examId);

  if (!exam) {
    notFound();
  }

  const result = await listAdmissionsExamSubmissionsForGrading(
    tenantId,
    tenantSlug,
    examId,
  );
  // A failure (e.g. FORBIDDEN for an out-of-scope actor) should not render
  // identically to "no submissions yet" - mirrors the Examinations grading
  // queue's own code review fix.
  if (!result.ok) {
    notFound();
  }
  const submissions = result.data.submissions;

  return (
    <section className="mx-auto w-full max-w-5xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <Link
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={`/${tenantSlug}/admissions/exams`}
        >
          ← Back to entrance exams
        </Link>
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Admissions
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Grade submissions — {exam.title}
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Only submitted attempts appear here. Objective questions are
          auto-graded on submission; short-answer questions need a manual score
          and optional feedback.
        </p>
      </div>

      <AdmissionsExamGradingQueueTable
        admissionsExamId={examId}
        examTitle={exam.title}
        submissions={submissions}
        tenantSlug={tenantSlug}
      />
    </section>
  );
}

export default function GradingQueuePage({
  params,
}: {
  params: Promise<{ tenantSlug: string; examId: string }>;
}) {
  return (
    <Suspense fallback={<GradingQueuePageFallback />}>
      <GradingQueueContent params={params} />
    </Suspense>
  );
}
