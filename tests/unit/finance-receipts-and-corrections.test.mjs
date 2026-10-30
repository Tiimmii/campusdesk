import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000056_finance_receipts_and_corrections.sql",
);

test("Story 10.4 adds finance.payments.correct, granted to school_administrator/accountant", () => {
  for (const token of [
    "'finance.payments.correct', 'finance', 'payments', 'correct'",
    "('school_administrator', 'finance.payments.correct', true)",
    "('accountant', 'finance.payments.correct', true)",
  ]) {
    assert(migration.includes(token), `missing migration token: ${token}`);
  }
});

test("Story 10.4 backfills receipt_number before adding NOT NULL/uniqueness (regression test for a migration ordering mistake)", () => {
  const backfillIndex = migration.indexOf("with numbered as (");
  const notNullIndex = migration.indexOf(
    "alter table public.payments alter column receipt_number set not null;",
  );
  const uniqueIndex = migration.indexOf(
    "add constraint uidx_payments_tenant_receipt_number unique (tenant_id, receipt_number);",
  );
  assert(backfillIndex !== -1, "backfill statement not found");
  assert(notNullIndex !== -1, "not null statement not found");
  assert(uniqueIndex !== -1, "unique constraint statement not found");
  assert(
    backfillIndex < notNullIndex && notNullIndex < uniqueIndex,
    "receipt_number must be backfilled before NOT NULL, and NOT NULL before the unique constraint",
  );
});

test("Story 10.4's amount check constraint is conditional on corrects_payment_id", () => {
  assert(migration.includes("drop constraint payments_amount_check"));
  assert(
    migration.includes(
      "(corrects_payment_id is null and amount > 0)\n  or (corrects_payment_id is not null and amount <> 0)",
    ),
  );
});

test("Story 10.4's correct_payment gates through resolve_finance_actor with finance.payments.correct before the idempotency lookup", () => {
  const start = migration.indexOf(
    "create or replace function public.correct_payment",
  );
  assert(start !== -1, "correct_payment function not found");
  const body = migration.slice(start);
  const authIndex = body.indexOf(
    "resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.payments.correct')",
  );
  const idempotencyCheckIndex = body.indexOf("v_existing_id is not null");
  assert(
    authIndex !== -1,
    "must call resolve_finance_actor with finance.payments.correct",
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

test("Story 10.4's correct_payment rejects correcting an already-correction row and requires a reason", () => {
  const start = migration.indexOf(
    "create or replace function public.correct_payment",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(body.includes("FINANCE_PAYMENT_CANNOT_CORRECT_A_CORRECTION"));
  assert(body.includes("FINANCE_PAYMENT_CORRECTION_REASON_REQUIRED"));
  assert(
    body.includes("FINANCE_PAYMENT_CORRECTION_INVALID_AMOUNT"),
    "must not reuse FINANCE_PAYMENT_INVALID_AMOUNT - that code's client message says 'greater than zero,' which is wrong for a correction (may be negative)",
  );
});

test("Story 10.4's correct_payment inserts an additive row (corrects_payment_id set), never mutates the original", () => {
  const start = migration.indexOf(
    "create or replace function public.correct_payment",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(body.includes("insert into public.payments"));
  assert(!/update public\.payments/.test(body));
  assert(body.includes("corrects_payment_id"));
});

test("Story 10.4's record_payment now also computes receipt_number", () => {
  const start = migration.indexOf(
    "create or replace function public.record_payment",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(body.includes("v_receipt_number"));
  assert(
    body.includes(
      "coalesce((select max(p.receipt_number) from public.payments p where p.tenant_id = p_tenant_id), 0) + 1",
    ),
  );
});

test("Story 10.4 grants execute on correct_payment only to authenticated, matching every other Finance RPC", () => {
  assert(
    migration.includes(
      "revoke all on function public.correct_payment(uuid, text, uuid, uuid, numeric, text) from public, anon, authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.correct_payment(uuid, text, uuid, uuid, numeric, text) to authenticated;",
    ),
  );
});

test("Story 10.4 wires the TypeScript schema/action/query layer with the expected exports", () => {
  const schemas = read("src/features/finance/payment-schemas.ts");
  const actions = read("src/features/finance/payment-actions.ts");
  const listQuery = read("src/features/finance/payment-list-query.ts");
  const financeQueries = read("src/features/finance/finance-queries.ts");

  assert(schemas.includes("export const correctPaymentSchema"));
  assert(actions.includes("export async function correctPayment"));
  assert(actions.includes('"finance.payments.correct"'));
  assert(listQuery.includes("export async function fetchStudentPayments"));
  assert(
    financeQueries.includes("export async function getPaymentReceiptDetail"),
  );
});

test("Story 10.4 adds Payment History and Correct Payment dialogs, and the receipt page", () => {
  const workspace = read(
    "src/features/finance/components/balances-workspace.tsx",
  );
  const historyDialog = read(
    "src/features/finance/components/payment-history-dialog.tsx",
  );
  const correctDialog = read(
    "src/features/finance/components/correct-payment-dialog.tsx",
  );
  const receiptPage = read(
    "src/app/(tenant)/[tenantSlug]/finance/receipts/[paymentId]/page.tsx",
  );

  assert(workspace.includes("PaymentHistoryDialog"));
  assert(workspace.includes("canViewPayments"));
  assert(workspace.includes("canCorrectPayments"));
  assert(historyDialog.includes("CorrectPaymentDialog"));
  assert(
    !correctDialog.includes("useState(() => crypto.randomUUID())"),
    "CorrectPaymentDialog must not generate its own idempotency key - it must be a prop, matching the fix from Story 10.3's review",
  );
  assert(receiptPage.includes("finance.payments.read"));
  assert(receiptPage.includes("getPaymentReceiptDetail"));
});

test("Story 10.4 code review: get_payment_receipt_detail reads students/payment_categories via security definer, not a caller-side RLS-gated embed", () => {
  const start = migration.indexOf(
    "create or replace function public.get_payment_receipt_detail",
  );
  assert(start !== -1, "get_payment_receipt_detail function not found");
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(
    body.includes(
      "resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.payments.read')",
    ),
    "must gate on resolve_finance_actor, not rely on the caller's own students/payment_categories RLS",
  );
  assert(body.includes("join public.students s"));
  assert(body.includes("join public.payment_categories pc"));
  assert(body.includes("p.corrects_payment_id is null"));

  const financeQueries = read("src/features/finance/finance-queries.ts");
  assert(
    financeQueries.includes('"get_payment_receipt_detail"'),
    "getPaymentReceiptDetail must call the RPC, not a direct .from('payments').select() embed",
  );
  assert(
    !financeQueries.includes("payments_tenant_student_fk"),
    "regression test: the receipt query must not go back to the RLS-broken embedded select (Accountant lacks records.student.read)",
  );
});

test("Story 10.4 code review: hasRowActions and Payment History are reachable with only finance.payments.correct", () => {
  const workspace = read(
    "src/features/finance/components/balances-workspace.tsx",
  );
  assert(
    /hasRowActions\s*=\s*\n?\s*canRecordPayments \|\| canViewPayments \|\| canCorrectPayments/.test(
      workspace,
    ),
    "a role granted only finance.payments.correct must still see the Actions column",
  );
  assert(
    workspace.includes("canOpenPaymentHistory"),
    "Payment history must be reachable via canViewPayments OR canCorrectPayments, not canViewPayments alone",
  );
});

test("Story 10.4 code review: CorrectPaymentDialog surfaces a toast for hidden-field errors, and requires a reason before submit is enabled", () => {
  const correctDialog = read(
    "src/features/finance/components/correct-payment-dialog.tsx",
  );
  assert(
    correctDialog.includes("hasVisibleFieldError"),
    "a fieldError on a hidden field (e.g. paymentId) must still fall through to a toast, not be silently suppressed",
  );
  assert(
    correctDialog.includes("disabled={reasonInput.trim().length === 0}"),
    "submit must be disabled until the reason field has content (Resolved Decision 12)",
  );
});

test("Story 10.4 code review: Payment History shows the correction reason and which receipt it corrects", () => {
  const historyDialog = read(
    "src/features/finance/components/payment-history-dialog.tsx",
  );
  assert(historyDialog.includes("receiptNumberById"));
  assert(historyDialog.includes("row.note"));
});

test("Story 10.4 code review: fetchStudentPayments orders by the authoritative, monotonic receipt_number", () => {
  const listQuery = read("src/features/finance/payment-list-query.ts");
  assert(listQuery.includes('.order("receipt_number")'));
});

// Live feedback (2026-09-03): an online payment (Story 11.3) has no
// payment_category_id at all, so it left the Payment History dialog's
// generic "Unknown category" fallback showing for every online payment -
// the get_payment_receipt_detail/get_finance_dashboard_summary/
// export_tenant_payment_ledger RPCs already special-case this to "Online
// Payments" (review fix, 2026-09-03), but this client-fetched list
// (client-side table fetching standard, 2026-07-10) predates that fix and
// needed the same fallback added directly.
test("fetchStudentPayments shows 'Online Payments' (not the generic Unknown category fallback) for a payment with source='online' and no payment_category_id", () => {
  const listQuery = read("src/features/finance/payment-list-query.ts");
  assert(
    /\.select\(\s*"[^"]*\bpayment_category_id\b[^"]*\bsource\b[^"]*"/.test(
      listQuery,
    ),
    "the payments select includes both payment_category_id and source, so the row.source fallback below has data to work with",
  );
  assert(
    /payment_categories\?\.name\s*\?\?\s*\(\s*row\.source === "online" \? "Online Payments" : "Unknown category"\s*\)/.test(
      listQuery,
    ),
    "paymentCategoryName falls back to 'Online Payments' for source='online' rows before falling back further to the generic 'Unknown category'",
  );
});

test("Story 10.4 code review: formatAmount is a single shared helper, not duplicated across Finance components", () => {
  const shared = read("src/features/finance/format-amount.ts");
  assert(shared.includes("export function formatAmount"));

  for (const file of [
    "src/features/finance/components/balances-workspace.tsx",
    "src/features/finance/components/finance-workspace.tsx",
    "src/features/finance/components/correct-payment-dialog.tsx",
    "src/features/finance/components/payment-history-dialog.tsx",
    "src/app/(tenant)/[tenantSlug]/finance/receipts/[paymentId]/page.tsx",
  ]) {
    const content = read(file);
    assert(
      content.includes('from "@/features/finance/format-amount"'),
      `${file} must import the shared formatAmount, not redeclare it`,
    );
    assert(
      !content.includes("function formatAmount("),
      `${file} must not redeclare formatAmount locally`,
    );
  }
});

test("Story 10.4 code review: getCurrentTenantBranding logs signed-URL errors and uses a 24-hour TTL", () => {
  const brandingQueries = read("src/features/branding/queries.ts");
  assert(
    brandingQueries.includes("console.error"),
    "a createSignedUrl failure must not be silently discarded",
  );
  assert(brandingQueries.includes("60 * 60 * 24"));
});

test("Story 10.4 support fix: 000057 re-applies get_payment_receipt_detail after it was found missing from the remote database", () => {
  const forwardFix = read(
    "supabase/migrations/000057_finance_receipt_detail_rpc_forward_fix.sql",
  );
  assert(
    forwardFix.includes(
      "create or replace function public.get_payment_receipt_detail",
    ),
  );
  assert(
    forwardFix.includes(
      "resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.payments.read')",
    ),
  );
  assert(
    forwardFix.includes(
      "grant execute on function public.get_payment_receipt_detail(uuid, text, uuid) to authenticated;",
    ),
  );
});
