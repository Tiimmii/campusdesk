import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000054_finance_manual_payments.sql",
);

test("Story 10.3 adds finance.payments.record and finance.payments.read, granted to school_administrator/accountant", () => {
  for (const token of [
    "'finance.payments.record', 'finance', 'payments', 'record'",
    "'finance.payments.read', 'finance', 'payments', 'read'",
    "('school_administrator', 'finance.payments.record', true)",
    "('school_administrator', 'finance.payments.read', true)",
    "('accountant', 'finance.payments.record', true)",
    "('accountant', 'finance.payments.read', true)",
  ]) {
    assert(migration.includes(token), `missing migration token: ${token}`);
  }
});

test("Story 10.3 creates uidx_payment_categories_tenant_id before the payments table (regression test for Story 10.1's DDL-ordering bug)", () => {
  const indexPos = migration.indexOf(
    "create unique index if not exists uidx_payment_categories_tenant_id",
  );
  const tablePos = migration.indexOf("create table public.payments (");
  assert(indexPos !== -1, "uidx_payment_categories_tenant_id not found");
  assert(tablePos !== -1, "create table public.payments not found");
  assert(
    indexPos < tablePos,
    "uidx_payment_categories_tenant_id must be created before the payments table whose FK needs it",
  );
});

test("Story 10.3 uses composite tenant-scoped FKs for both required references on payments", () => {
  for (const token of [
    "constraint payments_tenant_student_fk\n    foreign key (tenant_id, student_id)\n    references public.students(tenant_id, id) on delete restrict",
    "constraint payments_tenant_category_fk\n    foreign key (tenant_id, payment_category_id)\n    references public.payment_categories(tenant_id, id) on delete restrict",
    "constraint payments_tenant_idempotency_key unique (tenant_id, idempotency_key)",
  ]) {
    assert(migration.includes(token), `missing migration token: ${token}`);
  }
});

test("Story 10.3 keeps raw table mutation revoked from authenticated on payments, matching every other Finance table", () => {
  assert(
    migration.includes(
      "revoke all on public.payments from public, anon, authenticated",
    ),
  );
  assert(
    migration.includes("grant select on public.payments to authenticated"),
  );
});

test("Story 10.3 gates record_payment through the actor-authorization check before the idempotency lookup or any insert", () => {
  const start = migration.indexOf(
    "create or replace function public.record_payment",
  );
  assert(start !== -1, "record_payment function not found");
  const body = migration.slice(start);
  const authIndex = body.indexOf(
    "resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.payments.record')",
  );
  const idempotencyCheckIndex = body.indexOf("v_existing_id is not null");
  const insertIndex = body.indexOf("insert into public.payments");
  assert(
    authIndex !== -1,
    "must call resolve_finance_actor with finance.payments.record",
  );
  assert(
    idempotencyCheckIndex !== -1,
    "must check for an existing idempotency-key row",
  );
  assert(insertIndex !== -1, "must insert into payments");
  assert(
    authIndex < idempotencyCheckIndex,
    "resolve_finance_actor must run before the idempotency-key lookup",
  );
  assert(
    idempotencyCheckIndex < insertIndex,
    "the idempotency-key lookup must happen before the insert (safe no-op on replay)",
  );
});

test("Story 10.3's record_payment handles a genuine concurrent double-submit via unique_violation, not a raw error", () => {
  const start = migration.indexOf(
    "create or replace function public.record_payment",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(
    body.includes("when unique_violation then"),
    "must catch unique_violation for the concurrent-double-submit race",
  );
});

test("Story 10.3 audits only the real new-insert path, never the idempotent no-op paths", () => {
  const start = migration.indexOf(
    "create or replace function public.record_payment",
  );
  const end = migration.indexOf("revoke all on function public.record_payment");
  const body = migration.slice(start, end);
  const auditCount = (body.match(/insert into public\.audit_events/g) ?? [])
    .length;
  assert.equal(
    auditCount,
    1,
    "record_payment must insert exactly one audit_events row, only on the genuine new-payment path",
  );
  assert(body.includes("'finance.payment.recorded'"));
});

test("Story 10.3 grants execute on record_payment only to authenticated, matching every other Finance RPC", () => {
  assert(
    migration.includes(
      "revoke all on function public.record_payment(uuid, text, uuid, jsonb) from public, anon, authenticated",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.record_payment(uuid, text, uuid, jsonb) to authenticated",
    ),
  );
});

test("Story 10.3 wires the TypeScript schema/action layer with the expected exports", () => {
  const schemas = read("src/features/finance/payment-schemas.ts");
  const actions = read("src/features/finance/payment-actions.ts");

  assert(schemas.includes("export const recordPaymentSchema"));
  assert(actions.includes('"use server"'));
  assert(actions.includes("export async function recordPayment"));
  assert(actions.includes("PAYMENT_OUTCOME_UNKNOWN"));
  assert(actions.includes('"finance.payments.record"'));
});

test("Story 10.3's record-payment dialog receives its idempotency key from the parent and has no confirmation ceremony", () => {
  const dialog = read(
    "src/features/finance/components/record-payment-dialog.tsx",
  );
  assert(
    dialog.includes("idempotencyKey: string"),
    "the dialog must own no local idempotency-key state — it must be a prop, so it survives a close/reopen remount",
  );
  assert(
    !dialog.includes("useState(() => crypto.randomUUID())"),
    "regression test: the dialog must not generate its own idempotency key, since it fully unmounts on close and a locally-generated key can't survive a retry-after-close flow",
  );
  assert(
    !dialog.includes('name="confirmation"'),
    "recording a payment against a known balance is a routine, low-risk action - no confirmation checkbox (Story 10.1's code review lesson)",
  );
});

test("Story 10.3's record-payment dialog uses local date parts for its default/max date, not toISOString", () => {
  const dialog = read(
    "src/features/finance/components/record-payment-dialog.tsx",
  );
  assert(
    !dialog.includes("toISOString().slice(0, 10)"),
    "regression test: a UTC-derived default date pre-fills the wrong calendar day for users west of UTC",
  );
  assert(dialog.includes("getFullYear()"));
});

test("Story 10.3's record-payment dialog caps reference/note input length to match the server's checks", () => {
  const dialog = read(
    "src/features/finance/components/record-payment-dialog.tsx",
  );
  assert(dialog.includes("maxLength={200}"));
  assert(dialog.includes("maxLength={2000}"));
});

test("Story 10.3's balances-workspace owns idempotency keys per student, not the dialog", () => {
  const workspace = read(
    "src/features/finance/components/balances-workspace.tsx",
  );
  assert(workspace.includes("idempotencyKeysRef"));
  assert(workspace.includes("recordPaymentIdempotencyKey"));
  assert(
    workspace.includes("clearRecordPaymentIdempotencyKey"),
    "the key must be cleared on confirmed success (and on a reported key-reuse collision), never on a plain cancel/close",
  );
});

test("Story 10.3's record_payment rejects a reused idempotency key whose payload no longer matches the stored row", () => {
  const start = migration.indexOf(
    "create or replace function public.record_payment",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(
    body.includes("FINANCE_PAYMENT_IDEMPOTENCY_KEY_REUSED"),
    "a key match with a different amount/category/date/student must raise, not silently return the stale row's id",
  );
  assert(body.includes("is distinct from"));
});

test("Story 10.3's list_student_fee_balances doesn't mislabel a paid-with-no-fee-structure row as no_fees", () => {
  const start = migration.indexOf(
    "create or replace function public.list_student_fee_balances",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(
    body.includes(
      "base.amount_due = 0 and base.amount_paid = 0 then 'no_fees'",
    ),
    "the no_fees branch must require amount_paid = 0 too, or a payment recorded against a no-fee-structure student shows a contradictory negative balance_due next to a 'No fees due' badge",
  );
});

test("Story 10.3 adds a Record payment row action to the balances table, gated on finance.payments.record", () => {
  const workspace = read(
    "src/features/finance/components/balances-workspace.tsx",
  );
  const page = read("src/app/(tenant)/[tenantSlug]/finance/balances/page.tsx");

  assert(workspace.includes("AdminRowActions"));
  assert(workspace.includes("RecordPaymentDialog"));
  assert(workspace.includes("canRecordPayments"));
  assert(page.includes('"finance.payments.record"'));
});
