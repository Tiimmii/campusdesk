// S15-1 (Epic 11, Story 11.1): first Edge Function in this codebase.
//
// A thin, stateless Paystack API proxy - no permission/module checking and
// no database writes here (Subtask 2.5). All authorization and persistence
// stays in the RPCs from Task 1, called from the Server Action in Task 3.
// Action-routed by request body rather than three separate functions
// (Subtask 2.1).
//
// Response envelope follows architecture.md's ActionResult/ApiResponse
// shape (Format Patterns, ~lines 353-383) - the same discriminated union
// every Route Handler in this codebase already returns.
//
// Code review fix: `create-subaccount` is the one action here with a real,
// billable, external side effect (it creates a live Paystack resource) and
// no tenant context of its own to gate on - `verify_jwt=true` (config.toml)
// only proves *some* authenticated Supabase session is calling, not that
// the caller holds finance.subaccount.manage for any particular tenant. It
// re-validates that permission itself, forwarding the caller's own JWT into
// a `has_tenant_permission` RPC call - a deliberate, scoped exception to
// Subtask 2.5's "no permission checking" instruction, limited to this one
// action. `list-banks`/`resolve-account` remain pure proxies (read-only,
// no resource created, no reason to add friction).
//
// S15-3 (Story 11.3): this header originally said the Paystack webhook
// receiver would eventually live here too - that plan doesn't survive
// contact with how Supabase Edge Functions actually enforce `verify_jwt`:
// it's a gateway-level check, done BEFORE this file's own code ever runs.
// This function's `verify_jwt=true` (config.toml) is exactly right for its
// four payer/staff-authenticated actions, but Paystack's webhook POST
// carries no Supabase JWT at all - under `verify_jwt=true` it would be
// rejected with 401 before reaching the switch below, regardless of what
// it does. The webhook lives in a brand-new, separate function instead
// (`supabase/functions/paystack-webhook/`, `verify_jwt=false`), authenticated
// purely via `x-paystack-signature`. This function still grew by two new
// actions per its own "keep this router shape easy to extend" note:
// `initialize-transaction` and `verify-transaction`, both payer-authenticated
// (ownership re-verified against `get_online_payment_transaction_status`,
// the same JWT-forwarding shape `callerHoldsSubaccountPermission` already
// established for `create-subaccount`).
//
// S15-7 (Story 11.7): two more actions, `initialize-credit-purchase-
// transaction` and `verify-credit-purchase-transaction`, mirroring
// initializeTransaction/verifyTransaction's exact ownership-verification
// shape but reading from get_broadcast_credit_purchase_transaction_status
// instead, and calling confirm_broadcast_credit_purchase rather than
// confirm_online_payment. Unlike a fee payment, this charge is never split
// (Scope Decision #4) - subaccount/transaction_charge/bearer are omitted
// from the /transaction/initialize call entirely, not passed as null/0, so
// Paystack settles the full amount to CampusDesk's own merchant account (its
// own default behavior when none of those three params are supplied).

import { createClient } from "npm:@supabase/supabase-js@2";

const PAYSTACK_API_BASE = "https://api.paystack.co";
const PAYSTACK_FETCH_TIMEOUT_MS = 10_000;

type ApiResponse<T> =
  | { ok: true; data: T; message?: string; requestId: string }
  | {
      ok: false;
      error: { code: string; message: string; details?: unknown };
      requestId: string;
    };

function ok<T>(data: T, requestId: string): ApiResponse<T> {
  return { ok: true, data, requestId };
}

function fail(
  code: string,
  message: string,
  requestId: string,
  details?: unknown,
): ApiResponse<never> {
  return { ok: false, error: { code, message, details }, requestId };
}

function jsonResponse<T>(body: ApiResponse<T>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

type PaystackListBanksResponse = {
  status: boolean;
  message: string;
  data?: { code: string; name: string }[];
};

type PaystackResolveAccountResponse = {
  status: boolean;
  message: string;
  data?: { account_number: string; account_name: string; bank_id: number };
};

type PaystackCreateSubaccountResponse = {
  status: boolean;
  message: string;
  data?: { subaccount_code: string; account_name: string };
};

async function paystackFetch(path: string, init: RequestInit): Promise<Response> {
  const secretKey = Deno.env.get("PAYSTACK_SECRET_KEY");
  if (!secretKey) {
    throw new Error("PAYSTACK_SECRET_KEY is not configured");
  }
  // Code review fix: a hanging Paystack response with no timeout would
  // block the caller (and leave a payment_subaccounts row at 'pending')
  // for as long as the platform's own function timeout allows.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PAYSTACK_FETCH_TIMEOUT_MS);
  try {
    return await fetch(`${PAYSTACK_API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        ...(init.headers ?? {}),
        Authorization: `Bearer ${secretKey}`,
        "content-type": "application/json",
      },
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function listBanks(requestId: string): Promise<ApiResponse<{ code: string; name: string }[]>> {
  const response = await paystackFetch("/bank?country=nigeria", { method: "GET" });
  const payload = (await response.json()) as PaystackListBanksResponse;

  if (!response.ok || !payload.status) {
    return fail(
      "PAYSTACK_LIST_BANKS_FAILED",
      payload.message || "Could not load the bank list.",
      requestId,
    );
  }

  const banks = (payload.data ?? []).map((bank) => ({ code: bank.code, name: bank.name }));
  return ok(banks, requestId);
}

async function resolveAccount(
  requestId: string,
  accountNumber: unknown,
  bankCode: unknown,
): Promise<ApiResponse<{ accountName: string }>> {
  if (typeof accountNumber !== "string" || typeof bankCode !== "string") {
    return fail(
      "PAYSTACK_INVALID_REQUEST",
      "accountNumber and bankCode are required.",
      requestId,
    );
  }

  const response = await paystackFetch(
    `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`,
    { method: "GET" },
  );
  const payload = (await response.json()) as PaystackResolveAccountResponse;

  if (!response.ok || !payload.status || !payload.data) {
    return fail(
      "PAYSTACK_RESOLVE_ACCOUNT_FAILED",
      payload.message || "Could not resolve this account number.",
      requestId,
    );
  }

  return ok({ accountName: payload.data.account_name }, requestId);
}

async function createSubaccount(
  requestId: string,
  authHeader: string | null,
  tenantId: unknown,
  businessName: unknown,
  settlementBank: unknown,
  accountNumber: unknown,
  percentageCharge: unknown,
): Promise<ApiResponse<{ subaccountCode: string; accountName: string }>> {
  if (
    typeof tenantId !== "string" ||
    typeof businessName !== "string" ||
    typeof settlementBank !== "string" ||
    typeof accountNumber !== "string" ||
    typeof percentageCharge !== "number"
  ) {
    return fail(
      "PAYSTACK_INVALID_REQUEST",
      "tenantId, businessName, settlementBank, accountNumber, and percentageCharge are required.",
      requestId,
    );
  }

  const authorized = await callerHoldsSubaccountPermission(authHeader, tenantId);
  if (!authorized) {
    return fail(
      "FORBIDDEN",
      "This action requires finance.subaccount.manage for the given tenant.",
      requestId,
    );
  }

  const response = await paystackFetch("/subaccount", {
    method: "POST",
    body: JSON.stringify({
      business_name: businessName,
      // The bank code, confirmed via research - not the bank name.
      settlement_bank: settlementBank,
      account_number: accountNumber,
      percentage_charge: percentageCharge,
    }),
  });
  const payload = (await response.json()) as PaystackCreateSubaccountResponse;

  if (
    !response.ok ||
    !payload.status ||
    !payload.data ||
    !payload.data.subaccount_code ||
    !payload.data.account_name
  ) {
    return fail(
      "PAYSTACK_CREATE_SUBACCOUNT_FAILED",
      payload.message || "Paystack returned an incomplete subaccount response.",
      requestId,
    );
  }

  return ok(
    {
      subaccountCode: payload.data.subaccount_code,
      accountName: payload.data.account_name,
    },
    requestId,
  );
}

async function callerHoldsSubaccountPermission(
  authHeader: string | null,
  tenantId: string,
): Promise<boolean> {
  if (!authHeader) return false;

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) {
    throw new Error("SUPABASE_URL/SUPABASE_ANON_KEY are not configured");
  }

  // Forwards the caller's own JWT so has_tenant_permission's internal
  // auth.uid() resolves to the actual calling user, not this function's
  // own identity - the same RPC every Finance RPC already relies on.
  const supabase = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data, error } = await supabase.rpc("has_tenant_permission", {
    target_tenant_id: tenantId,
    target_permission_code: "finance.subaccount.manage",
  });
  return !error && data === true;
}

type PaystackInitializeResponse = {
  status: boolean;
  message: string;
  data?: { authorization_url: string; access_code: string; reference: string };
};

type PaystackVerifyResponse = {
  status: boolean;
  message: string;
  data?: { status: string; reference: string };
};

type OnlinePaymentTransactionStatus = {
  status: string;
  payment_id: string | null;
  paystack_reference: string;
  authorization_url: string | null;
  base_amount: number;
  commission_amount: number;
  service_fee_amount: number;
  total_amount: number;
  subaccount_code: string | null;
  payer_email: string | null;
};

type BroadcastCreditPurchaseTransactionStatus = {
  status: string;
  ledger_entry_id: string | null;
  paystack_reference: string;
  authorization_url: string | null;
  total_amount: number;
  payer_email: string | null;
  credits_amount: number;
};

// Forwards the caller's own JWT so get_online_payment_transaction_status's
// internal auth.uid() ownership check resolves to the actual calling user -
// mirrors callerHoldsSubaccountPermission's exact forwarding shape, but
// re-verifying transaction ownership instead of a tenant permission (this
// story's flow is payer self-service, not a tenant-permission check).
async function getOwnedTransactionStatus(
  authHeader: string | null,
  transactionId: string,
): Promise<OnlinePaymentTransactionStatus | null> {
  if (!authHeader) return null;

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) {
    throw new Error("SUPABASE_URL/SUPABASE_ANON_KEY are not configured");
  }

  const supabase = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data, error } = await supabase
    .rpc("get_online_payment_transaction_status", { p_transaction_id: transactionId })
    .single();

  if (error || !data) return null;
  return data as OnlinePaymentTransactionStatus;
}

// Same JWT-forwarding shape as getOwnedTransactionStatus above, reading
// from the credit-purchase status RPC instead (Story 11.7).
async function getOwnedCreditPurchaseTransactionStatus(
  authHeader: string | null,
  transactionId: string,
): Promise<BroadcastCreditPurchaseTransactionStatus | null> {
  if (!authHeader) return null;

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) {
    throw new Error("SUPABASE_URL/SUPABASE_ANON_KEY are not configured");
  }

  const supabase = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data, error } = await supabase
    .rpc("get_broadcast_credit_purchase_transaction_status", {
      p_transaction_id: transactionId,
    })
    .single();

  if (error || !data) return null;
  return data as BroadcastCreditPurchaseTransactionStatus;
}

// Service-role client for confirm_online_payment - the one RPC in this
// story that is deliberately NOT reachable by a payer's own JWT (Story
// 11.3, Subtask 1.7). First use of the service-role key in this codebase's
// Edge Functions: this is the one action a payer's own JWT is deliberately
// not sufficient for, since confirm_online_payment is service_role-only by
// design, not an oversight.
function getServiceRoleClient() {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY are not configured");
  }
  return createClient(supabaseUrl, serviceRoleKey);
}

async function initializeTransaction(
  requestId: string,
  authHeader: string | null,
  transactionId: unknown,
  callbackUrl: unknown,
): Promise<ApiResponse<{ authorizationUrl: string }>> {
  if (typeof transactionId !== "string" || typeof callbackUrl !== "string") {
    return fail(
      "PAYSTACK_INVALID_REQUEST",
      "transactionId and callbackUrl are required.",
      requestId,
    );
  }

  // Code review fix: every money figure and identity field below now comes
  // exclusively from this ownership-verified lookup, never from the request
  // body. Previously totalAmount/commissionAmount/serviceFeeAmount/
  // subaccountCode/payerEmail/paystackReference were all trusted straight
  // from the caller - getOwnedTransactionStatus only proved the caller
  // owned `transactionId`, not that the amounts they submitted were honest.
  // A payer could call this action directly with a manipulated near-zero
  // amount, get Paystack to charge that instead of their real balance,
  // while confirm_online_payment would still record the original
  // base_amount as paid in full. get_online_payment_transaction_status is
  // now the single authoritative source for all of it.
  const owned = await getOwnedTransactionStatus(authHeader, transactionId);
  if (!owned) {
    return fail("FORBIDDEN", "This transaction does not belong to the caller.", requestId);
  }
  if (!owned.subaccount_code || !owned.payer_email) {
    return fail(
      "PAYSTACK_INVALID_REQUEST",
      "This transaction is missing required subaccount or payer details.",
      requestId,
    );
  }

  const response = await paystackFetch("/transaction/initialize", {
    method: "POST",
    body: JSON.stringify({
      email: owned.payer_email,
      // Paystack amounts are kobo (amount * 100) - this codebase's own
      // storage layer stays Naira `numeric` everywhere; kobo only exists
      // at this API boundary, never persisted.
      amount: Math.round(owned.total_amount * 100),
      reference: owned.paystack_reference,
      subaccount: owned.subaccount_code,
      transaction_charge: Math.round((owned.commission_amount + owned.service_fee_amount) * 100),
      bearer: "account",
      channels: ["card", "bank_transfer", "ussd"],
      callback_url: callbackUrl,
    }),
  });
  const payload = (await response.json()) as PaystackInitializeResponse;

  if (!response.ok || !payload.status || !payload.data?.authorization_url) {
    return fail(
      "PAYSTACK_INITIALIZE_TRANSACTION_FAILED",
      payload.message || "Paystack could not initialize this transaction.",
      requestId,
    );
  }

  return ok({ authorizationUrl: payload.data.authorization_url }, requestId);
}

async function verifyTransaction(
  requestId: string,
  authHeader: string | null,
  transactionId: unknown,
): Promise<ApiResponse<{ status: string }>> {
  if (typeof transactionId !== "string") {
    return fail("PAYSTACK_INVALID_REQUEST", "transactionId is required.", requestId);
  }

  const owned = await getOwnedTransactionStatus(authHeader, transactionId);
  if (!owned) {
    return fail("FORBIDDEN", "This transaction does not belong to the caller.", requestId);
  }

  // Already resolved (by the webhook, most likely) - no need to hit
  // Paystack again.
  if (owned.status !== "initiated") {
    return ok({ status: owned.status }, requestId);
  }

  const response = await paystackFetch(
    `/transaction/verify/${encodeURIComponent(owned.paystack_reference)}`,
    { method: "GET" },
  );
  const payload = (await response.json()) as PaystackVerifyResponse;

  if (!response.ok || !payload.status || !payload.data) {
    return fail(
      "PAYSTACK_VERIFY_TRANSACTION_FAILED",
      payload.message || "Paystack could not verify this transaction.",
      requestId,
    );
  }

  // Code review fix: only a TERMINAL Paystack status may reach
  // confirm_online_payment. An async channel (bank transfer, USSD) can
  // still be genuinely settling when the payer returns to /my-fees and
  // this one-shot check fires - Paystack reports that as 'pending' (or
  // similar), not 'success'. Forwarding a non-terminal status straight
  // through previously made confirm_online_payment mark the transaction
  // 'failed' (its own rule: anything other than the literal string
  // 'success' is not-paid) even though the payment might still complete
  // moments later via the real webhook - a false "didn't go through" the
  // payer would see for a payment that was never actually done processing.
  // Leaving the transaction 'initiated' here costs nothing: the webhook
  // remains free to confirm it correctly whenever it actually arrives.
  if (!["success", "failed", "abandoned"].includes(payload.data.status)) {
    return ok({ status: "initiated" }, requestId);
  }

  // confirm_online_payment treats anything other than the literal string
  // 'success' as not-paid (AC3's ambiguous-outcome guarantee) - pass
  // Paystack's own status straight through, no local reinterpretation.
  const serviceRoleClient = getServiceRoleClient();
  const { data: confirmed, error: confirmError } = await serviceRoleClient
    .rpc("confirm_online_payment", {
      p_paystack_reference: owned.paystack_reference,
      p_paystack_status: payload.data.status,
      p_gateway_response: payload.data,
    })
    .single();

  if (confirmError || !confirmed) {
    return fail(
      "ONLINE_PAYMENT_CONFIRM_FAILED",
      "Could not confirm this payment right now.",
      requestId,
    );
  }

  const finalStatus = payload.data.status === "success" ? "confirmed" : "failed";
  return ok({ status: finalStatus }, requestId);
}

// Story 11.7: mirrors initializeTransaction exactly, except the money
// figures/identity come from get_broadcast_credit_purchase_transaction_status
// (never the request body, same reasoning as initializeTransaction's own
// code-review fix) and the Paystack call omits subaccount/transaction_charge/
// bearer entirely (Scope Decision #4) - this charge settles 100% to CampusDesk,
// there is no school share to route.
async function initializeCreditPurchaseTransaction(
  requestId: string,
  authHeader: string | null,
  transactionId: unknown,
  callbackUrl: unknown,
): Promise<ApiResponse<{ authorizationUrl: string }>> {
  if (typeof transactionId !== "string" || typeof callbackUrl !== "string") {
    return fail(
      "PAYSTACK_INVALID_REQUEST",
      "transactionId and callbackUrl are required.",
      requestId,
    );
  }

  const owned = await getOwnedCreditPurchaseTransactionStatus(authHeader, transactionId);
  if (!owned) {
    return fail("FORBIDDEN", "This transaction does not belong to the caller.", requestId);
  }
  if (!owned.payer_email) {
    return fail(
      "PAYSTACK_INVALID_REQUEST",
      "This transaction is missing required payer details.",
      requestId,
    );
  }

  const response = await paystackFetch("/transaction/initialize", {
    method: "POST",
    body: JSON.stringify({
      email: owned.payer_email,
      amount: Math.round(owned.total_amount * 100),
      reference: owned.paystack_reference,
      channels: ["card", "bank_transfer", "ussd"],
      callback_url: callbackUrl,
    }),
  });
  const payload = (await response.json()) as PaystackInitializeResponse;

  if (!response.ok || !payload.status || !payload.data?.authorization_url) {
    return fail(
      "PAYSTACK_INITIALIZE_TRANSACTION_FAILED",
      payload.message || "Paystack could not initialize this transaction.",
      requestId,
    );
  }

  return ok({ authorizationUrl: payload.data.authorization_url }, requestId);
}

// Story 11.7: mirrors verifyTransaction exactly, calling
// confirm_broadcast_credit_purchase instead of confirm_online_payment.
async function verifyCreditPurchaseTransaction(
  requestId: string,
  authHeader: string | null,
  transactionId: unknown,
): Promise<ApiResponse<{ status: string }>> {
  if (typeof transactionId !== "string") {
    return fail("PAYSTACK_INVALID_REQUEST", "transactionId is required.", requestId);
  }

  const owned = await getOwnedCreditPurchaseTransactionStatus(authHeader, transactionId);
  if (!owned) {
    return fail("FORBIDDEN", "This transaction does not belong to the caller.", requestId);
  }

  if (owned.status !== "initiated") {
    return ok({ status: owned.status }, requestId);
  }

  const response = await paystackFetch(
    `/transaction/verify/${encodeURIComponent(owned.paystack_reference)}`,
    { method: "GET" },
  );
  const payload = (await response.json()) as PaystackVerifyResponse;

  if (!response.ok || !payload.status || !payload.data) {
    return fail(
      "PAYSTACK_VERIFY_TRANSACTION_FAILED",
      payload.message || "Paystack could not verify this transaction.",
      requestId,
    );
  }

  // Same non-terminal-status guard as verifyTransaction above - an async
  // channel can still be genuinely settling when this one-shot check fires.
  if (!["success", "failed", "abandoned"].includes(payload.data.status)) {
    return ok({ status: "initiated" }, requestId);
  }

  const serviceRoleClient = getServiceRoleClient();
  const { data: confirmed, error: confirmError } = await serviceRoleClient
    .rpc("confirm_broadcast_credit_purchase", {
      p_paystack_reference: owned.paystack_reference,
      p_paystack_status: payload.data.status,
      p_gateway_response: payload.data,
    })
    .single();

  if (confirmError || !confirmed) {
    return fail(
      "BROADCAST_CREDIT_PURCHASE_CONFIRM_FAILED",
      "Could not confirm this purchase right now.",
      requestId,
    );
  }

  const finalStatus = payload.data.status === "success" ? "confirmed" : "failed";
  return ok({ status: finalStatus }, requestId);
}

Deno.serve(async (req: Request) => {
  const requestId = crypto.randomUUID();

  if (req.method !== "POST") {
    return jsonResponse(fail("METHOD_NOT_ALLOWED", "Use POST.", requestId), 405);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse(
      fail("INVALID_JSON", "Request body must be valid JSON.", requestId),
      400,
    );
  }

  // Every branch below returns HTTP 200 regardless of the envelope's own
  // `ok` value - a mapped Paystack failure (bad account number, etc.) is an
  // expected domain outcome, not a transport failure, matching this
  // codebase's own Server Action convention of never throwing for expected
  // failures. This matters mechanically, not just stylistically: the
  // Supabase JS client's functions.invoke() only populates `data` with the
  // parsed body on a 2xx response - any non-2xx makes it discard the body
  // and populate `error` (a FunctionsHttpError) instead, which would force
  // the calling Server Action to unpack a raw Response object instead of
  // reading `data.ok`/`data.error` directly. Non-2xx is reserved below for
  // genuine unexpected failures (bad request shape, unhandled exception),
  // which the Server Action already treats as an ambiguous/failed outcome
  // regardless of how the SDK surfaces them.
  try {
    switch (body.action) {
      case "list-banks": {
        const result = await listBanks(requestId);
        return jsonResponse(result, 200);
      }
      case "resolve-account": {
        const result = await resolveAccount(requestId, body.accountNumber, body.bankCode);
        return jsonResponse(result, 200);
      }
      case "create-subaccount": {
        const result = await createSubaccount(
          requestId,
          req.headers.get("Authorization"),
          body.tenantId,
          body.businessName,
          body.settlementBank,
          body.accountNumber,
          body.percentageCharge,
        );
        return jsonResponse(result, 200);
      }
      case "initialize-transaction": {
        const result = await initializeTransaction(
          requestId,
          req.headers.get("Authorization"),
          body.transactionId,
          body.callbackUrl,
        );
        return jsonResponse(result, 200);
      }
      case "verify-transaction": {
        const result = await verifyTransaction(
          requestId,
          req.headers.get("Authorization"),
          body.transactionId,
        );
        return jsonResponse(result, 200);
      }
      case "initialize-credit-purchase-transaction": {
        const result = await initializeCreditPurchaseTransaction(
          requestId,
          req.headers.get("Authorization"),
          body.transactionId,
          body.callbackUrl,
        );
        return jsonResponse(result, 200);
      }
      case "verify-credit-purchase-transaction": {
        const result = await verifyCreditPurchaseTransaction(
          requestId,
          req.headers.get("Authorization"),
          body.transactionId,
        );
        return jsonResponse(result, 200);
      }
      default:
        return jsonResponse(
          fail("UNKNOWN_ACTION", `Unknown action: ${String(body.action)}`, requestId),
          400,
        );
    }
  } catch (error) {
    console.error(`[paystack:${requestId}]`, error);
    return jsonResponse(
      fail("INTERNAL_ERROR", "Something went wrong calling Paystack.", requestId),
      500,
    );
  }
});
