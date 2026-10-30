import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import {
  ModuleDisabledState,
  TenantAccessUnavailable,
  TenantSuspendedState,
} from "@/features/examinations/components/examinations-page-states";
import { listPublishedAssessmentResults } from "@/features/examinations/assessment-publication-actions";

function ResultsPageFallback() {
  return <PageContentSkeleton />;
}

// Code review fix: previously asserted a specific cause ("your sign-in
// isn't linked to a student record") for every possible failure, which
// would misrepresent a genuine edge case (e.g. a profile-required error).
// Tenant/module checks already happen earlier in this page, so the
// realistic causes by the time this renders are "not a student" or a
// rare profile edge case - kept deliberately neutral either way.
function ResultsUnavailableState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Not available
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        No results to show.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        This page isn&rsquo;t available for your account right now.
      </p>
    </section>
  );
}

async function ResultsPageContent({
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
  const result = await listPublishedAssessmentResults(tenantId, tenantSlug);

  // No permission is required beyond being a linked student - mirrors
  // 7.3's authenticated exam-entry path, which also gates purely on
  // having a student_accounts row, not a permission code.
  if (!result.ok) {
    return <ResultsUnavailableState />;
  }

  const results = result.data.results;

  return (
    <section className="mx-auto w-full max-w-4xl space-y-8 px-6 py-10 lg:px-8">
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
        <h1 className="text-3xl font-semibold tracking-normal">My results</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Published assessment results for your own submissions.
        </p>
      </div>

      {results.length === 0 ? (
        <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
          No results have been published yet.
        </div>
      ) : (
        <ul className="space-y-2">
          {results.map((item) => (
            <li className="rounded-lg border p-4" key={item.assessmentId}>
              <Link
                className="flex flex-wrap items-center justify-between gap-2"
                href={`/${tenantSlug}/examinations/results/${item.assessmentId}`}
              >
                <span className="font-medium underline-offset-4 hover:underline">
                  {item.assessmentTitle}
                </span>
                <span className="text-sm text-muted-foreground">
                  {item.totalScore ?? "—"} / {item.maxPossibleScore}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function ResultsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<ResultsPageFallback />}>
      <ResultsPageContent params={params} />
    </Suspense>
  );
}
