"use client";

import { useRef, useState, useTransition } from "react";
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
import { csvFilename, downloadCsv } from "@/lib/csv-export";
import {
  exportTenantPaymentLedger,
  type LedgerRow,
} from "@/features/finance/export-ledger-actions";
import { exportLedgerToPdf } from "@/features/finance/export-ledger-pdf";

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

const CSV_HEADERS = [
  "Receipt #",
  "Date",
  "Student",
  "Category",
  "Amount",
  "Source",
  "Corrects #",
  "Reference",
  "Note",
];

// Story 11.6: both formats fetch the ledger via the exact same Server
// Action and feed the same rows into their own writer (Scope Decision
// #7). Code review fix: this used to re-fetch independently on every
// button click, so a CSV export followed by a PDF export in the same
// dialog session could show different data if a payment landed in
// between. The last successful fetch is now cached against the date
// range it was fetched for and reused for the other format if that range
// hasn't changed - only a genuinely different range (or the first click)
// triggers a fresh fetch.
export function ExportLedgerDialog({
  tenantId,
  tenantSlug,
  tenantDisplayName,
  logoUrl,
  primaryColor,
}: {
  tenantId: string;
  tenantSlug: string;
  tenantDisplayName: string;
  logoUrl: string | null;
  primaryColor: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [dateError, setDateError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const cacheRef = useRef<{
    startDate: string;
    endDate: string;
    rows: LedgerRow[];
  } | null>(null);

  async function fetchRows(): Promise<LedgerRow[] | null> {
    const cached = cacheRef.current;
    if (
      cached &&
      cached.startDate === startDate &&
      cached.endDate === endDate
    ) {
      return cached.rows;
    }

    const result = await exportTenantPaymentLedger({
      tenantId,
      tenantSlug,
      startDate,
      endDate,
    });
    if (!result.ok) {
      const endDateFieldError = result.error.fieldErrors?.endDate?.[0];
      if (endDateFieldError) {
        setDateError(endDateFieldError);
      } else {
        toast.error(result.error.message);
      }
      return null;
    }

    cacheRef.current = { startDate, endDate, rows: result.data.rows };
    return result.data.rows;
  }

  function handleExport(format: "csv" | "pdf") {
    setDateError(null);
    startTransition(async () => {
      const rows = await fetchRows();
      if (!rows) return;

      if (rows.length === 0) {
        toast.error("No payments found for the selected range.");
        return;
      }

      if (format === "csv") {
        downloadCsv(
          csvFilename(tenantDisplayName, "payment-ledger"),
          CSV_HEADERS,
          rows.map((row) => [
            row.receiptNumber,
            row.paymentDate,
            `${row.studentFirstName} ${row.studentLastName}`,
            row.categoryName,
            row.amount,
            row.source,
            row.correctsReceiptNumber ?? "",
            row.reference ?? "",
            row.note ?? "",
          ]),
        );
      } else {
        try {
          await exportLedgerToPdf({
            rows,
            tenantDisplayName,
            logoUrl,
            primaryColor,
          });
        } catch (error) {
          console.error("[export-ledger] PDF generation failed:", error);
          toast.error("Could not generate the PDF. Try again.");
          return;
        }
      }

      toast.success("Export ready.");
      setOpen(false);
    });
  }

  return (
    <>
      <Button onClick={() => setOpen(true)} type="button" variant="outline">
        Export ledger
      </Button>

      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Export payment ledger</DialogTitle>
            <DialogDescription>
              Every payment, correction, and refund for this school — as a CSV
              for your own accounting software, or a branded PDF to share. Leave
              the dates blank to export the full history.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-4 py-4">
            <label className="grid gap-1 text-sm font-medium">
              Start date (optional)
              <input
                className={inputClass}
                onChange={(event) => {
                  setStartDate(event.target.value);
                  setDateError(null);
                }}
                type="date"
                value={startDate}
              />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              End date (optional)
              <input
                className={inputClass}
                onChange={(event) => {
                  setEndDate(event.target.value);
                  setDateError(null);
                }}
                type="date"
                value={endDate}
              />
              {dateError ? (
                <span className="text-xs text-destructive">{dateError}</span>
              ) : null}
            </label>
          </div>
          <DialogFooter>
            <Button
              disabled={isPending}
              onClick={() => setOpen(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              disabled={isPending}
              onClick={() => handleExport("csv")}
              type="button"
              variant="outline"
            >
              {isPending ? "Exporting…" : "Export CSV"}
            </Button>
            <Button disabled={isPending} onClick={() => handleExport("pdf")}>
              {isPending ? "Exporting…" : "Export PDF"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
