import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read("supabase/migrations/000149_refund_a_payment.sql");

test("Story 11.5's refund_payment gates through resolve_finance_actor with finance.payments.correct before the idempotency lookup", () => {
  const start = migration.indexOf(
    "create or replace function public.refund_payment",
  );
  assert(start !== -1, "refund_payment function not found");
  const body = migration.slice(start);
  const authIndex = body.indexOf(
    "resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.payments.correct')",
  );
  const idempotencyCheckIndex = body.indexOf("v_existing_id is not null");
  assert(
    authIndex !== -1,
    "must call resolve_finance_actor with finance.payments.correct - Scope Decision #5, reuses the existing permission",
  );
  assert(
    idempotencyCheckIndex !== -1,
    "must check for an existing idempotency-key row",
  );
  assert(
    authIndex < idempotencyCheckIndex,
    "resolve_finance_actor must run before the idempotency-key lookup",
  );
});

test("Story 11.5's refund_payment rejects correcting an already-correction row and requires a reason", () => {
  const start = migration.indexOf(
    "create or replace function public.refund_payment",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(body.includes("FINANCE_PAYMENT_CANNOT_CORRECT_A_CORRECTION"));
  assert(body.includes("FINANCE_REFUND_REASON_REQUIRED"));
  assert(
    body.includes("FINANCE_REFUND_INVALID_AMOUNT"),
    "must reject a non-positive amount with its own refund-specific code",
  );
});

test("Story 11.5's refund_payment amount is always positive input, negated internally - never a signed adjustment", () => {
  const start = migration.indexOf(
    "create or replace function public.refund_payment",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(
    body.includes("p_refund_amount is null or p_refund_amount <= 0"),
    "rejects zero/negative input, unlike correct_payment's != 0 check which allows negative",
  );
  assert(
    body.includes("-p_refund_amount"),
    "the stored row's amount is the negation of the positive input",
  );
});

test("Story 11.5's refund_payment enforces the one genuinely new bound: cannot exceed what remains of the payment (AC4)", () => {
  const start = migration.indexOf(
    "create or replace function public.refund_payment",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(
    body.includes("FINANCE_REFUND_EXCEEDS_PAYMENT_AMOUNT"),
    "must have a distinct exceeds-amount error code",
  );
  assert(
    body.includes("v_original.amount + coalesce(sum(p.amount), 0)"),
    "the bound must net out prior corrections/refunds already recorded against the payment, not just compare against the original amount alone",
  );
  assert(body.includes("p.corrects_payment_id = p_payment_id"));
});

test("Story 11.5's refund_payment inserts an additive row (corrects_payment_id set), never mutates the original", () => {
  const start = migration.indexOf(
    "create or replace function public.refund_payment",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(body.includes("insert into public.payments"));
  assert(!/update public\.payments/.test(body));
  assert(body.includes("corrects_payment_id"));
});

test("Story 11.5's refund_payment carries source/provider/fee_category_id forward from the original, matching correct_payment's own forward-fix precedent", () => {
  const start = migration.indexOf(
    "create or replace function public.refund_payment",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(body.includes("v_original.source, v_original.provider"));
  assert(body.includes("v_original.fee_category_id"));
});

test("Story 11.5's refund_payment writes a distinctly-labeled audit action, never conflated with correct_payment's own", () => {
  const start = migration.indexOf(
    "create or replace function public.refund_payment",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(body.includes("'finance.payment.refunded'"));
  assert(
    !body.includes("'finance.payment.corrected'"),
    "refund_payment must never write correct_payment's own audit action code",
  );
  assert(
    body.includes("no funds were moved automatically"),
    "the audit event's own description should keep the no-automated-money-movement fact visible in the audit trail itself",
  );
});

test("Story 11.5 grants execute on refund_payment only to authenticated, matching every other Finance RPC", () => {
  assert(
    migration.includes(
      "revoke all on function public.refund_payment(uuid, text, uuid, uuid, numeric, text) from public, anon, authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.refund_payment(uuid, text, uuid, uuid, numeric, text) to authenticated;",
    ),
  );
});

test("Story 11.5 wires the TypeScript schema/action layer with the expected exports", () => {
  const schemas = read("src/features/finance/payment-schemas.ts");
  const actions = read("src/features/finance/payment-actions.ts");

  assert(schemas.includes("export const refundPaymentSchema"));
  assert(actions.includes("export async function refundPayment"));
  assert(
    actions.includes('supabase.rpc("refund_payment"'),
    "refundPayment must call the refund_payment RPC, not reuse correct_payment's",
  );
  assert(
    /p_refund_amount:\s*parsed\.data\.refundAmount/.test(actions),
    "must pass the positive refundAmount through as p_refund_amount",
  );
});

test("Story 11.5's refundPaymentSchema uses a strictly-positive amount field, not a signed adjustment field", () => {
  const schemas = read("src/features/finance/payment-schemas.ts");
  const start = schemas.indexOf("export const refundPaymentSchema");
  assert(start !== -1, "refundPaymentSchema not found");
  const block = schemas.slice(start, start + 400);
  assert(
    block.includes("refundAmount: amountField"),
    "must reuse amountField (strictly positive), not adjustmentAmountField (signed)",
  );
});

test("Story 11.5 adds RefundPaymentDialog and wires it into Payment History alongside Correct, with the required AC3 disclosure", () => {
  const dialog = read(
    "src/features/finance/components/refund-payment-dialog.tsx",
  );
  const historyDialog = read(
    "src/features/finance/components/payment-history-dialog.tsx",
  );

  assert(dialog.includes("export function RefundPaymentDialog"));
  assert(
    /does not move funds automatically/.test(dialog),
    "AC3: the refund action itself must show a clear inline notice, not a buried tooltip",
  );
  assert(
    dialog.includes("disabled={reasonInput.trim().length === 0}"),
    "submit must be disabled until the reason field has content, matching CorrectPaymentDialog's own established convention",
  );

  assert(historyDialog.includes("RefundPaymentDialog"));
  assert(
    historyDialog.includes("refundIdempotencyKeysRef"),
    "Refund must own its own idempotency-key map, independent of Correct's",
  );
});

test("Story 11.5, AC2: the module activation/onboarding disclosure already exists and was not duplicated elsewhere", () => {
  const subaccountForm = read(
    "src/features/finance/components/payment-subaccount-form.tsx",
  );
  assert(
    subaccountForm.includes("the platform does not move funds"),
    "AC2's disclosure copy must still be present in the subaccount onboarding form - Scope Decision #2, verify don't rebuild",
  );

  // Regression guard against accidentally adding a second, redundant AC2-style
  // banner elsewhere in the onboarding flow (Dev Notes explicitly warns
  // against this - one clear notice per surface, not "for good measure").
  const historyDialog = read(
    "src/features/finance/components/payment-history-dialog.tsx",
  );
  assert(
    !historyDialog.includes("the platform does not move funds"),
    "the module-activation disclosure copy must not be duplicated verbatim into the payment history surface - AC3's own, differently-worded notice belongs there instead",
  );
});

test("Story 11.5's refundableRemainder helper nets out prior corrections/refunds, mirroring the RPC's own bound", () => {
  const historyDialog = read(
    "src/features/finance/components/payment-history-dialog.tsx",
  );
  assert(historyDialog.includes("function refundableRemainder"));
  assert(
    historyDialog.includes("r.correctsPaymentId === row.id"),
    "must sum only rows that correct/refund THIS payment, not all rows",
  );
});

test("Story 11.5 code review: a fully-refunded payment does not show an active Refund button", () => {
  const historyDialog = read(
    "src/features/finance/components/payment-history-dialog.tsx",
  );
  assert(
    /refundableRemainder\(row\) > 0/.test(historyDialog),
    "the Refund button's own visibility gate must check there is something left to refund - otherwise a fully-refunded payment renders a dialog with an unsatisfiable min>max amount range",
  );
});
