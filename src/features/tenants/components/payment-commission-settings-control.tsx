"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { formatAmount } from "@/features/finance/format-amount";
import {
  initialPaymentCommissionSettingsUpdateState,
  type PaymentCommissionSettingsUpdateState,
} from "@/features/tenants/action-states";
import { setPaymentCommissionSettings } from "@/features/tenants/payment-commission-settings-actions";
import type { PlatformTenantDetail } from "@/features/tenants/platform-queries";

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function CommissionSubmitButton({ disabled }: { disabled: boolean }) {
  return (
    <PendingButton disabled={disabled} pendingLabel="Saving">
      Save settings
    </PendingButton>
  );
}

export function PaymentCommissionSettingsControl({
  tenant,
}: {
  tenant: PlatformTenantDetail;
}) {
  const moduleActive = tenant.activeModules.includes("finance");
  const effective = tenant.effectiveCommissionSettings;

  // Rotated only after a successful save, matching GrantBroadcastCreditsControl's
  // own precedent - a retry after a failed/ambiguous submission safely
  // reuses the same key instead of risking a double-apply.
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );

  const [state, formAction] = useActionState(
    setPaymentCommissionSettings,
    initialPaymentCommissionSettingsUpdateState,
  );
  const fieldErrors = state.ok ? undefined : state.error.fieldErrors;

  // Live feedback (2026-09-03): Save settings previously gated only on
  // moduleActive - freely resubmittable with the exact same values
  // indefinitely. Mirrors FeeCategoryPaymentPlanRow's lastSaved*/isDirty
  // pattern (project-context.md's UI standard).
  const [commissionPercentage, setCommissionPercentage] = useState(
    effective?.commissionPercentage ?? "",
  );
  const [serviceFeePercentage, setServiceFeePercentage] = useState(
    effective?.serviceFeePercentage ?? "",
  );
  const [serviceFeeCapAmount, setServiceFeeCapAmount] = useState(
    effective?.serviceFeeCapAmount ?? "",
  );
  const [lastSaved, setLastSaved] = useState({
    commissionPercentage: effective?.commissionPercentage ?? "",
    serviceFeePercentage: effective?.serviceFeePercentage ?? "",
    serviceFeeCapAmount: effective?.serviceFeeCapAmount ?? "",
  });
  const isDirty =
    String(commissionPercentage) !== String(lastSaved.commissionPercentage) ||
    String(serviceFeePercentage) !== String(lastSaved.serviceFeePercentage) ||
    String(serviceFeeCapAmount) !== String(lastSaved.serviceFeeCapAmount);
  // Code review fix: a mapped RPC error (e.g. PAYMENT_COMMISSION_SET_TENANT_NOT_FOUND)
  // can attach to fieldErrors.tenantId - a hidden field this form has no
  // rendering surface for. Only suppress the generic fallback when the
  // error is actually attached to one of the three fields this form
  // displays; otherwise a real failure would show zero visible feedback.
  const visibleFieldErrorKeys = [
    "commissionPercentage",
    "serviceFeePercentage",
    "serviceFeeCapAmount",
  ] as const;
  const showError =
    !state.ok &&
    (!fieldErrors ||
      !visibleFieldErrorKeys.some((key) => fieldErrors[key]?.length));

  const prevStateRef = useRef<PaymentCommissionSettingsUpdateState>(
    initialPaymentCommissionSettingsUpdateState,
  );
  useEffect(() => {
    if (state === prevStateRef.current) return;
    prevStateRef.current = state;
    if (state.ok && state.data.tenantId === tenant.id) {
      toast.success(state.message ?? "Settings saved.");
      setIdempotencyKey(crypto.randomUUID());
      setLastSaved({
        commissionPercentage,
        serviceFeePercentage,
        serviceFeeCapAmount,
      });
    } else if (!state.ok && state.error.code !== "VALIDATION_FAILED") {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, tenant.id]);

  return (
    <form
      action={formAction}
      className="space-y-4 rounded-lg border bg-card p-5"
    >
      <input name="tenantId" type="hidden" value={tenant.id} />
      <input name="tenantSlug" type="hidden" value={tenant.slug} />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />

      <div className="space-y-1">
        <h3 className="text-lg font-semibold">Commission &amp; service fee</h3>
        <p className="text-sm leading-6 text-muted-foreground">
          {effective ? (
            effective.isPlatformDefault ? (
              <>
                This school is currently on the platform default (
                {effective.commissionPercentage}% commission,{" "}
                {effective.serviceFeePercentage}% service fee capped at{" "}
                {formatAmount(effective.serviceFeeCapAmount)}). Saving below
                creates a school-specific override.
              </>
            ) : (
              <>
                This school has its own override:{" "}
                {effective.commissionPercentage}% commission,{" "}
                {effective.serviceFeePercentage}% service fee capped at{" "}
                {formatAmount(effective.serviceFeeCapAmount)}.
              </>
            )
          ) : (
            "Current settings unavailable right now."
          )}
        </p>
      </div>

      {!moduleActive ? (
        <FeedbackMessage tone="neutral">
          Enable the Finance module above before configuring commission and
          service fee for this school.
        </FeedbackMessage>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Commission %
          <input
            className={inputClass}
            disabled={!moduleActive}
            max="100"
            min="0"
            name="commissionPercentage"
            onChange={(e) => setCommissionPercentage(e.target.value)}
            required
            step="0.01"
            type="number"
            value={commissionPercentage}
          />
          {fieldErrors?.commissionPercentage?.[0] ? (
            <span className="text-xs text-destructive">
              {fieldErrors.commissionPercentage[0]}
            </span>
          ) : null}
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Service fee %
          <input
            className={inputClass}
            disabled={!moduleActive}
            max="100"
            min="0"
            name="serviceFeePercentage"
            onChange={(e) => setServiceFeePercentage(e.target.value)}
            required
            step="0.01"
            type="number"
            value={serviceFeePercentage}
          />
          {fieldErrors?.serviceFeePercentage?.[0] ? (
            <span className="text-xs text-destructive">
              {fieldErrors.serviceFeePercentage[0]}
            </span>
          ) : null}
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Service fee cap (NGN)
          <input
            className={inputClass}
            disabled={!moduleActive}
            min="0"
            name="serviceFeeCapAmount"
            onChange={(e) => setServiceFeeCapAmount(e.target.value)}
            required
            step="0.01"
            type="number"
            value={serviceFeeCapAmount}
          />
          {fieldErrors?.serviceFeeCapAmount?.[0] ? (
            <span className="text-xs text-destructive">
              {fieldErrors.serviceFeeCapAmount[0]}
            </span>
          ) : null}
        </label>
      </div>

      {showError ? (
        <FeedbackMessage tone="error">{state.error.message}</FeedbackMessage>
      ) : null}

      <CommissionSubmitButton disabled={!moduleActive || !isDirty} />
    </form>
  );
}
