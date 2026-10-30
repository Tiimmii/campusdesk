"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";

import { PendingButton } from "@/components/ui/pending-button";
import {
  redeemAssessmentAccessCode,
  type AssessmentEntryActionState,
} from "@/features/examinations/assessment-session-actions";

const initialState: AssessmentEntryActionState = {
  ok: false,
  error: { code: "IDLE", message: "" },
};

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

// Shared by the per-assessment entry page and the tenant landing page
// (000074) - a code is unique per tenant and its row already carries
// assessment_id, so redemption never needs to be told which assessment it's
// for; the RPC derives and returns it. `knownAssessmentId` is the
// assessment this page already represents, if any (the per-assessment
// page has one, the tenant landing page doesn't). On success: if the
// redeemed code's assessment matches the page we're already on, refresh in
// place (existing behavior - the same route re-renders as the runtime); in
// every other case (landing page with no known assessment, or a code
// typed for a DIFFERENT assessment than the current page), navigate to the
// correct assessment's own entry/runtime route.
export function AccessCodeForm({
  tenantId,
  tenantSlug,
  knownAssessmentId,
}: {
  tenantId: string;
  tenantSlug: string;
  knownAssessmentId?: string;
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(
    redeemAssessmentAccessCode,
    initialState,
  );
  const error = !state.ok && state.error.code !== "IDLE" ? state.error : null;

  useEffect(() => {
    if (!state.ok) return;
    if (knownAssessmentId && state.data.assessmentId === knownAssessmentId) {
      router.refresh();
    } else {
      router.push(`/exam/${tenantSlug}/${state.data.assessmentId}`);
    }
  }, [router, state, knownAssessmentId, tenantSlug]);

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
