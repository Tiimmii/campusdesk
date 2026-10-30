"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { formatAmount } from "@/features/finance/format-amount";
import {
  initialBroadcastCreditPricingUpdateState,
  type BroadcastCreditPricingUpdateState,
} from "@/features/tenants/action-states";
import { setBroadcastCreditPricing } from "@/features/tenants/broadcast-credit-pricing-actions";

const inputClass =
  "h-10 w-48 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

export function BroadcastCreditPricingControl({
  currentPricePerCreditNaira,
}: {
  currentPricePerCreditNaira: number | null;
}) {
  const [state, formAction] = useActionState(
    setBroadcastCreditPricing,
    initialBroadcastCreditPricingUpdateState,
  );
  const fieldErrors = state.ok ? undefined : state.error.fieldErrors;
  const showError = !state.ok && !fieldErrors?.pricePerCreditNaira?.length;

  // Live feedback (2026-09-03): "Save price" had no dirty-check - freely
  // resubmittable with the exact same value indefinitely. Mirrors
  // FeeCategoryPaymentPlanRow's lastSaved*/isDirty pattern
  // (project-context.md's UI standard).
  const initialPrice = currentPricePerCreditNaira ?? "";
  const [pricePerCreditNaira, setPricePerCreditNaira] = useState<
    string | number
  >(initialPrice);
  const [lastSaved, setLastSaved] = useState(initialPrice);
  const isDirty = String(pricePerCreditNaira) !== String(lastSaved);

  const prevStateRef = useRef<BroadcastCreditPricingUpdateState>(
    initialBroadcastCreditPricingUpdateState,
  );
  useEffect(() => {
    if (state === prevStateRef.current) return;
    prevStateRef.current = state;
    if (state.ok && state.data.pricePerCreditNaira > 0) {
      toast.success(state.message ?? "Price saved.");
      setLastSaved(pricePerCreditNaira);
    } else if (!state.ok && state.error.code !== "VALIDATION_FAILED") {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return (
    <form
      action={formAction}
      className="space-y-4 rounded-lg border bg-card p-5"
    >
      <div className="space-y-1">
        <h3 className="text-lg font-semibold">Broadcast credit price</h3>
        <p className="text-sm leading-6 text-muted-foreground">
          {currentPricePerCreditNaira !== null ? (
            <>
              Schools currently pay{" "}
              <span className="font-medium text-foreground">
                {formatAmount(currentPricePerCreditNaira)}
              </span>{" "}
              per credit when purchasing online.
            </>
          ) : (
            "No price is configured yet - School Administrators cannot purchase credits online until one is set."
          )}
        </p>
      </div>

      <label className="flex flex-col gap-1 text-sm font-medium">
        Price per credit (NGN)
        <input
          className={inputClass}
          min="0.01"
          name="pricePerCreditNaira"
          onChange={(e) => setPricePerCreditNaira(e.target.value)}
          required
          step="0.01"
          type="number"
          value={pricePerCreditNaira}
        />
        {fieldErrors?.pricePerCreditNaira?.[0] ? (
          <span className="text-xs text-destructive">
            {fieldErrors.pricePerCreditNaira[0]}
          </span>
        ) : null}
      </label>

      {showError ? (
        <FeedbackMessage tone="error">{state.error.message}</FeedbackMessage>
      ) : null}

      <PendingButton disabled={!isDirty} pendingLabel="Saving">
        Save price
      </PendingButton>
    </form>
  );
}
