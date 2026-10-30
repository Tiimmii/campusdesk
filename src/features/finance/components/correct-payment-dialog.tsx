"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { initialFinanceActionState } from "@/features/finance/action-states";
import { formatAmount } from "@/features/finance/format-amount";
import { correctPayment } from "@/features/finance/payment-actions";
import type { PaymentHistoryRow } from "@/features/finance/payment-list-query";

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

export function CorrectPaymentDialog({
  tenantId,
  tenantSlug,
  payment,
  idempotencyKey,
  open,
  onOpenChange,
  onMutated,
  onKeyConsumed,
}: {
  tenantId: string;
  tenantSlug: string;
  payment: PaymentHistoryRow;
  // Owned by the parent (PaymentHistoryDialog), not this dialog — same
  // reasoning as RecordPaymentDialog's idempotencyKey prop: this dialog is
  // conditionally mounted and its own state can't survive a close/reopen.
  idempotencyKey: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
  onKeyConsumed: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    correctPayment,
    initialFinanceActionState,
  );
  const error = state.ok === false ? state.error : null;
  const outcomeUnknown = error?.code === "PAYMENT_OUTCOME_UNKNOWN";
  const keyReused = error?.code === "PAYMENT_IDEMPOTENCY_KEY_REUSED";
  const previousSuccessIdRef = useRef("");
  const previousKeyReusedRef = useRef(false);
  const [adjustmentInput, setAdjustmentInput] = useState("");
  const [reasonInput, setReasonInput] = useState("");

  const adjustmentAmount = Number(adjustmentInput);
  const newTotal =
    adjustmentInput !== "" && Number.isFinite(adjustmentAmount)
      ? payment.amount + adjustmentAmount
      : null;

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Correction recorded.");
      onOpenChange(false);
      onMutated();
    }
    if (keyReused && !previousKeyReusedRef.current) {
      previousKeyReusedRef.current = true;
      onKeyConsumed();
    }
    // Only suppress the generic toast when the error is already visible
    // inline against a rendered field (adjustmentAmount/reason). A
    // fieldError on paymentId (a hidden input with no rendered field, e.g.
    // FINANCE_PAYMENT_NOT_FOUND) must still surface via toast, or the
    // dialog silently appears to hang with zero feedback.
    const hasVisibleFieldError = Boolean(
      !state.ok &&
      (state.error.fieldErrors?.adjustmentAmount ||
        state.error.fieldErrors?.reason),
    );
    if (!state.ok && !hasVisibleFieldError && !outcomeUnknown && !keyReused) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onOpenChange, state]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name="paymentId" type="hidden" value={payment.id} />
          <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
          <DialogHeader>
            <DialogTitle>Correct payment</DialogTitle>
            <DialogDescription>
              Original amount {formatAmount(payment.amount)} — this adds a new,
              separate entry. The original record is never changed.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            {outcomeUnknown || keyReused ? (
              <FeedbackMessage tone="error">{error?.message}</FeedbackMessage>
            ) : null}
            <label className="grid gap-1 text-sm font-medium">
              Adjustment amount
              <input
                className={inputClass}
                name="adjustmentAmount"
                onChange={(event) => setAdjustmentInput(event.target.value)}
                placeholder="e.g. -20 to reduce, 20 to add"
                required
                step="0.01"
                type="number"
                value={adjustmentInput}
              />
              <span className="text-xs text-muted-foreground">
                Negative to reduce (refund/over-recorded), positive to add
                (under-recorded).
                {newTotal !== null
                  ? ` New total: ${formatAmount(newTotal)}.`
                  : ""}
              </span>
              {error?.fieldErrors?.adjustmentAmount?.[0] ? (
                <span className="text-xs text-destructive">
                  {error.fieldErrors.adjustmentAmount[0]}
                </span>
              ) : null}
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Reason
              <textarea
                className={inputClass}
                maxLength={500}
                name="reason"
                onChange={(event) => setReasonInput(event.target.value)}
                required
                rows={2}
                value={reasonInput}
              />
              {error?.fieldErrors?.reason?.[0] ? (
                <span className="text-xs text-destructive">
                  {error.fieldErrors.reason[0]}
                </span>
              ) : null}
            </label>
          </div>
          <DialogFooter>
            <Button
              disabled={isPending}
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <PendingButton
              disabled={reasonInput.trim().length === 0}
              pendingLabel="Saving"
            >
              Save correction
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
