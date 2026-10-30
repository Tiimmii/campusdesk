import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { resolvePublicAdmissionsExamEntry } from "@/features/admissions/public-admissions-exam-entry-queries";
import { readAdmissionsExamSessionCookie } from "@/features/admissions/exam-session-cookie";
import { getAdmissionsExamSessionState } from "@/features/admissions/exam-session-actions";
import { AdmissionsExamEntryForm } from "@/features/admissions/components/admissions-exam-entry-form";
import { AdmissionsExamSessionRuntime } from "@/features/admissions/components/admissions-exam-session-runtime";

// Mirrors src/app/(public)/exam/[tenantSlug]/[assessmentId]/page.tsx's
// exact structure. No tenant-wide landing page exists for admissions exams
// in this phase (unlike Examinations' /exam/[tenantSlug]) - a student can
// bookmark a lab-computer entry point across ANY assessment, but a
// prospect's assignment is a specific, one-off entrance exam tied to one
// admissions_exam_id, so this per-exam route is the only entry point
// needed. Building the landing page is explicitly out of scope for this
// phase.

function EntrySkeleton() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <div className="h-6 w-2/3 animate-pulse rounded bg-muted" />
      <div className="h-40 animate-pulse rounded-lg bg-muted" />
    </main>
  );
}

async function AdmissionsExamEntryContent({
  params,
}: {
  params: Promise<{ tenantSlug: string; examId: string }>;
}) {
  await connection();
  const { tenantSlug, examId } = await params;

  const entry = await resolvePublicAdmissionsExamEntry(tenantSlug, examId);
  // One generic 404 for every reason this might be unreachable (tenant
  // missing/suspended, either module disabled, exam missing/outside its
  // window) - mirrors the public admissions portal's and the Examinations
  // entry page's own exact reasoning.
  if (!entry) {
    notFound();
  }

  const existingSessionKey = await readAdmissionsExamSessionCookie(examId);
  if (existingSessionKey) {
    const state = await getAdmissionsExamSessionState(entry.tenantId, examId);
    // Render the runtime for ANY resolvable status, including "submitted" -
    // a prospect who reloads/revisits after already submitting should see
    // the confirmation screen, not fall through to the entry form and hit
    // a bare error toast on re-attempting entry. AdmissionsExamSessionRuntime
    // itself branches on status internally (submitted/expired/in_progress).
    if (state.ok) {
      return (
        <AdmissionsExamSessionRuntime
          admissionsExamId={examId}
          branding={entry.branding}
          initialState={state.data}
          tenantId={entry.tenantId}
          tenantSlug={entry.tenantSlug}
        />
      );
    }
  }

  return (
    <AdmissionsExamEntryForm
      admissionsExamId={examId}
      durationMinutes={entry.durationMinutes}
      examTitle={entry.title}
      tenantId={entry.tenantId}
      tenantSlug={entry.tenantSlug}
      branding={entry.branding}
    />
  );
}

export default function AdmissionsExamEntryPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; examId: string }>;
}) {
  return (
    <Suspense fallback={<EntrySkeleton />}>
      <AdmissionsExamEntryContent params={params} />
    </Suspense>
  );
}
