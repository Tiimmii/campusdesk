import { readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// Story 11.3: "As a Parent or Student, I want to pay a fee balance online
// directly from my dashboard". Story 11.4: "...across multiple partial
// payments" - redesigned mid-implementation so the payer never supplies an
// amount at all; they choose which outstanding fee category to pay, and the
// server computes the next installment amount from that category's
// configured (or default pay-in-full) plan. This suite guards the call-
// order/authorization properties both stories' own code review would
// otherwise have to re-derive by reading the file: no staff-permission
// gating on a payer self-service action, the verify-transaction fallback
// actually gets called when a transaction is still unconfirmed, and
// (Story 11.4) there is no amount field anywhere in this schema/action pair.

const schemasSource = read("src/features/finance/online-payment-schemas.ts");
const actionsSource = read("src/features/finance/online-payment-actions.ts");
const edgeFunctionSource = read("supabase/functions/paystack/index.ts");
const webhookSource = read("supabase/functions/paystack-webhook/index.ts");
const payOnlineControlSource = read(
  "src/features/finance/components/pay-online-control.tsx",
);
const statusBannerSource = read(
  "src/features/finance/components/online-payment-status-banner.tsx",
);

// Story 11.4 (redesigned): the payer never types an amount - they choose a
// fee category, and the server computes what's owed. No amount field should
// exist anywhere in the initiate-payment schema; feeCategoryId replaces it.
assert(
  !/\bamount\w*\s*:/i.test(schemasSource),
  "initiateOnlinePaymentSchema has no amount field at all - the payer never supplies one (Story 11.4's redesign)",
);
assert(
  /feeCategoryId:\s*z\s*\.uuid\(/.test(schemasSource),
  "initiateOnlinePaymentSchema has a feeCategoryId field - the payer chooses which outstanding category to pay",
);

assert(
  actionsSource.includes('supabase.rpc("initiate_online_payment"') &&
    actionsSource.includes('action: "initialize-transaction"') &&
    actionsSource.includes(
      'supabase.rpc(\n    "record_online_payment_authorization_url"',
    ),
  "initiateOnlinePayment calls initiate_online_payment -> the Edge Function's initialize-transaction action -> record_online_payment_authorization_url, in that order",
);

assert(
  actionsSource.includes("p_fee_category_id: parsed.data.feeCategoryId") &&
    !/\bp_amount\w*\s*:/i.test(actionsSource),
  "initiateOnlinePayment passes feeCategoryId through as p_fee_category_id, and never passes any p_amount - the server computes the amount itself (Story 11.4)",
);

assert(
  actionsSource.includes("ONLINE_PAYMENT_FEE_CATEGORY_NOT_FOUND"),
  "initiateOnlinePayment maps ONLINE_PAYMENT_FEE_CATEGORY_NOT_FOUND to a clear failure",
);

assert(
  !actionsSource.includes("requirePermission(") &&
    !actionsSource.includes('"resolve_finance_actor"'),
  "this flow is payer self-service - no staff-permission gate anywhere in the Server Action layer, authorization lives entirely in the RPCs",
);

assert(
  actionsSource.includes("randomUUID()") &&
    !actionsSource.includes("idempotencyKey:"),
  "the idempotency key is generated server-side, not accepted from the client - there is no form to resubmit with a stale key",
);

assert(
  actionsSource.includes('action: "verify-transaction"') &&
    /status === "initiated"[\s\S]*?verify-transaction/.test(actionsSource),
  "checkOnlinePaymentStatus calls the Edge Function's verify-transaction action when the transaction is still initiated",
);

// Scope Decision #6 (Story 11.3): the webhook cannot share the existing
// paystack function's verify_jwt=true - it must be a separate function.
assert(
  webhookSource.includes("x-paystack-signature") &&
    webhookSource.includes("HMAC") &&
    !webhookSource.includes("Authorization"),
  "the webhook authenticates purely via x-paystack-signature, never a Supabase JWT",
);

assert(
  webhookSource.includes("confirm_online_payment") &&
    webhookSource.includes("SUPABASE_SERVICE_ROLE_KEY"),
  "the webhook calls confirm_online_payment via a service-role client, not the caller's own session",
);

assert(
  edgeFunctionSource.includes('case "initialize-transaction"') &&
    edgeFunctionSource.includes('case "verify-transaction"') &&
    edgeFunctionSource.includes("getOwnedTransactionStatus"),
  "both new paystack function actions re-verify transaction ownership before doing anything privileged",
);

// Code review fix (Story 11.3): initializeTransaction must derive every
// money figure from the ownership-verified RPC lookup, never trust the
// request body for amounts/subaccount/email.
assert(
  !edgeFunctionSource.includes("body.totalAmount") &&
    !edgeFunctionSource.includes("body.commissionAmount") &&
    !edgeFunctionSource.includes("body.subaccountCode"),
  "initialize-transaction never reads payment amounts/subaccount from the request body - only from the ownership-verified transaction lookup",
);

// Live feedback (2026-09-03): a payer can opt to pay a category's full
// remaining balance in one go instead of only ever the next installment.
assert(
  /payInFull:\s*z\s*\.boolean\(\)\.optional\(\)\.default\(false\)/.test(
    schemasSource,
  ),
  "initiateOnlinePaymentSchema has a payInFull field, defaulting to false so every existing caller is unaffected",
);
assert(
  actionsSource.includes("p_pay_in_full: parsed.data.payInFull"),
  "initiateOnlinePayment passes payInFull through to initiate_online_payment as p_pay_in_full",
);

assert(
  payOnlineControlSource.includes(
    "const hasInstallmentPlan = balanceDue > nextInstallmentAmount",
  ),
  "PayOnlineControl only shows the secondary pay-in-full option when a split is actually configured (balanceDue differs from the next installment) - not on every category",
);
assert(
  /handlePayClick\(false\)/.test(payOnlineControlSource) &&
    /handlePayClick\(true\)/.test(payOnlineControlSource),
  "PayOnlineControl's primary button pays the next installment (false) and the secondary link pays in full (true) - both go through the same handler, distinguished by the flag",
);

// Live feedback (2026-09-03): a definitive initialize-transaction failure
// (Paystack rejected the request, or the Edge Function was unreachable)
// previously left the transaction row stuck 'initiated' forever, blocking
// every retry via ONLINE_PAYMENT_ALREADY_INITIATED. Both failure branches
// now call mark_online_payment_failed as a best-effort cleanup.
assert(
  actionsSource.includes('supabase.rpc("mark_online_payment_failed"'),
  "initiateOnlinePayment calls mark_online_payment_failed on a definitive initialize-transaction failure",
);
assert(
  (actionsSource.match(/await markOnlinePaymentFailed\(/g) ?? []).length === 2,
  "markOnlinePaymentFailed is called on both the PAYSTACK_UNREACHABLE and PAYSTACK_INITIALIZE_TRANSACTION_FAILED branches",
);
const outcomeUnknownCatchMatch = actionsSource.match(
  /\} catch \{\s*return fail\(\s*"PAYMENT_OUTCOME_UNKNOWN"[\s\S]*?\}\);?\s*\}/,
);
assert(
  outcomeUnknownCatchMatch &&
    !outcomeUnknownCatchMatch[0].includes("markOnlinePaymentFailed"),
  "markOnlinePaymentFailed is NOT called from the PAYMENT_OUTCOME_UNKNOWN catch block (invoke() itself threw) - that outcome is genuinely ambiguous, matching this codebase's established PAYMENT_OUTCOME_UNKNOWN convention of never guessing",
);

// Live feedback (2026-09-03): the banner's own status text flipped to
// "confirmed" while the rest of the page (server-rendered balanceDue, fee
// category list) stayed stale until a manual reload - the original
// implementation deliberately shipped without this ("a reasonable place for
// future real-time/polling if it becomes a live complaint"). router.refresh()
// re-runs the route's server components against the now-updated database.
assert(
  statusBannerSource.includes(
    'import { useRouter, useSearchParams } from "next/navigation"',
  ),
  "OnlinePaymentStatusBanner imports useRouter alongside useSearchParams",
);
assert(
  statusBannerSource.includes("const router = useRouter();"),
  "OnlinePaymentStatusBanner instantiates the router",
);
assert(
  /if \(nextStatus === "confirmed"\) \{\s*router\.refresh\(\);\s*\}/.test(
    statusBannerSource,
  ),
  "OnlinePaymentStatusBanner calls router.refresh() specifically on the confirmed transition, refreshing the stale server-rendered balance/fee data alongside the banner text",
);
assert(
  !/if \(nextStatus === "failed"\) \{\s*router\.refresh\(\);\s*\}/.test(
    statusBannerSource,
  ),
  "router.refresh() is not called on a failed/still-initiated outcome - nothing server-rendered changed for those",
);

console.log("Online payment action wiring verified.");
