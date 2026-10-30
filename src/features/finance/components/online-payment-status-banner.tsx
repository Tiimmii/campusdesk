"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { checkOnlinePaymentStatus } from "@/features/finance/online-payment-actions";

type BannerStatus = "loading" | "initiated" | "confirmed" | "failed" | "error";

// Paystack's callback_url (set at initialize time) returns the payer here
// with ?onlinePaymentTransactionId=<id> - this reads that query param and
// reconciles status, one shot, on load. Live feedback (2026-09-03): the
// original version left this as a manual-refresh-only banner ("a reasonable
// place for future real-time/polling if it becomes a live complaint") - it
// became one, since the rest of the page (balanceDue, fee category list,
// PayOnlineControl's amounts) is server-rendered at initial load and never
// re-fetches on its own, so a payer saw the banner say "confirmed" while
// their balance elsewhere on the page stayed stale until a manual reload.
// router.refresh() on the confirmed transition re-runs this route's server
// components against the now-updated database, without a full page reload.
//
// Deliberately does NOT link to a receipt on confirmation: the existing
// receipt page (`/finance/receipts/[paymentId]`) is gated on
// finance.payments.read, a STAFF-only permission - a Parent/Student payer
// holds no such permission and would hit "Workspace access is not ready"
// clicking through their own confirmation. Discovered while building this
// component, not assumed; Scope Decision #9's "existing receipt page needs
// zero changes" holds for the receipt MECHANISM (receipt_number/
// get_payment_receipt_detail, which staff still use unmodified) but not for
// a payer-facing link to it, which this component correctly omits rather
// than pointing the payer at a page that would reject them.
export function OnlinePaymentStatusBanner({
  balanceDue,
}: {
  balanceDue: number;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const transactionId = searchParams.get("onlinePaymentTransactionId");
  const [status, setStatus] = useState<BannerStatus | null>(
    transactionId ? "loading" : null,
  );

  useEffect(() => {
    if (!transactionId) return;
    let cancelled = false;

    checkOnlinePaymentStatus({ transactionId }).then((result) => {
      if (cancelled) return;
      // Code review fix: `!result.ok` means the status check ITSELF
      // failed (network/validation/forbidden/not-found) - it says nothing
      // about whether the payment succeeded or failed. Conflating this
      // with a genuine Paystack decline (the RPC's own `status: "failed"`,
      // returned inside an ok result) told the payer their payment didn't
      // go through when the truth was simply "we couldn't check right
      // now" - contradicting this story's own "never a false failure"
      // intent.
      const nextStatus = result.ok ? result.data.status : "error";
      setStatus(nextStatus);
      // Only the confirmed transition needs a refresh - a failed/still-
      // initiated outcome hasn't changed anything the rest of the page
      // (balanceDue, fee categories) reads.
      if (nextStatus === "confirmed") {
        router.refresh();
      }
    });

    return () => {
      cancelled = true;
    };
  }, [transactionId, router]);

  if (!transactionId || !status || status === "loading") {
    return null;
  }

  if (status === "confirmed") {
    return (
      <div className="rounded-lg border border-emerald-600/30 bg-emerald-600/5 p-4 text-sm">
        <p className="font-medium">Payment confirmed.</p>
        <p className="text-muted-foreground">
          Your balance now reflects this payment.
        </p>
      </div>
    );
  }

  if (status === "failed") {
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
        <p className="font-medium">This payment didn&rsquo;t go through.</p>
        <p className="text-muted-foreground">
          {balanceDue > 0
            ? "You can try again below."
            : "Your balance is already up to date."}
        </p>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="rounded-lg border bg-muted/50 p-4 text-sm">
        <p className="font-medium">
          We couldn&rsquo;t check your payment status right now.
        </p>
        <p className="text-muted-foreground">
          This doesn&rsquo;t mean your payment failed — refresh this page to
          check again.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border bg-muted/50 p-4 text-sm">
      <p className="font-medium">We&rsquo;re still confirming your payment.</p>
      <p className="text-muted-foreground">
        This can take a minute — refresh this page to check again.
      </p>
    </div>
  );
}
