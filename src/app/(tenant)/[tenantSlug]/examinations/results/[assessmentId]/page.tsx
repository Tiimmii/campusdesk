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
import {
  getPublishedAssessmentResult,
  type PublishedAssessmentResultQuestion,
} from "@/features/examinations/assessment-publication-actions";

function ResultDetailFallback() {
  return <PageContentSkeleton />;
}

// Code review fix: single_choice answers are stored as the selected
// option's id (matching how the exam-taking runtime saves them, Story
// 7.3), not its display text - this previously printed the raw id
// verbatim since the RPC didn't even return `options` to resolve it.
function formatAnswer(
  question: Pick<PublishedAssessmentResultQuestion, "type" | "options">,
  value: string | boolean | string[] | null,
) {
  if (value === null || value === undefined) return "No answer given";
  if (question.type === "true_false") return value ? "True" : "False";
  if (question.type === "single_choice") {
    const option = (question.options ?? []).find((o) => o.id === value);
    return option?.text ?? String(value);
  }
  if (question.type === "multiple_choice") {
    const ids = Array.isArray(value) ? value : [];
    if (ids.length === 0) return "No answer given";
    return ids
      .map(
        (id) => (question.options ?? []).find((o) => o.id === id)?.text ?? id,
      )
      .join(", ");
  }
  return String(value);
}

async function ResultDetailContent({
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

  const examinationsModuleActive =
    context.data.activeModuleSlugs.includes("examinations");
  if (!examinationsModuleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  const result = await getPublishedAssessmentResult(
    tenantId,
    tenantSlug,
    assessmentId,
  );

  if (!result.ok) {
    notFound();
  }

  const data = result.data;
  const passed =
    data.passingScore !== null && data.totalScore !== null
      ? data.totalScore >= data.passingScore
      : null;

  return (
    <section className="mx-auto w-full max-w-3xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <Link
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={`/${tenantSlug}/examinations/results`}
        >
          ← Back to my results
        </Link>
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Examinations
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          {data.assessmentTitle}
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Score: {data.totalScore ?? "—"} / {data.maxPossibleScore}
          {passed !== null ? (passed ? " · Pass" : " · Not passed") : ""}
        </p>
      </div>

      <div className="space-y-4">
        {data.questions.map((question, index) => (
          <section
            className="space-y-2 rounded-lg border p-5"
            key={question.assessmentQuestionId}
          >
            <h2 className="text-sm font-semibold">
              Question {index + 1}
              {question.score !== null ? (
                <span className="ml-2 font-normal text-muted-foreground">
                  ({question.score} pts)
                </span>
              ) : null}
            </h2>
            <p className="text-sm leading-6">{question.prompt}</p>
            <div className="grid gap-1 rounded-md bg-muted/40 p-3 text-sm">
              <span className="font-medium">Your answer</span>
              <span>{formatAnswer(question, question.answer)}</span>
            </div>
            {question.feedback ? (
              <div className="grid gap-1 rounded-md border border-dashed p-3 text-sm">
                <span className="font-medium">Feedback</span>
                <span className="text-muted-foreground">
                  {question.feedback}
                </span>
              </div>
            ) : null}
          </section>
        ))}
      </div>
    </section>
  );
}

export default function ResultDetailPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; assessmentId: string }>;
}) {
  return (
    <Suspense fallback={<ResultDetailFallback />}>
      <ResultDetailContent params={params} />
    </Suspense>
  );
}
