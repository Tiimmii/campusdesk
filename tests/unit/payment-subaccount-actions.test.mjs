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

// Story 11.1: "As a School Administrator, I want to set up my school's
// Paystack subaccount". Scope Decision #1 explicitly rejected a Server
// Action calling Paystack's REST API directly - this suite guards against
// that regression, and confirms the two safety properties this story's own
// code review would otherwise have to re-derive by reading the file: an
// Platform platform actor can never submit a school's subaccount, and a
// pending row is never left stuck if the Edge Function call fails.

const actionsSource = read(
  "src/features/finance/payment-subaccount-actions.ts",
);
const edgeFunctionSource = read("supabase/functions/paystack/index.ts");

assert(
  actionsSource.includes("isPlatformActor") &&
    (actionsSource.match(/"FORBIDDEN"/g) ?? []).length >= 1,
  "the Server Action layer rejects Platform platform actors, not just the RPC layer",
);

assert(
  (actionsSource.match(/supabase\.functions\.invoke</g) ?? []).length >= 4 &&
    !actionsSource.includes("fetch(`https://api.paystack.co"),
  "Paystack is only ever called through supabase.functions.invoke('paystack', ...) - never a raw fetch to Paystack's API directly (the rejected Scope Decision #1 alternative)",
);

assert(
  (actionsSource.match(/finalize_payment_subaccount/g) ?? []).length >= 2 &&
    actionsSource.includes('finalize("verified"') &&
    actionsSource.includes('finalize("failed"'),
  "finalize_payment_subaccount is called on both the success and failure paths of the Edge Function call chain",
);

assert(
  actionsSource.includes('await finalize("failed"') &&
    /catch \(error\) \{[\s\S]*?await finalize\("failed"/.test(actionsSource),
  "a thrown/unreachable Edge Function call still finalizes as failed - the row is never left stuck at 'pending'",
);

// Code review fix (decision): create-subaccount is the one action with a
// real external side effect and no tenant context of its own - it alone
// re-validates finance.subaccount.manage via has_tenant_permission, a
// deliberate, scoped exception to Subtask 2.5's "no permission checking"
// instruction. list-banks/resolve-account remain pure proxies.
assert(
  edgeFunctionSource.includes("has_tenant_permission") &&
    edgeFunctionSource.includes("callerHoldsSubaccountPermission"),
  "create-subaccount re-validates the caller holds finance.subaccount.manage before calling Paystack",
);
assert(
  !edgeFunctionSource.includes("has_active_tenant_module") &&
    !edgeFunctionSource.includes(".from("),
  "the paystack Edge Function still does no module checking and no database writes - it is a Paystack proxy plus one scoped permission check",
);

// Code review fix: outcome_unknown must be true only for the genuinely
// ambiguous "Edge Function call itself threw" path, and false for a
// definite, Paystack-reported rejection - conflating the two would let an
// ordinary retry silently reset a row that may already have a live
// Paystack subaccount behind it.
assert(
  /outcomeUnknown: true,?\s*\}\);[\s\S]*?revalidatePath\(path\);\s*return fail\(\s*"PAYMENT_SUBACCOUNT_VERIFICATION_FAILED",\s*"Could not confirm your bank account/.test(
    actionsSource,
  ),
  "the Edge-Function-unreachable catch path finalizes with outcomeUnknown: true",
);
assert(
  (actionsSource.match(/outcomeUnknown: false,?/g) ?? []).length >= 2,
  "both mapped (definite) Paystack failure branches finalize with outcomeUnknown: false",
);

console.log("Payment subaccount Server Action wiring verified.");
