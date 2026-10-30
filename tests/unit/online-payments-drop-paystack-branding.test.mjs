import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

// Live feedback (2026-09-03): schools don't need to know online payment
// collection runs on Paystack specifically. This migration (000153)
// overrides get_payment_receipt_detail/get_finance_dashboard_summary
// (000146) and export_tenant_payment_ledger (000150) to return "Online
// Payments" instead of the original "Online Payment (Paystack)" synthetic
// category label - those originals stay unedited (already pushed), this
// is a new create-or-replace migration on top, per this codebase's own
// migration-immutability convention.

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000153_online_payments_drop_paystack_branding.sql",
);

function functionBody(name) {
  const start = migration.indexOf(`create or replace function public.${name}`);
  assert(start !== -1, `${name} not found in 000153`);
  return migration.slice(start, migration.indexOf("$$;", start));
}

test("000153: none of the three affected RPCs mention Paystack by name anymore - only the generic 'Online Payments' label", () => {
  assert(!migration.includes("'Online Payment (Paystack)'"));
  assert(
    (migration.match(/'Online Payments'/g) ?? []).length >= 3,
    "all three functions (receipt detail, dashboard summary, ledger export) must use the new label",
  );
});

test("000153: get_payment_receipt_detail's online-payment coalesce resolves to 'Online Payments'", () => {
  const body = functionBody("get_payment_receipt_detail");
  assert(
    body.includes(
      "coalesce(pc.name, case when p.source = 'online' then 'Online Payments' else null end)",
    ),
  );
});

test("000153: get_finance_dashboard_summary's synthetic categorySummary row resolves to 'Online Payments'", () => {
  const body = functionBody("get_finance_dashboard_summary");
  assert(body.includes("'Online Payments' as payment_category_name"));
});

test("000153: export_tenant_payment_ledger's online-payment coalesce resolves to 'Online Payments', matching get_payment_receipt_detail's own pattern", () => {
  const body = functionBody("export_tenant_payment_ledger");
  assert(
    body.includes(
      "coalesce(pc.name, case when p.source = 'online' then 'Online Payments' else null end)",
    ),
  );
});

console.log(
  "Online Payments (Paystack de-branding) migration wiring verified.",
);
