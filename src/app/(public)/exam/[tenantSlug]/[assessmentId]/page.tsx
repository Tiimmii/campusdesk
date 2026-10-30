import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { getCurrentUser } from "@/lib/auth/current-user";
import { resolvePublicAssessmentEntry } from "@/features/examinations/public-assessment-entry-queries";
import { readAssessmentSessionCookie } from "@/features/examinations/assessment-session-cookie";
import { getAssessmentSessionState } from "@/features/examinations/assessment-session-actions";
import { AssessmentEntryForm } from "@/features/examinations/components/assessment-entry-form";
import { AssessmentSessionRuntime } from "@/features/examinations/components/assessment-session-runtime";

function EntrySkeleton() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <div className="h-6 w-2/3 animate-pulse rounded bg-muted" />
      <div className="h-40 animate-pulse rounded-lg bg-muted" />
    </main>
  );
}

async function ExamEntryContent({
  params,
}: {
  params: Promise<{ tenantSlug: string; assessmentId: string }>;
}) {
  await connection();
  const { tenantSlug, assessmentId } = await params;

  const entry = await resolvePublicAssessmentEntry(tenantSlug, assessmentId);
  // One generic 404 for every reason this might be unreachable (tenant
  // missing/suspended, module disabled, assessment missing/outside its
  // window) - mirrors the public admissions portal's exact reasoning.
  if (!entry) {
    notFound();
  }

  const existingSessionKey = await readAssessmentSessionCookie(assessmentId);
  if (existingSessionKey) {
    const state = await getAssessmentSessionState(entry.tenantId, assessmentId);
    // Render the runtime for ANY resolvable status, including "submitted"
    // (code review fix - excluding "submitted" here meant a student who
    // reloaded/revisited after already submitting fell through to the
    // entry form instead of the confirmation screen that was actually
    // built for exactly this case, and re-attempting entry then raised a
    // bare error toast). AssessmentSessionRuntime itself branches on
    // status internally (submitted/expired/in_progress).
    if (state.ok) {
      return (
        <AssessmentSessionRuntime
          assessmentId={assessmentId}
          branding={entry.branding}
          initialState={state.data}
          tenantId={entry.tenantId}
          tenantSlug={entry.tenantSlug}
        />
      );
    }
  }

  const currentUser = await getCurrentUser();

  return (
    <AssessmentEntryForm
      assessmentId={assessmentId}
      assessmentTitle={entry.title}
      branding={entry.branding}
      durationMinutes={entry.durationMinutes}
      isAuthenticated={currentUser.status === "authenticated"}
      tenantId={entry.tenantId}
      tenantSlug={entry.tenantSlug}
    />
  );
}

export default function ExamEntryPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; assessmentId: string }>;
}) {
  return (
    <Suspense fallback={<EntrySkeleton />}>
      <ExamEntryContent params={params} />
    </Suspense>
  );
}
