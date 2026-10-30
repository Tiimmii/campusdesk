"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";

import { PendingButton } from "@/components/ui/pending-button";
import {
  redeemAdmissionsExamAccessCode,
  type AdmissionsExamEntryActionState,
} from "@/features/admissions/exam-session-actions";

// Forked from examinations/components/access-code-form.tsx, not reused -
// that component hardcodes an import of redeemAssessmentAccessCode from
// assessment-session-actions.ts (a Server Action, not a prop), the same
// data-coupling reason exam-question-picker.tsx was forked from
// assessment-question-picker.tsx in Phase 1. Kept as close to line-for-line
// as possible; the only behavioral difference is the redirect target
// (/admissions-exam/:tenantSlug/:examId, not /exam/:tenantSlug/:assessmentId).
// Rendered in two places: standalone on the shared /exam/:tenantSlug
// landing page (as the "Prospect" tab, alongside the student form -
// exam-landing-access-tabs.tsx) and inside AdmissionsExamEntryForm on the
// per-exam page, with knownAdmissionsExamId set.

const initialState: AdmissionsExamEntryActionState = {
  ok: false,
  error: { code: "IDLE", message: "" },
};

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

// `knownAdmissionsExamId` is the exam this page already represents. On
// success: if the redeemed code's exam matches the page we're already on,
// refresh in place (the same route re-renders as the runtime); otherwise
// (a code typed for a DIFFERENT exam than the current page - a prospect
// assigned a multi-exam package may mistype which one they're on) navigate
// to the correct exam's own entry/runtime route.
export function AdmissionsExamAccessCodeForm({
  tenantId,
  tenantSlug,
  knownAdmissionsExamId,
}: {
  tenantId: string;
  tenantSlug: string;
  knownAdmissionsExamId?: string;
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(
    redeemAdmissionsExamAccessCode,
    initialState,
  );
  const error = !state.ok && state.error.code !== "IDLE" ? state.error : null;

  useEffect(() => {
    if (!state.ok) return;
    if (
      knownAdmissionsExamId &&
      state.data.admissionsExamId === knownAdmissionsExamId
    ) {
      router.refresh();
    } else {
      router.push(
        `/admissions-exam/${tenantSlug}/${state.data.admissionsExamId}`,
      );
    }
  }, [router, state, knownAdmissionsExamId, tenantSlug]);

  return (
    <form action={formAction} className="space-y-3">
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="tenantSlug" type="hidden" value={tenantSlug} />
      <label className="grid gap-1 text-sm font-medium">
        Access code
        <input
          className={inputClass}
          maxLength={8}
          name="code"
          placeholder="e.g. AB3D9F2K"
          required
        />
      </label>
      <label className="grid gap-1 text-sm font-medium">
        PIN
        <input
          className={inputClass}
          inputMode="numeric"
          maxLength={6}
          name="pin"
          placeholder="6-digit PIN"
          required
          type="password"
        />
      </label>
      {error?.fieldErrors?.code?.[0] ? (
        <p className="text-xs text-destructive">{error.fieldErrors.code[0]}</p>
      ) : error ? (
        <p className="text-xs text-destructive">{error.message}</p>
      ) : null}
      <PendingButton pendingLabel="Checking…" variant="outline">
        Enter with access code
      </PendingButton>
    </form>
  );
}
