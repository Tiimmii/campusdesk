import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { exportTenantPaymentLedgerSchema } from "../../src/features/finance/export-ledger-schemas.ts";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000150_extended_financial_reporting_and_export.sql",
);

// A valid v4-shaped UUID - zod's z.uuid() validates the version/variant
// nibbles, which this codebase's own pgTAP-only fixture-style ids (e.g.
// "d9a10000-0000-...") deliberately don't satisfy (pgTAP never runs
// zod validation, only the real Server Action layer does).
const validInput = {
  tenantId: "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  tenantSlug: "export-school-a",
};

test("Story 11.6's export_tenant_payment_ledger gates on finance.reports.read, matching get_finance_dashboard_summary's own precedent for the same permission class", () => {
  const start = migration.indexOf(
    "create or replace function public.export_tenant_payment_ledger",
  );
  assert(start !== -1, "export_tenant_payment_ledger function not found");
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(
    body.includes(
      "resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.reports.read')",
    ),
    "must reuse the existing finance.reports.read permission, not invent a new code",
  );
});

test("Story 11.6's export includes correction/refund rows, unlike get_payment_receipt_detail's deliberate exclusion", () => {
  const start = migration.indexOf(
    "create or replace function public.export_tenant_payment_ledger",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(
    !body.includes("corrects_payment_id is null"),
    "must NOT exclude correction/refund rows - AC2 explicitly requires them included",
  );
  assert(
    body.includes("orig.receipt_number"),
    "must resolve corrects_receipt_number via a self-join to the original payment",
  );
});

test("Story 11.6's export resolves the same synthetic online-category label as get_payment_receipt_detail, not a reinvented one", () => {
  const start = migration.indexOf(
    "create or replace function public.export_tenant_payment_ledger",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  // As originally shipped in this migration (000150), the label was
  // "Online Payment (Paystack)" - migration 000153 later overrode this
  // function (create or replace) to say "Online Payments" instead (schools
  // don't need to know it runs on Paystack specifically). This assertion
  // checks 000150's own original text, a real historical snapshot, not
  // this codebase's current runtime behavior - see
  // online-payments-drop-paystack-branding.test.mjs for that.
  assert(body.includes("'Online Payment (Paystack)'"));
  assert(body.includes("left join public.payment_categories"));
});

test("Story 11.6's export supports an optional, inclusive date range defaulting to the full history (AC4)", () => {
  const start = migration.indexOf(
    "create or replace function public.export_tenant_payment_ledger",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(body.includes("p_start_date date default null"));
  assert(body.includes("p_end_date date default null"));
  assert(
    body.includes("p_start_date is null or p.payment_date >= p_start_date"),
  );
  assert(body.includes("p_end_date is null or p.payment_date <= p_end_date"));
});

test("Story 11.6's export writes its own report-access audit event, matching get_finance_dashboard_summary's established precedent", () => {
  const start = migration.indexOf(
    "create or replace function public.export_tenant_payment_ledger",
  );
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert(body.includes("'finance.report.exported'"));
});

test("Story 11.6 grants execute on export_tenant_payment_ledger only to authenticated", () => {
  assert(
    migration.includes(
      "revoke all on function public.export_tenant_payment_ledger(uuid, text, date, date) from public, anon, authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.export_tenant_payment_ledger(uuid, text, date, date) to authenticated;",
    ),
  );
});

test("Story 11.6 wires the TypeScript Server Action layer with the expected exports", () => {
  const schemas = read("src/features/finance/export-ledger-schemas.ts");
  const actions = read("src/features/finance/export-ledger-actions.ts");

  assert(schemas.includes("export const exportTenantPaymentLedgerSchema"));
  assert(actions.includes("export async function exportTenantPaymentLedger"));
  assert(
    actions.includes('supabase.rpc("export_tenant_payment_ledger"'),
    "must call the export_tenant_payment_ledger RPC via a Server Action - it is security definer and needs server-side param validation, not a direct browser RPC call",
  );
  assert(actions.includes('"finance.reports.read"'));
});

test("Story 11.6 adds a CSV export path reusing the existing shared csv-export.ts helper, not a reimplementation", () => {
  const dialog = read(
    "src/features/finance/components/export-ledger-dialog.tsx",
  );
  assert(
    dialog.includes('from "@/lib/csv-export"'),
    "must reuse the existing downloadCsv/csvFilename helpers, not duplicate CSV-writing logic",
  );
  assert(dialog.includes("downloadCsv("));
});

test("Story 11.6 adds a branded PDF export path carrying the tenant logo and primary color (AC3)", () => {
  const pdf = read("src/features/finance/export-ledger-pdf.ts");
  const dialog = read(
    "src/features/finance/components/export-ledger-dialog.tsx",
  );

  assert(pdf.includes('from "jspdf"'));
  assert(pdf.includes('from "jspdf-autotable"'));
  assert(
    pdf.includes("logoUrl"),
    "the PDF module must accept the tenant's logoUrl",
  );
  assert(
    pdf.includes("getInitials"),
    "a missing logo must fall back to the same initials-badge treatment TenantLogo already uses elsewhere, not a blank space (Scope Decision #8)",
  );
  assert(
    dialog.includes("primaryColor"),
    "the dialog must thread the tenant's primary color through to the PDF writer",
  );
});

test("Story 11.6's export dialog feeds both export formats from one Server Action call, never two separately-maintained queries", () => {
  const dialog = read(
    "src/features/finance/components/export-ledger-dialog.tsx",
  );
  const exportCallCount = (dialog.match(/exportTenantPaymentLedger\(/g) ?? [])
    .length;
  assert(
    exportCallCount === 1,
    "exportTenantPaymentLedger must be called exactly once per export attempt, with both CSV and PDF writers fed from that single result (Scope Decision #7)",
  );
});

test("Story 11.6 wires an entry point on the shared Finance page, gated on canViewReports", () => {
  const page = read("src/app/(tenant)/[tenantSlug]/finance/page.tsx");
  assert(page.includes("ExportLedgerDialog"));
  assert(
    /canViewReports \? \(\s*<div[^>]*>\s*<ExportLedgerDialog/.test(page),
    "the export entry point must be gated on canViewReports (finance.reports.read), the same permission the RPC itself requires",
  );
});

// ---------------------------------------------------------------------------
// Code review fixes
// ---------------------------------------------------------------------------

test("code review fix: exportTenantPaymentLedgerSchema rejects a start date after the end date", () => {
  const result = exportTenantPaymentLedgerSchema.safeParse({
    ...validInput,
    startDate: "2026-02-01",
    endDate: "2026-01-01",
  });
  assert.equal(result.success, false);
  assert.deepEqual(result.error.flatten().fieldErrors.endDate, [
    "Start date must be on or before end date.",
  ]);
});

test("code review fix: exportTenantPaymentLedgerSchema accepts start date equal to end date, and either bound alone", () => {
  assert.equal(
    exportTenantPaymentLedgerSchema.safeParse({
      ...validInput,
      startDate: "2026-01-15",
      endDate: "2026-01-15",
    }).success,
    true,
  );
  assert.equal(
    exportTenantPaymentLedgerSchema.safeParse({
      ...validInput,
      startDate: "2026-01-15",
      endDate: "",
    }).success,
    true,
  );
  assert.equal(
    exportTenantPaymentLedgerSchema.safeParse({
      ...validInput,
      startDate: "",
      endDate: "2026-01-15",
    }).success,
    true,
  );
});

test("code review fix: the PDF export includes the Reference column, matching the CSV's own header set exactly", () => {
  const pdf = read("src/features/finance/export-ledger-pdf.ts");
  const dialog = read(
    "src/features/finance/components/export-ledger-dialog.tsx",
  );
  assert(
    pdf.includes('"Reference",') && pdf.includes("row.reference"),
    "the PDF's autoTable head/body must carry the Reference column - it was silently dropped in the first pass",
  );

  const csvHeadersMatch = dialog.match(/const CSV_HEADERS = \[([\s\S]*?)\];/);
  assert(csvHeadersMatch, "CSV_HEADERS not found");
  const csvHeaders = csvHeadersMatch[1]
    .split(",")
    .map((h) => h.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);
  const pdfHeadMatch = pdf.match(/head: \[\s*\[([\s\S]*?)\],?\s*\]/);
  assert(pdfHeadMatch, "PDF head array not found");
  const pdfHeaders = pdfHeadMatch[1]
    .split(",")
    .map((h) => h.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);
  assert.deepEqual(
    pdfHeaders,
    csvHeaders,
    "the PDF and CSV must carry identical headers, in the same order",
  );
});

test("code review fix: the PDF branch is wrapped in its own try/catch, so a generation failure surfaces a toast instead of failing silently", () => {
  const dialog = read(
    "src/features/finance/components/export-ledger-dialog.tsx",
  );
  const tryIndex = dialog.indexOf("try {");
  const exportLedgerToPdfIndex = dialog.indexOf("await exportLedgerToPdf(");
  const catchIndex = dialog.indexOf("} catch");
  assert(
    tryIndex !== -1 &&
      exportLedgerToPdfIndex > tryIndex &&
      catchIndex > exportLedgerToPdfIndex,
    "exportLedgerToPdf must be called inside a try block with a catch that surfaces a toast",
  );
});

test("code review fix: the dialog caches the last successful fetch and reuses it for the other format when the date range is unchanged", () => {
  const dialog = read(
    "src/features/finance/components/export-ledger-dialog.tsx",
  );
  assert(
    dialog.includes("cacheRef"),
    "must cache the last fetched rows against the date range they were fetched for (Scope Decision #7 - fetch once, reuse for both formats)",
  );
  assert(
    dialog.includes("cached.startDate === startDate") &&
      dialog.includes("cached.endDate === endDate"),
    "the cache must only be reused when the date range genuinely matches - a changed range must trigger a fresh fetch",
  );
});

test("code review fix: the PDF module detects the logo's actual image format instead of hardcoding PNG, and degrades gracefully for unsupported formats (e.g. SVG)", () => {
  const pdf = read("src/features/finance/export-ledger-pdf.ts");
  assert(
    pdf.includes("image/jpeg") && pdf.includes("image/png"),
    "must map the actual uploaded logo MIME type (branding-form.tsx's own ALLOWED_TYPES includes PNG, JPEG, and SVG) to the correct jsPDF format argument, not hardcode PNG",
  );
  assert(
    !/addImage\([^)]*"PNG"/.test(pdf),
    "must not hardcode 'PNG' as the addImage format argument",
  );
});

test("code review fix: the PDF's branded header is redrawn on every page via didDrawPage, not just the first", () => {
  const pdf = read("src/features/finance/export-ledger-pdf.ts");
  assert(
    pdf.includes("didDrawPage"),
    "a full-history export can span many pages - without didDrawPage, only page 1 carries the tenant's branding (AC3)",
  );
});

// Live feedback (2026-09-03): the Amount column rendered a broken "¦" glyph
// instead of "₦" - jsPDF's default Helvetica font only covers WinAnsi/
// Latin-1, which the Naira sign (U+20A6) isn't part of. formatAmount's own
// ₦-symbol output is correct everywhere else (the browser has a real font
// for it) but can't be reused inside the PDF without embedding a custom
// Unicode font.
test("live feedback fix: the PDF's Amount column uses an ASCII-safe 'NGN' prefix instead of formatAmount's ₦ symbol, which jsPDF's default font can't render", () => {
  const pdf = read("src/features/finance/export-ledger-pdf.ts");
  assert(
    !pdf.includes('from "@/features/finance/format-amount"'),
    "must not import the shared ₦-symbol formatAmount into the PDF module - jsPDF's standard fonts can't render that glyph",
  );
  assert(
    pdf.includes("pdfAmount(row.amount)"),
    "the Amount column must be built through a PDF-specific formatter",
  );
  assert(
    /NGN \$\{magnitude\}/.test(pdf),
    "pdfAmount must prefix with the ASCII 'NGN' code, not the ₦ symbol",
  );
});
