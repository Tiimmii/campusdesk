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
import { refundPayment } from "@/features/finance/payment-actions";
import type { PaymentHistoryRow } from "@/features/finance/payment-list-query";

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

// Story 11.5: a distinct, findable "Refund" action (AC1/AC3) - not a
// repurposed CorrectPaymentDialog. Mechanically the same additive-row
// pattern underneath (Scope Decision #3), but the amount here is always a
// positive "how much are you giving back" figure, bounded to what remains
// refundable, and every submission shows the required disclosure notice
// (AC3) - refund_payment never calls Paystack or moves real money
// (architecture.md Section 5.1).
export function RefundPaymentDialog({
  tenantId,
  tenantSlug,
  payment,
  refundableRemainder,
  idempotencyKey,
  open,
  onOpenChange,
  onMutated,
  onKeyConsumed,
}: {
  tenantId: string;
  tenantSlug: string;
  payment: PaymentHistoryRow;
  // The payment's own amount minus every prior correction/refund already
  // recorded against it - computed by the caller from the same payment
  // list it already has loaded, mirroring refund_payment's own bound
  // check (000149) so the client-side hint always matches what the RPC
  // will actually allow.
  refundableRemainder: number;
  idempotencyKey: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
  onKeyConsumed: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    refundPayment,
    initialFinanceActionState,
  );
  const error = state.ok === false ? state.error : null;
  const outcomeUnknown = error?.code === "PAYMENT_OUTCOME_UNKNOWN";
  const keyReused = error?.code === "PAYMENT_IDEMPOTENCY_KEY_REUSED";
  const previousSuccessIdRef = useRef("");
  const previousKeyReusedRef = useRef(false);
  const [refundAmountInput, setRefundAmountInput] = useState("");
  const [reasonInput, setReasonInput] = useState("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Refund recorded.");
      onOpenChange(false);
      onMutated();
    }
    if (keyReused && !previousKeyReusedRef.current) {
      previousKeyReusedRef.current = true;
      onKeyConsumed();
    }
    const hasVisibleFieldError = Boolean(
      !state.ok &&
      (state.error.fieldErrors?.refundAmount ||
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
            <DialogTitle>Refund payment</DialogTitle>
            <DialogDescription>
              Original amount {formatAmount(payment.amount)} —{" "}
              {formatAmount(refundableRemainder)} still refundable.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <FeedbackMessage tone="neutral">
              This records the refund for your books — you&rsquo;re responsible
              for actually returning the money to the payer (bank transfer,
              cash, etc.). The platform does not move funds automatically.
            </FeedbackMessage>
            {outcomeUnknown || keyReused ? (
              <FeedbackMessage tone="error">{error?.message}</FeedbackMessage>
            ) : null}
            <label className="grid gap-1 text-sm font-medium">
              Refund amount
              <input
                className={inputClass}
                max={refundableRemainder}
                min="0.01"
                name="refundAmount"
                onChange={(event) => setRefundAmountInput(event.target.value)}
                placeholder={`Up to ${formatAmount(refundableRemainder)}`}
                required
                step="0.01"
                type="number"
                value={refundAmountInput}
              />
              {error?.fieldErrors?.refundAmount?.[0] ? (
                <span className="text-xs text-destructive">
                  {error.fieldErrors.refundAmount[0]}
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
              Save refund
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
