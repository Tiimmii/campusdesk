"use server";

import { randomUUID } from "node:crypto";

import { getCanonicalAppUrl } from "@/lib/auth/app-url";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  checkOnlinePaymentStatusSchema,
  initiateOnlinePaymentSchema,
} from "@/features/finance/online-payment-schemas";

type PaystackFunctionResponse<T> =
  | { ok: true; data: T; message?: string; requestId: string }
  | {
      ok: false;
      error: { code: string; message: string; details?: unknown };
      requestId: string;
    };

type InitiateRpcRow = {
  transaction_id: string;
  paystack_reference: string;
  base_amount: number;
  commission_amount: number;
  service_fee_amount: number;
  total_amount: number;
  subaccount_code: string | null;
  payer_email: string | null;
  status: "initiated" | "confirmed" | "failed";
  authorization_url: string | null;
};

type InitiateOnlinePaymentData = {
  transactionId: string;
  authorizationUrl: string;
  baseAmount: number;
  commissionAmount: number;
  serviceFeeAmount: number;
  totalAmount: number;
};
export type InitiateOnlinePaymentState =
  ActionResult<InitiateOnlinePaymentData>;

type CheckOnlinePaymentStatusData = {
  status: "initiated" | "confirmed" | "failed";
  paymentId: string | null;
};
export type CheckOnlinePaymentStatusState =
  ActionResult<CheckOnlinePaymentStatusData>;

// This flow is payer self-service (a Parent or Student paying their own/a
// linked student's balance), never a staff action - there is no
// requirePermission/resolve_finance_actor-style permission-code gate
// anywhere in this chain, deliberately. All authorization lives in
// initiate_online_payment's own self-service auth chain (mirrors
// get_own_student_fee_summary), not here.

function mapOnlinePaymentRpcError(message: string): ActionResult<never> {
  if (message.includes("ONLINE_PAYMENT_SUBACCOUNT_NOT_VERIFIED")) {
    return fail(
      "ONLINE_PAYMENT_SUBACCOUNT_NOT_VERIFIED",
      "Online payment isn't available yet — your school is still setting this up.",
    );
  }
  if (message.includes("ONLINE_PAYMENT_NO_BALANCE_DUE")) {
    return fail(
      "ONLINE_PAYMENT_NO_BALANCE_DUE",
      "There's nothing owed right now — this balance is already fully paid.",
    );
  }
  if (message.includes("ONLINE_PAYMENT_ALREADY_INITIATED")) {
    return fail(
      "ONLINE_PAYMENT_ALREADY_INITIATED",
      "You already have a payment in progress for this fee — wait a moment and refresh, or contact support if this persists.",
    );
  }
  if (message.includes("ONLINE_PAYMENT_FEE_CATEGORY_NOT_FOUND")) {
    return fail("NOT_FOUND", "This fee category could not be found.");
  }
  if (message.includes("ONLINE_PAYMENT_STUDENT_NOT_FOUND")) {
    return fail("NOT_FOUND", "This student could not be found.");
  }
  if (
    message.includes("ONLINE_PAYMENT_FORBIDDEN") ||
    message.includes("ONLINE_PAYMENT_PROFILE_REQUIRED") ||
    message.includes("ONLINE_PAYMENT_AUTH_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "You don't have access to pay this balance online.",
    );
  }
  if (message.includes("ONLINE_PAYMENT_TENANT_NOT_ACTIVE")) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for payments right now.",
    );
  }
  if (message.includes("ONLINE_PAYMENT_TENANT_NOT_FOUND")) {
    return fail("NOT_FOUND", "This workspace could not be found.");
  }
  if (message.includes("ONLINE_PAYMENT_MODULE_DISABLED")) {
    return fail("MODULE_DISABLED", "Finance is not enabled for this school.");
  }
  if (message.includes("ONLINE_PAYMENT_TRANSACTION_NOT_FOUND")) {
    return fail("NOT_FOUND", "This payment could not be found.");
  }
  return fail("INTERNAL_ERROR", "This could not be started.");
}

function rpcInitiateRow(data: unknown): InitiateRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as InitiateRpcRow).transaction_id === "string") {
    return row as InitiateRpcRow;
  }
  return null;
}

function callbackUrl(tenantSlug: string, transactionId: string) {
  return `${getCanonicalAppUrl()}/${tenantSlug}/my-fees?onlinePaymentTransactionId=${transactionId}`;
}

// Best-effort: called right after a DEFINITIVE initialize-transaction
// failure (Paystack itself rejected the request, or the Edge Function was
// unreachable) so the transaction row doesn't stay stuck 'initiated'
// forever, permanently blocking retries via ONLINE_PAYMENT_ALREADY_INITIATED.
// Deliberately not called for the PAYMENT_OUTCOME_UNKNOWN branch above -
// that one is genuinely ambiguous (the local invoke() call itself threw),
// so we don't know whether Paystack was ever reached; this codebase's own
// established pattern (payment-actions.ts, purchase-actions.ts) is to leave
// those rows alone rather than guess.
async function markOnlinePaymentFailed(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  transactionId: string,
  failureReason: string,
) {
  const { error } = await supabase.rpc("mark_online_payment_failed", {
    p_transaction_id: transactionId,
    p_failure_reason: failureReason,
  });
  if (error) {
    console.error(
      `[online-payment] mark_online_payment_failed failed for ${transactionId}:`,
      error,
    );
  }
}

export async function initiateOnlinePayment(
  input: unknown,
): Promise<InitiateOnlinePaymentState> {
  const parsed = initiateOnlinePaymentSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check your submission and try again.");
  }

  const supabase = await createServerSupabaseClient();

  // Server-generated, not client-submitted - this is a payer-initiated
  // action with no form to resubmit with a stale key (unlike record-
  // payment's client-generated key, which exists to survive a resubmitted
  // *form*). A retry simply creates a new, independent transaction; the
  // old 'initiated' row is harmlessly abandoned (never confirmable, since
  // confirm_online_payment only ever acts on a reference Paystack itself
  // was told about).
  const idempotencyKey = randomUUID();

  let initiateData: unknown;
  let initiateError: { message: string } | null;
  try {
    const result = await supabase.rpc("initiate_online_payment", {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_student_id: parsed.data.studentId,
      p_fee_category_id: parsed.data.feeCategoryId,
      p_idempotency_key: idempotencyKey,
      p_pay_in_full: parsed.data.payInFull,
    });
    initiateData = result.data;
    initiateError = result.error;
  } catch {
    return fail(
      "PAYMENT_OUTCOME_UNKNOWN",
      "We couldn't reach the server to start this payment — try again.",
    );
  }

  if (initiateError) {
    return attachDebugDetail(
      mapOnlinePaymentRpcError(initiateError.message),
      initiateError.message,
    );
  }

  const initiateRow = rpcInitiateRow(initiateData);
  if (
    !initiateRow ||
    !initiateRow.subaccount_code ||
    !initiateRow.payer_email
  ) {
    return fail("INTERNAL_ERROR", "This could not be started.");
  }

  // Idempotent-replay branches: this only happens if the same idempotency
  // key were ever reused (it's freshly generated above on every call
  // today, so this is defense-in-depth for the RPC's own contract, not a
  // path this Server Action currently drives itself into). A resolved
  // transaction has nothing left to initialize with Paystack.
  if (initiateRow.status === "confirmed") {
    return fail(
      "ONLINE_PAYMENT_ALREADY_CONFIRMED",
      "This payment has already been confirmed.",
    );
  }
  if (initiateRow.status === "failed") {
    return fail(
      "ONLINE_PAYMENT_ALREADY_FAILED",
      "This payment attempt already failed — try again.",
    );
  }
  // Already has an authorization_url from a prior attempt with this exact
  // key - reuse it instead of calling Paystack's initialize action again
  // for the same reference (Paystack rejects re-initializing an already-
  // registered reference).
  if (initiateRow.authorization_url) {
    return ok({
      transactionId: initiateRow.transaction_id,
      authorizationUrl: initiateRow.authorization_url,
      baseAmount: initiateRow.base_amount,
      commissionAmount: initiateRow.commission_amount,
      serviceFeeAmount: initiateRow.service_fee_amount,
      totalAmount: initiateRow.total_amount,
    });
  }

  let initializeResult;
  try {
    initializeResult = await supabase.functions.invoke<
      PaystackFunctionResponse<{ authorizationUrl: string }>
    >("paystack", {
      body: {
        action: "initialize-transaction",
        transactionId: initiateRow.transaction_id,
        callbackUrl: callbackUrl(
          parsed.data.tenantSlug,
          initiateRow.transaction_id,
        ),
      },
    });
  } catch {
    return fail(
      "PAYMENT_OUTCOME_UNKNOWN",
      "We couldn't start checkout — try again.",
    );
  }

  if (initializeResult.error || !initializeResult.data) {
    await markOnlinePaymentFailed(
      supabase,
      initiateRow.transaction_id,
      "initialize_transaction_unreachable",
    );
    return fail("PAYSTACK_UNREACHABLE", "Could not start checkout. Try again.");
  }
  if (!initializeResult.data.ok) {
    await markOnlinePaymentFailed(
      supabase,
      initiateRow.transaction_id,
      initializeResult.data.error.message,
    );
    return attachDebugDetail(
      fail(
        "PAYSTACK_INITIALIZE_TRANSACTION_FAILED",
        "Could not start checkout. Try again.",
      ),
      initializeResult.data.error.message,
    );
  }

  const authorizationUrl = initializeResult.data.data.authorizationUrl;

  // Best-effort: the payer already has everything they need to proceed
  // (authorizationUrl) even if this bookkeeping call itself fails - logged
  // for visibility, not surfaced as a failure of the payment attempt.
  const { error: recordError } = await supabase.rpc(
    "record_online_payment_authorization_url",
    {
      p_transaction_id: initiateRow.transaction_id,
      p_authorization_url: authorizationUrl,
    },
  );
  if (recordError) {
    console.error(
      `[online-payment] record_online_payment_authorization_url failed for ${initiateRow.transaction_id}:`,
      recordError,
    );
  }

  return ok({
    transactionId: initiateRow.transaction_id,
    authorizationUrl,
    baseAmount: initiateRow.base_amount,
    commissionAmount: initiateRow.commission_amount,
    serviceFeeAmount: initiateRow.service_fee_amount,
    totalAmount: initiateRow.total_amount,
  });
}

export async function checkOnlinePaymentStatus(
  input: unknown,
): Promise<CheckOnlinePaymentStatusState> {
  const parsed = checkOnlinePaymentStatusSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check your submission and try again.");
  }

  const supabase = await createServerSupabaseClient();

  const { data: rawData, error } = await supabase
    .rpc("get_online_payment_transaction_status", {
      p_transaction_id: parsed.data.transactionId,
    })
    .single();

  if (error || !rawData) {
    return attachDebugDetail(
      mapOnlinePaymentRpcError(error?.message ?? ""),
      error?.message ?? "unknown error",
    );
  }

  const data = rawData as {
    status: "initiated" | "confirmed" | "failed";
    payment_id: string | null;
  };
  const status = data.status;

  // Still initiated - one-shot "check now" against Paystack in case the
  // webhook hasn't landed yet, so a payer returning from checkout doesn't
  // have to wait on webhook delivery timing.
  if (status === "initiated") {
    try {
      const verifyResult = await supabase.functions.invoke<
        PaystackFunctionResponse<{ status: string }>
      >("paystack", {
        body: {
          action: "verify-transaction",
          transactionId: parsed.data.transactionId,
        },
      });

      if (verifyResult.data?.ok) {
        const verifiedStatus = verifyResult.data.data.status as
          | "initiated"
          | "confirmed"
          | "failed";

        // This exact call just transitioned the transaction to confirmed -
        // the RPC response above predates that, so it never carried the
        // payment id. Re-fetch rather than returning it as null.
        if (verifiedStatus === "confirmed") {
          const { data: refreshed } = await supabase
            .rpc("get_online_payment_transaction_status", {
              p_transaction_id: parsed.data.transactionId,
            })
            .single();
          return ok({
            status: "confirmed",
            paymentId:
              (refreshed as { payment_id: string | null } | null)?.payment_id ??
              null,
          });
        }

        return ok({ status: verifiedStatus, paymentId: null });
      }

      // The Edge Function call itself succeeded at the transport level but
      // returned a mapped failure (e.g. Paystack genuinely unreachable) -
      // this is a real, diagnosable problem, not "still pending," and must
      // not read identically to it in server logs.
      if (verifyResult.data && !verifyResult.data.ok) {
        console.error(
          `[online-payment] verify-transaction mapped failure for ${parsed.data.transactionId}:`,
          verifyResult.data.error,
        );
      } else if (verifyResult.error) {
        console.error(
          `[online-payment] verify-transaction transport error for ${parsed.data.transactionId}:`,
          verifyResult.error,
        );
      }
    } catch (verifyError) {
      console.error(
        `[online-payment] verify-transaction failed for ${parsed.data.transactionId}:`,
        verifyError,
      );
    }
    return ok({ status: "initiated", paymentId: null });
  }

  return ok({ status, paymentId: data.payment_id });
}
