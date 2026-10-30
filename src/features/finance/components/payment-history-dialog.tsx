"use client";

import { useEffect, useRef, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { formatAmount } from "@/features/finance/format-amount";
import {
  fetchStudentPayments,
  type PaymentHistoryRow,
} from "@/features/finance/payment-list-query";
import type { StudentBalanceRow } from "@/features/finance/balance-list-query";
import { CorrectPaymentDialog } from "@/features/finance/components/correct-payment-dialog";
import { RefundPaymentDialog } from "@/features/finance/components/refund-payment-dialog";

function receiptPath(tenantSlug: string, paymentId: string) {
  return `/${tenantSlug}/finance/receipts/${paymentId}`;
}

export function PaymentHistoryDialog({
  tenantId,
  tenantSlug,
  student,
  canCorrectPayments,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  student: StudentBalanceRow;
  canCorrectPayments: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [rows, setRows] = useState<PaymentHistoryRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [correctPaymentTarget, setCorrectPaymentTarget] =
    useState<PaymentHistoryRow | null>(null);
  const [refundPaymentTarget, setRefundPaymentTarget] =
    useState<PaymentHistoryRow | null>(null);

  // Same reasoning as BalancesWorkspace's idempotencyKeysRef for
  // RecordPaymentDialog: CorrectPaymentDialog/RefundPaymentDialog are
  // conditionally mounted, so their own state can't survive a close/reopen.
  // Owned here (per payment id) rather than in BalancesWorkspace, since
  // both actions are scoped to this dialog's own payment list. Refund gets
  // its own independent map, not reused from Correct's - a payment could
  // plausibly need both keys tracked independently across separate
  // open/close cycles of each dialog.
  const idempotencyKeysRef = useRef<Record<string, string>>({});
  const refundIdempotencyKeysRef = useRef<Record<string, string>>({});

  function correctionIdempotencyKey(paymentId: string) {
    const existing = idempotencyKeysRef.current[paymentId];
    if (existing) return existing;
    const key = crypto.randomUUID();
    idempotencyKeysRef.current[paymentId] = key;
    return key;
  }

  function clearCorrectionIdempotencyKey(paymentId: string) {
    delete idempotencyKeysRef.current[paymentId];
  }

  function refundIdempotencyKey(paymentId: string) {
    const existing = refundIdempotencyKeysRef.current[paymentId];
    if (existing) return existing;
    const key = crypto.randomUUID();
    refundIdempotencyKeysRef.current[paymentId] = key;
    return key;
  }

  function clearRefundIdempotencyKey(paymentId: string) {
    delete refundIdempotencyKeysRef.current[paymentId];
  }

  // Mirrors refund_payment's own bound check (000149): the original amount
  // plus every prior correction/refund already recorded against it (signed
  // rows, so this naturally nets out prior partial refunds). Client-side
  // hint only - the RPC remains the actual authority.
  function refundableRemainder(row: PaymentHistoryRow) {
    const priorAdjustments = rows
      .filter((r) => r.correctsPaymentId === row.id)
      .reduce((sum, r) => sum + r.amount, 0);
    return row.amount + priorAdjustments;
  }

  async function load() {
    setIsLoading(true);
    setLoadFailed(false);
    try {
      const supabase = createBrowserSupabaseClient();
      const result = await fetchStudentPayments(
        supabase,
        tenantId,
        student.studentId,
      );
      setRows(result);
    } catch {
      setLoadFailed(true);
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    if (open) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, student.studentId]);

  function handleCorrectionMutated(paymentId: string) {
    clearCorrectionIdempotencyKey(paymentId);
    load();
    onMutated();
  }

  function handleRefundMutated(paymentId: string) {
    clearRefundIdempotencyKey(paymentId);
    load();
    onMutated();
  }

  const runningTotal = rows.reduce((sum, row) => sum + row.amount, 0);
  const receiptNumberById = new Map(
    rows.map((row) => [row.id, row.receiptNumber]),
  );

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Payment history</DialogTitle>
            <DialogDescription>
              {student.firstName} {student.lastName}
              {student.admissionNumber ? ` · ${student.admissionNumber}` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            {loadFailed ? (
              <FeedbackMessage tone="error">
                Couldn&apos;t load payment history. Try again.
              </FeedbackMessage>
            ) : null}
            {isLoading ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No payments recorded yet.
              </p>
            ) : (
              <div className="max-h-[50vh] overflow-y-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-normal text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Receipt #</th>
                      <th className="px-3 py-2">Amount</th>
                      <th className="px-3 py-2">Category</th>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Reference</th>
                      <th className="px-3 py-2">Note / reason</th>
                      <th className="px-3 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr
                        className="border-t transition-colors hover:bg-muted/50"
                        key={row.id}
                      >
                        <td className="px-3 py-2">
                          {row.receiptNumber}
                          {row.correctsPaymentId ? (
                            <Badge className="ml-2" variant="muted">
                              Corrects #
                              {receiptNumberById.get(row.correctsPaymentId) ??
                                "?"}
                            </Badge>
                          ) : null}
                        </td>
                        <td className="px-3 py-2">
                          {formatAmount(row.amount)}
                        </td>
                        <td className="px-3 py-2">{row.paymentCategoryName}</td>
                        <td className="px-3 py-2">{row.paymentDate}</td>
                        <td className="px-3 py-2">{row.reference ?? "—"}</td>
                        <td className="px-3 py-2">{row.note ?? "—"}</td>
                        <td className="space-x-2 px-3 py-2 text-right">
                          {row.correctsPaymentId === null ? (
                            <a
                              className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                              href={receiptPath(tenantSlug, row.id)}
                              rel="noreferrer"
                              target="_blank"
                            >
                              Receipt
                            </a>
                          ) : null}
                          {canCorrectPayments &&
                          row.correctsPaymentId === null ? (
                            <Button
                              onClick={() => setCorrectPaymentTarget(row)}
                              size="sm"
                              type="button"
                              variant="outline"
                            >
                              Correct
                            </Button>
                          ) : null}
                          {canCorrectPayments &&
                          row.correctsPaymentId === null &&
                          refundableRemainder(row) > 0 ? (
                            <Button
                              onClick={() => setRefundPaymentTarget(row)}
                              size="sm"
                              type="button"
                              variant="outline"
                            >
                              Refund
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {rows.length > 0 ? (
              <p className="text-sm text-muted-foreground">
                Running total: {formatAmount(runningTotal)}
              </p>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      {correctPaymentTarget ? (
        <CorrectPaymentDialog
          idempotencyKey={correctionIdempotencyKey(correctPaymentTarget.id)}
          onKeyConsumed={() =>
            clearCorrectionIdempotencyKey(correctPaymentTarget.id)
          }
          onMutated={() => handleCorrectionMutated(correctPaymentTarget.id)}
          onOpenChange={(open) => {
            if (!open) setCorrectPaymentTarget(null);
          }}
          open={Boolean(correctPaymentTarget)}
          payment={correctPaymentTarget}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}

      {refundPaymentTarget ? (
        <RefundPaymentDialog
          idempotencyKey={refundIdempotencyKey(refundPaymentTarget.id)}
          onKeyConsumed={() =>
            clearRefundIdempotencyKey(refundPaymentTarget.id)
          }
          onMutated={() => handleRefundMutated(refundPaymentTarget.id)}
          onOpenChange={(open) => {
            if (!open) setRefundPaymentTarget(null);
          }}
          open={Boolean(refundPaymentTarget)}
          payment={refundPaymentTarget}
          refundableRemainder={refundableRemainder(refundPaymentTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </>
  );
}
