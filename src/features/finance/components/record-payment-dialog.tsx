"use client";

import { useActionState, useEffect, useRef } from "react";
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
import { recordPayment } from "@/features/finance/payment-actions";
import type { FinanceCategoryRow } from "@/features/finance/finance-queries";
import type { StudentBalanceRow } from "@/features/finance/balance-list-query";

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function today() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function RecordPaymentDialog({
  tenantId,
  tenantSlug,
  student,
  paymentCategories,
  idempotencyKey,
  open,
  onOpenChange,
  onMutated,
  onKeyConsumed,
}: {
  tenantId: string;
  tenantSlug: string;
  student: StudentBalanceRow;
  paymentCategories: FinanceCategoryRow[];
  // Owned by the parent, not this dialog — it must survive a close/reopen
  // cycle for the same student so a retry after PAYMENT_OUTCOME_UNKNOWN is
  // recognized as a safe no-op rather than generating a fresh key on every
  // remount (this dialog is conditionally mounted, so its own local state
  // cannot survive being closed).
  idempotencyKey: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
  // Called when the RPC reports the key was reused with a different
  // payload — the parent must drop its cached key so the next open gets a
  // fresh one instead of repeating the same collision.
  onKeyConsumed: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    recordPayment,
    initialFinanceActionState,
  );
  const error = state.ok === false ? state.error : null;
  const outcomeUnknown = error?.code === "PAYMENT_OUTCOME_UNKNOWN";
  const keyReused = error?.code === "PAYMENT_IDEMPOTENCY_KEY_REUSED";
  const previousSuccessIdRef = useRef("");
  const previousKeyReusedRef = useRef(false);
  const activeCategories = paymentCategories.filter(
    (category) => category.status === "active",
  );

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Payment recorded.");
      onOpenChange(false);
      onMutated();
    }
    if (keyReused && !previousKeyReusedRef.current) {
      previousKeyReusedRef.current = true;
      onKeyConsumed();
    }
    if (
      !state.ok &&
      !state.error.fieldErrors &&
      !outcomeUnknown &&
      !keyReused
    ) {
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
          <input name="studentId" type="hidden" value={student.studentId} />
          <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
          <DialogHeader>
            <DialogTitle>Record payment</DialogTitle>
            <DialogDescription>
              {student.firstName} {student.lastName}
              {student.admissionNumber ? ` · ${student.admissionNumber}` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            {outcomeUnknown || keyReused ? (
              <FeedbackMessage tone="error">{error?.message}</FeedbackMessage>
            ) : null}
            <label className="grid gap-1 text-sm font-medium">
              Payment category
              {activeCategories.length === 0 ? (
                <span className="text-sm text-muted-foreground">
                  No active payment categories. Add or reactivate one from
                  Payment Categories before recording a payment.
                </span>
              ) : (
                <select
                  className={inputClass}
                  defaultValue=""
                  name="paymentCategoryId"
                  required
                >
                  <option disabled value="">
                    Choose a payment category
                  </option>
                  {activeCategories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              )}
              {error?.fieldErrors?.paymentCategoryId?.[0] ? (
                <span className="text-xs text-destructive">
                  {error.fieldErrors.paymentCategoryId[0]}
                </span>
              ) : null}
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Amount
              <input
                className={inputClass}
                min="0.01"
                name="amount"
                required
                step="0.01"
                type="number"
              />
              {error?.fieldErrors?.amount?.[0] ? (
                <span className="text-xs text-destructive">
                  {error.fieldErrors.amount[0]}
                </span>
              ) : null}
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Date
              <input
                className={inputClass}
                defaultValue={today()}
                max={today()}
                name="paymentDate"
                required
                type="date"
              />
              {error?.fieldErrors?.paymentDate?.[0] ? (
                <span className="text-xs text-destructive">
                  {error.fieldErrors.paymentDate[0]}
                </span>
              ) : null}
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Reference (optional)
              <input className={inputClass} maxLength={200} name="reference" />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Note (optional)
              <textarea
                className={inputClass}
                maxLength={2000}
                name="note"
                rows={2}
              />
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
              disabled={activeCategories.length === 0}
              pendingLabel="Recording"
            >
              Record payment
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
