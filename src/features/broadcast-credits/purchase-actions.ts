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
  checkBroadcastCreditPurchaseStatusSchema,
  initiateBroadcastCreditPurchaseSchema,
} from "@/features/broadcast-credits/purchase-schemas";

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
  credits_amount: number;
  total_amount: number;
  payer_email: string | null;
  status: "initiated" | "confirmed" | "failed";
  authorization_url: string | null;
};

type InitiateBroadcastCreditPurchaseData = {
  transactionId: string;
  authorizationUrl: string;
  creditsAmount: number;
  totalAmount: number;
};
export type InitiateBroadcastCreditPurchaseState =
  ActionResult<InitiateBroadcastCreditPurchaseData>;

type CheckBroadcastCreditPurchaseStatusData = {
  status: "initiated" | "confirmed" | "failed";
  ledgerEntryId: string | null;
};
export type CheckBroadcastCreditPurchaseStatusState =
  ActionResult<CheckBroadcastCreditPurchaseStatusData>;

// This flow is tenant-permission-gated (broadcast_credits.purchase), not
// payer self-service - initiate_broadcast_credit_purchase does its own
// has_tenant_permission check; there is no requirePermission call here,
// mirroring initiateOnlinePayment's own "all authorization lives in the RPC"
// precedent (000146) rather than duplicating the check at this layer.

function mapBroadcastCreditPurchaseRpcError(
  message: string,
): ActionResult<never> {
  if (message.includes("BROADCAST_CREDIT_PURCHASE_SUBACCOUNT_NOT_VERIFIED")) {
    return fail(
      "BROADCAST_CREDIT_PURCHASE_SUBACCOUNT_NOT_VERIFIED",
      "Online payment isn't available yet — set up your school's bank account first (Finance > Payment settings).",
    );
  }
  if (message.includes("BROADCAST_CREDIT_PURCHASE_PRICING_NOT_CONFIGURED")) {
    return fail(
      "BROADCAST_CREDIT_PURCHASE_PRICING_NOT_CONFIGURED",
      "Credit purchases aren't available yet — contact Platform to set a price.",
    );
  }
  if (message.includes("BROADCAST_CREDIT_PURCHASE_INVALID_AMOUNT")) {
    return fail("VALIDATION_FAILED", "Enter a valid number of credits.", {
      fieldErrors: {
        creditsAmount: ["Enter a whole number between 1 and 1,000,000."],
      },
    });
  }
  if (message.includes("BROADCAST_CREDIT_PURCHASE_IDEMPOTENCY_KEY_REUSED")) {
    return fail(
      "VALIDATION_FAILED",
      "This purchase was already submitted with different values. Refresh and try again.",
    );
  }
  if (
    message.includes("BROADCAST_CREDIT_PURCHASE_FORBIDDEN") ||
    message.includes("BROADCAST_CREDIT_PURCHASE_PROFILE_REQUIRED") ||
    message.includes("BROADCAST_CREDIT_PURCHASE_AUTH_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "You don't have access to purchase broadcast credits.",
    );
  }
  if (message.includes("BROADCAST_CREDIT_PURCHASE_TENANT_NOT_ACTIVE")) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for purchases right now.",
    );
  }
  if (message.includes("BROADCAST_CREDIT_PURCHASE_TENANT_NOT_FOUND")) {
    return fail("NOT_FOUND", "This workspace could not be found.");
  }
  if (message.includes("BROADCAST_CREDIT_PURCHASE_MODULE_DISABLED")) {
    return fail(
      "MODULE_DISABLED",
      "Email Broadcasting is not enabled for this school.",
    );
  }
  if (message.includes("BROADCAST_CREDIT_PURCHASE_TRANSACTION_NOT_FOUND")) {
    return fail("NOT_FOUND", "This purchase could not be found.");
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
  return `${getCanonicalAppUrl()}/${tenantSlug}/broadcasts?broadcastCreditPurchaseTransactionId=${transactionId}`;
}

export async function initiateBroadcastCreditPurchase(
  input: unknown,
): Promise<InitiateBroadcastCreditPurchaseState> {
  const parsed = initiateBroadcastCreditPurchaseSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check your submission and try again.");
  }

  const supabase = await createServerSupabaseClient();

  // Server-generated, not client-submitted - matches initiateOnlinePayment's
  // own reasoning (000146): this is a directly-invoked Server Action with no
  // form to resubmit with a stale key, so a retry simply creates a new,
  // independent transaction.
  const idempotencyKey = randomUUID();

  let initiateData: unknown;
  let initiateError: { message: string } | null;
  try {
    const result = await supabase.rpc("initiate_broadcast_credit_purchase", {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_credits_amount: parsed.data.creditsAmount,
      p_idempotency_key: idempotencyKey,
    });
    initiateData = result.data;
    initiateError = result.error;
  } catch {
    return fail(
      "PAYMENT_OUTCOME_UNKNOWN",
      "We couldn't reach the server to start this purchase — try again.",
    );
  }

  if (initiateError) {
    return attachDebugDetail(
      mapBroadcastCreditPurchaseRpcError(initiateError.message),
      initiateError.message,
    );
  }

  const initiateRow = rpcInitiateRow(initiateData);
  if (!initiateRow || !initiateRow.payer_email) {
    return fail("INTERNAL_ERROR", "This could not be started.");
  }

  if (initiateRow.status === "confirmed") {
    return fail(
      "BROADCAST_CREDIT_PURCHASE_ALREADY_CONFIRMED",
      "This purchase has already been confirmed.",
    );
  }
  if (initiateRow.status === "failed") {
    return fail(
      "BROADCAST_CREDIT_PURCHASE_ALREADY_FAILED",
      "This purchase attempt already failed — try again.",
    );
  }
  if (initiateRow.authorization_url) {
    return ok({
      transactionId: initiateRow.transaction_id,
      authorizationUrl: initiateRow.authorization_url,
      creditsAmount: initiateRow.credits_amount,
      totalAmount: initiateRow.total_amount,
    });
  }

  let initializeResult;
  try {
    initializeResult = await supabase.functions.invoke<
      PaystackFunctionResponse<{ authorizationUrl: string }>
    >("paystack", {
      body: {
        action: "initialize-credit-purchase-transaction",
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
    return fail("PAYSTACK_UNREACHABLE", "Could not start checkout. Try again.");
  }
  if (!initializeResult.data.ok) {
    return attachDebugDetail(
      fail(
        "PAYSTACK_INITIALIZE_TRANSACTION_FAILED",
        "Could not start checkout. Try again.",
      ),
      initializeResult.data.error.message,
    );
  }

  const authorizationUrl = initializeResult.data.data.authorizationUrl;

  // Review fix: persist authorization_url so an idempotency-key replay
  // (e.g. a future "resume checkout" caller) can reuse it instead of
  // re-calling Paystack's initialize for an already-registered reference,
  // mirroring initiateOnlinePayment's own call to
  // record_online_payment_authorization_url (000146). Best-effort - the
  // caller already has everything they need (authorizationUrl) even if
  // this bookkeeping call itself fails.
  const { error: recordError } = await supabase.rpc(
    "record_broadcast_credit_purchase_authorization_url",
    {
      p_transaction_id: initiateRow.transaction_id,
      p_authorization_url: authorizationUrl,
    },
  );
  if (recordError) {
    console.error(
      `[broadcast-credit-purchase] record_broadcast_credit_purchase_authorization_url failed for ${initiateRow.transaction_id}:`,
      recordError,
    );
  }

  return ok({
    transactionId: initiateRow.transaction_id,
    authorizationUrl,
    creditsAmount: initiateRow.credits_amount,
    totalAmount: initiateRow.total_amount,
  });
}

export async function checkBroadcastCreditPurchaseStatus(
  input: unknown,
): Promise<CheckBroadcastCreditPurchaseStatusState> {
  const parsed = checkBroadcastCreditPurchaseStatusSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check your submission and try again.");
  }

  const supabase = await createServerSupabaseClient();

  const { data: rawData, error } = await supabase
    .rpc("get_broadcast_credit_purchase_transaction_status", {
      p_transaction_id: parsed.data.transactionId,
    })
    .single();

  if (error || !rawData) {
    return attachDebugDetail(
      mapBroadcastCreditPurchaseRpcError(error?.message ?? ""),
      error?.message ?? "unknown error",
    );
  }

  const data = rawData as {
    status: "initiated" | "confirmed" | "failed";
    ledger_entry_id: string | null;
  };
  const status = data.status;

  if (status === "initiated") {
    try {
      const verifyResult = await supabase.functions.invoke<
        PaystackFunctionResponse<{ status: string }>
      >("paystack", {
        body: {
          action: "verify-credit-purchase-transaction",
          transactionId: parsed.data.transactionId,
        },
      });

      if (verifyResult.data?.ok) {
        const verifiedStatus = verifyResult.data.data.status as
          | "initiated"
          | "confirmed"
          | "failed";

        if (verifiedStatus === "confirmed") {
          const { data: refreshed } = await supabase
            .rpc("get_broadcast_credit_purchase_transaction_status", {
              p_transaction_id: parsed.data.transactionId,
            })
            .single();
          return ok({
            status: "confirmed",
            ledgerEntryId:
              (refreshed as { ledger_entry_id: string | null } | null)
                ?.ledger_entry_id ?? null,
          });
        }

        return ok({ status: verifiedStatus, ledgerEntryId: null });
      }

      if (verifyResult.data && !verifyResult.data.ok) {
        console.error(
          `[broadcast-credit-purchase] verify-credit-purchase-transaction mapped failure for ${parsed.data.transactionId}:`,
          verifyResult.data.error,
        );
      } else if (verifyResult.error) {
        console.error(
          `[broadcast-credit-purchase] verify-credit-purchase-transaction transport error for ${parsed.data.transactionId}:`,
          verifyResult.error,
        );
      }
    } catch (verifyError) {
      console.error(
        `[broadcast-credit-purchase] verify-credit-purchase-transaction failed for ${parsed.data.transactionId}:`,
        verifyError,
      );
    }
    return ok({ status: "initiated", ledgerEntryId: null });
  }

  return ok({ status, ledgerEntryId: data.ledger_entry_id });
}
