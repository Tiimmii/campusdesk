"use client";

import { useState, useTransition } from "react";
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
import { formatAmount } from "@/features/finance/format-amount";
import { initiateOnlinePayment } from "@/features/finance/online-payment-actions";

type Breakdown = {
  authorizationUrl: string;
  baseAmount: number;
  serviceFeeAmount: number;
  totalAmount: number;
};

// Story 11.3, Scope Decision #8: reuses the existing (Story 11.1)
// verification_status gate rather than rebuilding subaccount-status
// checking - this is the first payer-facing surface that actually acts on
// it, completing Story 11.1's own AC3 in practice.
//
// Story 11.4 (redesigned): one control per outstanding FEE CATEGORY, not
// per student - the payer never types or edits an amount anywhere. The
// button shows nextInstallmentAmount exactly as computed server-side
// (get_own_student_fee_category_next_installments / initiate_online_
// payment both call the same fee_category_next_installment_amount helper),
// so what the button promises is always what gets charged.
//
// Live feedback (2026-09-03): a payer who wants to clear the whole category
// now, even though a plan is configured, previously had no way to - only
// the next installment. A secondary "Pay full balance instead" link
// (shown only when a split is actually configured, i.e. balanceDue differs
// from nextInstallmentAmount) opts into that, via initiateOnlinePayment's
// new payInFull flag - the primary button/installment default is
// unchanged, this is purely additive.
export function PayOnlineControl({
  tenantId,
  tenantSlug,
  studentId,
  feeCategoryId,
  feeCategoryName,
  nextInstallmentAmount,
  balanceDue,
  subaccountStatus,
}: {
  tenantId: string;
  tenantSlug: string;
  studentId: string;
  feeCategoryId: string;
  feeCategoryName: string;
  nextInstallmentAmount: number;
  balanceDue: number;
  subaccountStatus: "pending" | "verified" | "failed";
}) {
  const [open, setOpen] = useState(false);
  const [breakdown, setBreakdown] = useState<Breakdown | null>(null);
  const [isStarting, startTransition] = useTransition();

  if (nextInstallmentAmount <= 0) {
    return null;
  }

  if (subaccountStatus !== "verified") {
    return (
      <p className="text-sm text-muted-foreground">
        Online payment isn&rsquo;t available yet — your school is still setting
        this up.
      </p>
    );
  }

  const hasInstallmentPlan = balanceDue > nextInstallmentAmount;

  function handlePayClick(payInFull: boolean) {
    startTransition(async () => {
      const result = await initiateOnlinePayment({
        tenantId,
        tenantSlug,
        studentId,
        feeCategoryId,
        payInFull,
      });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      setBreakdown(result.data);
      setOpen(true);
    });
  }

  function handleConfirm() {
    if (!breakdown) return;
    // Full-page redirect to Paystack's hosted checkout - no iframe, no
    // popup (Scope Decision #2). This is the actual "confirming" step;
    // the dialog above only shows the breakdown, it never redirects on
    // its own.
    window.location.href = breakdown.authorizationUrl;
  }

  return (
    <>
      <div className="flex flex-col items-start gap-1">
        <Button
          disabled={isStarting}
          onClick={() => handlePayClick(false)}
          type="button"
        >
          {isStarting
            ? "Starting…"
            : `Pay ${feeCategoryName}: ${formatAmount(nextInstallmentAmount)} online`}
        </Button>
        {hasInstallmentPlan ? (
          <button
            className="text-xs text-muted-foreground underline-offset-2 hover:underline disabled:pointer-events-none disabled:opacity-50"
            disabled={isStarting}
            onClick={() => handlePayClick(true)}
            type="button"
          >
            Pay full balance ({formatAmount(balanceDue)}) instead
          </button>
        ) : null}
      </div>

      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm your payment</DialogTitle>
            <DialogDescription>
              Review the full breakdown before continuing to checkout.
            </DialogDescription>
          </DialogHeader>

          {breakdown ? (
            <div className="space-y-2 py-4 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Fee amount</span>
                <span>{formatAmount(breakdown.baseAmount)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Service fee</span>
                <span>{formatAmount(breakdown.serviceFeeAmount)}</span>
              </div>
              <div className="flex items-center justify-between border-t pt-2 font-semibold">
                <span>Total</span>
                <span>{formatAmount(breakdown.totalAmount)}</span>
              </div>
            </div>
          ) : null}

          {/* Live feedback (2026-09-03): a large fee can exceed a payer's
              mobile transfer/card limit even though bank transfer itself is
              already a supported checkout channel - this doesn't need a new
              payment integration, just letting people know a bank branch
              teller can send the same transfer on their behalf. */}
          <p className="text-xs text-muted-foreground">
            Hitting a transfer or card limit? You can also complete this payment
            by visiting any branch of your bank and asking a teller to send the
            transfer using the account details shown at checkout.
          </p>

          <DialogFooter>
            <Button
              onClick={() => setOpen(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button onClick={handleConfirm} type="button">
              Continue to checkout
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
