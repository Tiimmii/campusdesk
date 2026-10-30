"use client";

import {
  useActionState,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { toast } from "sonner";

import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { Spinner } from "@/components/ui/spinner";
import { ok } from "@/lib/errors/action-result";
import {
  resolvePaymentSubaccountAccount,
  submitPaymentSubaccount,
  type PaymentSubaccountActionState,
  type PaystackBank,
} from "@/features/finance/payment-subaccount-actions";
import type { PaymentSubaccountRow } from "@/features/finance/finance-queries";

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

const initialState: PaymentSubaccountActionState = ok({
  subaccountId: "",
  status: "pending",
});

export function PaymentSubaccountForm({
  tenantId,
  tenantSlug,
  banks,
  existing,
}: {
  tenantId: string;
  tenantSlug: string;
  banks: PaystackBank[];
  existing: PaymentSubaccountRow | null;
}) {
  const [state, formAction] = useActionState(
    submitPaymentSubaccount,
    initialState,
  );
  const error = state.ok === false ? state.error : null;

  const [businessName, setBusinessName] = useState("");
  const [bankCode, setBankCode] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [resolvedAccountName, setResolvedAccountName] = useState<string | null>(
    null,
  );
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [isResolving, startResolveTransition] = useTransition();
  // Code review fix: useRef's argument is evaluated on every render (unlike
  // useState's lazy initializer) - generating a fresh UUID we then discard
  // on every re-render. Lazy-init via a sentinel instead.
  const idempotencyKeyRef = useRef<string | null>(null);
  if (idempotencyKeyRef.current === null) {
    idempotencyKeyRef.current = crypto.randomUUID();
  }
  const previousSuccessIdRef = useRef("");
  // Code review fix: guards against a stale "Verify account" response
  // landing after the user has already edited the fields it was resolving.
  const resolveRequestIdRef = useRef(0);

  // Live-account-lookup UX (like a modern bank app): once a bank is picked
  // and the account number reaches its full 10 digits, resolve
  // automatically after a short pause in typing - no manual "Verify"
  // button. businessName never gates this - resolve-account never uses it.
  const canResolve = bankCode.length > 0 && /^\d{10}$/.test(accountNumber);

  function runResolve() {
    setResolveError(null);
    const requestId = ++resolveRequestIdRef.current;
    startResolveTransition(async () => {
      const result = await resolvePaymentSubaccountAccount({
        tenantId,
        tenantSlug,
        settlementBankCode: bankCode,
        accountNumber,
      });
      if (requestId !== resolveRequestIdRef.current) return;
      if (result.ok) {
        setResolvedAccountName(result.data.accountName);
      } else {
        setResolvedAccountName(null);
        setResolveError(result.error.message);
      }
    });
  }

  // Debounced auto-trigger - waits for a pause in typing/selecting before
  // spending a real Paystack API call, rather than resolving on every
  // keystroke once the 10th digit lands.
  useEffect(() => {
    if (!canResolve) return;
    const timer = setTimeout(runResolve, 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bankCode, accountNumber]);

  // Any change to the bank/account number fields that were actually
  // verified invalidates the previous resolution immediately - the account
  // name shown for confirmation must always match what will actually be
  // submitted, and a stale name must not linger while the user is still
  // editing. Also cancels/invalidates any in-flight lookup for the old
  // values via the requestId bump.
  function resetResolution() {
    resolveRequestIdRef.current += 1;
    setResolvedAccountName(null);
    setResolveError(null);
  }

  useEffect(() => {
    if (
      state.ok &&
      state.data.subaccountId &&
      state.data.subaccountId !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.subaccountId;
      toast.success(state.message ?? "Bank account submitted.");
      idempotencyKeyRef.current = crypto.randomUUID();
    }
    if (!state.ok) {
      if (!state.error.fieldErrors) {
        toast.error(state.error.message);
      }
      // Code review fix: rotate the idempotency key on any terminal failure
      // so a corrected resubmission is treated as a genuinely new attempt,
      // not an exact-key replay that would silently keep the old (wrong)
      // field values. The one exception: an outcome-unknown failure keeps
      // the same key, mirroring record-payment-dialog.tsx's own precedent -
      // that key must survive so a retry can be recognized as the same
      // attempt rather than risking a second live Paystack subaccount.
      const outcomeUnknown =
        state.error.code === "PAYMENT_OUTCOME_UNKNOWN" ||
        state.error.code === "PAYMENT_SUBACCOUNT_OUTCOME_UNKNOWN";
      if (!outcomeUnknown) {
        idempotencyKeyRef.current = crypto.randomUUID();
      }
    }
  }, [state]);

  return (
    <div className="space-y-6">
      <FeedbackMessage tone="neutral">
        When you issue a refund, CampusDesk records it for your books, but
        returning the money to the parent/student is handled by your school
        directly (bank transfer, cash, etc.) — the platform does not move funds
        on your behalf.
      </FeedbackMessage>

      {existing ? (
        <div className="rounded-lg border p-4 text-sm">
          <p className="font-semibold">Current status</p>
          <p className="mt-1 text-muted-foreground">
            {existing.verificationStatus === "verified"
              ? `Verified — payments settle to ${existing.accountName ?? existing.accountNumber}.`
              : existing.verificationStatus === "failed"
                ? `Verification failed: ${existing.verificationError ?? "Unknown error."} You can correct the details below and resubmit.`
                : "Pending verification."}
          </p>
        </div>
      ) : null}

      {existing?.verificationStatus === "verified" ? null : (
        <form action={formAction} className="space-y-4">
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input
            name="idempotencyKey"
            type="hidden"
            value={idempotencyKeyRef.current ?? ""}
          />

          <label className="grid gap-1 text-sm font-medium">
            School / business name
            <input
              className={inputClass}
              name="businessName"
              onChange={(event) => setBusinessName(event.target.value)}
              required
              value={businessName}
            />
            {error?.fieldErrors?.businessName?.[0] ? (
              <span className="text-xs text-destructive">
                {error.fieldErrors.businessName[0]}
              </span>
            ) : null}
          </label>

          <label className="grid gap-1 text-sm font-medium">
            Bank
            {banks.length === 0 ? (
              <span className="text-sm text-muted-foreground">
                Could not load the bank list right now. Refresh the page to try
                again.
              </span>
            ) : (
              <select
                className={inputClass}
                name="settlementBankCode"
                onChange={(event) => {
                  setBankCode(event.target.value);
                  resetResolution();
                }}
                required
                value={bankCode}
              >
                <option disabled value="">
                  Choose a bank
                </option>
                {banks.map((bank) => (
                  <option key={bank.code} value={bank.code}>
                    {bank.name}
                  </option>
                ))}
              </select>
            )}
            {error?.fieldErrors?.settlementBankCode?.[0] ? (
              <span className="text-xs text-destructive">
                {error.fieldErrors.settlementBankCode[0]}
              </span>
            ) : null}
          </label>

          <label className="grid gap-1 text-sm font-medium">
            Account number
            <input
              className={inputClass}
              inputMode="numeric"
              maxLength={10}
              name="accountNumber"
              onChange={(event) => {
                setAccountNumber(event.target.value);
                resetResolution();
              }}
              required
              value={accountNumber}
            />
            {error?.fieldErrors?.accountNumber?.[0] ? (
              <span className="text-xs text-destructive">
                {error.fieldErrors.accountNumber[0]}
              </span>
            ) : null}
          </label>

          {isResolving ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner aria-hidden="true" label="Looking up account" />
              Looking up account…
            </p>
          ) : null}

          {resolveError ? (
            <FeedbackMessage tone="error">
              {resolveError}{" "}
              <button
                className="font-medium underline underline-offset-2"
                onClick={runResolve}
                type="button"
              >
                Try again
              </button>
            </FeedbackMessage>
          ) : null}

          {resolvedAccountName ? (
            <FeedbackMessage tone="success">
              Account resolved: <strong>{resolvedAccountName}</strong>. If this
              doesn&apos;t match your school, double-check the bank and account
              number before continuing.
            </FeedbackMessage>
          ) : null}

          {!state.ok && !error?.fieldErrors ? (
            <FeedbackMessage tone="error">{error?.message}</FeedbackMessage>
          ) : null}

          <PendingButton
            disabled={!resolvedAccountName}
            pendingLabel="Saving bank account"
          >
            Save bank account
          </PendingButton>
        </form>
      )}
    </div>
  );
}
