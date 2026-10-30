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
import { initiateBroadcastCreditPurchase } from "@/features/broadcast-credits/purchase-actions";

type Breakdown = {
  authorizationUrl: string;
  creditsAmount: number;
  totalAmount: number;
};

// Mirrors PayOnlineControl's checkout-redirect structure (Story 11.3) - a
// dialog that shows the computed breakdown, then a full-page redirect to
// Paystack's hosted checkout, no iframe/popup. Unlike PayOnlineControl,
// this one takes a real amount input (Scope Decision #1: arbitrary top-up,
// not a fixed package) - the price shown here is fetched once when the
// page loaded; the server always recomputes the real total from the
// current price at initiation time, this is a live preview only.
export function PurchaseCreditsDialog({
  tenantId,
  tenantSlug,
  pricePerCreditNaira,
}: {
  tenantId: string;
  tenantSlug: string;
  pricePerCreditNaira: number | null;
}) {
  const [open, setOpen] = useState(false);
  const [creditsInput, setCreditsInput] = useState("100");
  const [breakdown, setBreakdown] = useState<Breakdown | null>(null);
  const [isStarting, startTransition] = useTransition();

  if (pricePerCreditNaira === null) {
    return null;
  }

  const creditsAmount = Number(creditsInput);
  const isValidAmount =
    Number.isInteger(creditsAmount) &&
    creditsAmount > 0 &&
    creditsAmount <= 1_000_000;
  const previewTotal = isValidAmount
    ? creditsAmount * pricePerCreditNaira
    : null;

  function handleBuyClick() {
    if (!isValidAmount) return;
    startTransition(async () => {
      const result = await initiateBroadcastCreditPurchase({
        tenantId,
        tenantSlug,
        creditsAmount,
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
    window.location.href = breakdown.authorizationUrl;
  }

  return (
    <>
      <div className="flex items-start gap-2">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Credits to buy
          <input
            className="h-10 w-28 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            max="1000000"
            min="1"
            onChange={(event) => setCreditsInput(event.target.value)}
            step="1"
            type="number"
            value={creditsInput}
          />
          {!isValidAmount ? (
            <span className="text-xs text-destructive">
              Enter a whole number between 1 and 1,000,000.
            </span>
          ) : null}
        </label>
        <Button
          className="mt-6"
          disabled={isStarting || !isValidAmount}
          onClick={handleBuyClick}
          type="button"
        >
          {isStarting
            ? "Starting…"
            : previewTotal !== null
              ? `Buy for ${formatAmount(previewTotal)}`
              : "Buy credits"}
        </Button>
      </div>

      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm your purchase</DialogTitle>
            <DialogDescription>
              Review the breakdown before continuing to checkout.
            </DialogDescription>
          </DialogHeader>

          {breakdown ? (
            <div className="space-y-2 py-4 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Credits</span>
                <span>{breakdown.creditsAmount.toLocaleString()}</span>
              </div>
              <div className="flex items-center justify-between border-t pt-2 font-semibold">
                <span>Total</span>
                <span>{formatAmount(breakdown.totalAmount)}</span>
              </div>
            </div>
          ) : null}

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
