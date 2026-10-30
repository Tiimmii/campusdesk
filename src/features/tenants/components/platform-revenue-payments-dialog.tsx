"use client";

import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { formatAmount } from "@/features/finance/format-amount";
import {
  fetchPlatformRevenuePayments,
  type PlatformRevenuePaymentRow,
} from "@/features/tenants/platform-revenue-payments-query";

// Live feedback (2026-09-04): the per-school totals in the "By school"
// table weren't self-evidently trustworthy on their own - the user
// manually verified one school's ₦200 commission against the raw payments
// receipt-by-receipt before accepting it was correct. This dialog surfaces
// that same receipt-by-receipt view in the UI, on demand, per school -
// client-fetched on open rather than loaded for every row up front, since
// most rows will never be expanded.
//
// Code review fix: caching was keyed only on "has this ever loaded",
// which kept showing payments fetched under a stale date range after the
// page's own filter changed and the dialog was reopened. Now mirrors
// export-ledger-dialog.tsx's own cacheRef pattern - only reuses the cache
// when tenantId/dateFrom/dateTo all still match what it was fetched for.
export function PlatformRevenuePaymentsDialog({
  tenantId,
  tenantDisplayName,
  dateFrom,
  dateTo,
}: {
  tenantId: string;
  tenantDisplayName: string;
  dateFrom: string;
  dateTo: string;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<PlatformRevenuePaymentRow[] | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const cacheRef = useRef<{
    tenantId: string;
    dateFrom: string;
    dateTo: string;
    rows: PlatformRevenuePaymentRow[];
  } | null>(null);

  function loadPayments() {
    const cached = cacheRef.current;
    if (
      cached &&
      cached.tenantId === tenantId &&
      cached.dateFrom === dateFrom &&
      cached.dateTo === dateTo
    ) {
      setRows(cached.rows);
      return;
    }

    setIsLoading(true);
    setLoadFailed(false);
    const supabase = createBrowserSupabaseClient();
    fetchPlatformRevenuePayments(
      supabase,
      tenantId,
      dateFrom || null,
      dateTo || null,
    )
      .then((fetchedRows) => {
        cacheRef.current = { tenantId, dateFrom, dateTo, rows: fetchedRows };
        setRows(fetchedRows);
      })
      .catch(() => setLoadFailed(true))
      .finally(() => setIsLoading(false));
  }

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) loadPayments();
  }

  return (
    <>
      <Button
        onClick={() => handleOpenChange(true)}
        size="sm"
        type="button"
        variant="outline"
      >
        View payments
      </Button>

      <Dialog onOpenChange={handleOpenChange} open={open}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{tenantDisplayName} — payments</DialogTitle>
            <DialogDescription>
              Every online payment behind this school&rsquo;s revenue totals,
              netted for any refunds or corrections.
            </DialogDescription>
          </DialogHeader>

          {isLoading ? (
            <p className="py-4 text-sm text-muted-foreground">Loading…</p>
          ) : loadFailed ? (
            <p className="py-4 text-sm text-destructive">
              Couldn&rsquo;t load payments.{" "}
              <button
                className="font-medium underline underline-offset-2"
                onClick={loadPayments}
                type="button"
              >
                Try again
              </button>
            </p>
          ) : rows && rows.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">
              No online payments in this range.
            </p>
          ) : rows ? (
            <div className="max-h-[50vh] overflow-y-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-normal text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Receipt #</th>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Student</th>
                    <th className="px-3 py-2">Amount</th>
                    <th className="px-3 py-2">Commission</th>
                    <th className="px-3 py-2">Service fee</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      className="border-t transition-colors hover:bg-muted/50"
                      key={row.receiptNumber}
                    >
                      <td className="px-3 py-2">{row.receiptNumber}</td>
                      <td className="px-3 py-2">{row.paymentDate}</td>
                      <td className="px-3 py-2">
                        {row.studentFirstName} {row.studentLastName}
                      </td>
                      <td className="px-3 py-2">
                        {formatAmount(row.netAmount)}
                        {row.netAmount !== row.grossAmount ? (
                          <span className="ml-1 text-xs text-muted-foreground">
                            (of {formatAmount(row.grossAmount)})
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2">
                        {formatAmount(row.netCommissionAmount)}
                      </td>
                      <td className="px-3 py-2">
                        {formatAmount(row.netServiceFeeAmount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
