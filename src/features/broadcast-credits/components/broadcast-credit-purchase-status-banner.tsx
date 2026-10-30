"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { checkBroadcastCreditPurchaseStatus } from "@/features/broadcast-credits/purchase-actions";

type BannerStatus = "loading" | "initiated" | "confirmed" | "failed" | "error";

// Mirrors OnlinePaymentStatusBanner exactly (Story 11.3), including its
// live-feedback fix (2026-09-03): the credit balance/ledger below this
// banner is server-rendered at initial page load and never re-fetches on
// its own, so a purchaser saw this banner say "confirmed" while the balance
// stayed stale until a manual reload. router.refresh() on the confirmed
// transition re-runs the route's server components against the
// now-updated database.
export function BroadcastCreditPurchaseStatusBanner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const transactionId = searchParams.get(
    "broadcastCreditPurchaseTransactionId",
  );
  const [status, setStatus] = useState<BannerStatus | null>(
    transactionId ? "loading" : null,
  );

  useEffect(() => {
    if (!transactionId) return;
    let cancelled = false;

    checkBroadcastCreditPurchaseStatus({ transactionId }).then((result) => {
      if (cancelled) return;
      const nextStatus = result.ok ? result.data.status : "error";
      setStatus(nextStatus);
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
        <p className="font-medium">Purchase confirmed.</p>
        <p className="text-muted-foreground">
          Your credit balance below now reflects this purchase.
        </p>
      </div>
    );
  }

  if (status === "failed") {
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
        <p className="font-medium">This purchase didn&rsquo;t go through.</p>
        <p className="text-muted-foreground">You can try again below.</p>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="rounded-lg border bg-muted/50 p-4 text-sm">
        <p className="font-medium">
          We couldn&rsquo;t check your purchase status right now.
        </p>
        <p className="text-muted-foreground">
          This doesn&rsquo;t mean your purchase failed — refresh this page to
          check again.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border bg-muted/50 p-4 text-sm">
      <p className="font-medium">We&rsquo;re still confirming your purchase.</p>
      <p className="text-muted-foreground">
        This can take a minute — refresh this page to check again.
      </p>
    </div>
  );
}
