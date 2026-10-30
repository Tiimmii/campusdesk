import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000058_finance_dashboard_summary.sql",
);
const priorMigration = read(
  "supabase/migrations/000054_finance_manual_payments.sql",
);

test("Story 10.5 adds finance.reports.read, granted to school_administrator/accountant", () => {
  for (const token of [
    "'finance.reports.read', 'finance', 'reports', 'read'",
    "('school_administrator', 'finance.reports.read', true)",
    "('accountant', 'finance.reports.read', true)",
  ]) {
    assert(migration.includes(token), `missing migration token: ${token}`);
  }
});

test("Story 10.5's finance_student_balances_base is an internal helper, not directly callable", () => {
  assert(
    migration.includes(
      "create or replace function public.finance_student_balances_base(p_tenant_id uuid)",
    ),
  );
  assert(
    migration.includes(
      "revoke all on function public.finance_student_balances_base(uuid) from public, anon, authenticated;",
    ),
    "must be revoked from authenticated - internal helper only, matching resolve_finance_actor's own access pattern",
  );
  assert(
    !migration.includes(
      "grant execute on function public.finance_student_balances_base",
    ),
    "must never be granted execute to authenticated",
  );
});

test("Story 10.5's finance_student_balances_base preserves the no_fees/paid CASE ordering fix from Story 10.3's review", () => {
  const start = migration.indexOf(
    "create or replace function public.finance_student_balances_base",
  );
  const end = migration.indexOf("$$;", start);
  const body = migration.slice(start, end);
  assert(
    body.includes(
      "when base.amount_due = 0 and base.amount_paid = 0 then 'no_fees'",
    ),
    "regression test: extracting the base CTE must not revert the no_fees/paid ordering fix (a payment against a no-fee-structure student must not show a contradictory negative balance next to 'No fees due')",
  );
});

test("Story 10.5's list_student_fee_balances keeps its exact 9-param signature and 14-column return shape", () => {
  const priorStart = priorMigration.indexOf(
    "create or replace function public.list_student_fee_balances(",
  );
  // Signature spans multiple `)` (nested in default-value expressions
  // elsewhere in the file), so grab up to "returns table" instead, which
  // is unambiguous.
  const priorReturnsIndex = priorMigration.indexOf("returns table", priorStart);
  const priorSignature = priorMigration
    .slice(priorStart, priorReturnsIndex)
    .trim();

  const newStart = migration.indexOf(
    "create or replace function public.list_student_fee_balances(",
  );
  const newReturnsIndex = migration.indexOf("returns table", newStart);
  const newSignature = migration.slice(newStart, newReturnsIndex).trim();

  assert.equal(
    newSignature,
    priorSignature,
    "list_student_fee_balances' parameter list must be byte-for-byte unchanged - this is a body-only refactor",
  );

  // The parameter-list diff above says nothing about the *return* column
  // list - a silently reordered/renamed output column would still pass it.
  // "language plpgsql" immediately follows the closing paren of the
  // `returns table (...)` block for this function in both migrations, so
  // it's an unambiguous end marker for the return-shape text.
  const priorLanguageIndex = priorMigration.indexOf(
    "language plpgsql",
    priorReturnsIndex,
  );
  const priorReturnShape = priorMigration
    .slice(priorReturnsIndex, priorLanguageIndex)
    .trim();

  const newLanguageIndex = migration.indexOf(
    "language plpgsql",
    newReturnsIndex,
  );
  const newReturnShape = migration
    .slice(newReturnsIndex, newLanguageIndex)
    .trim();

  assert.equal(
    newReturnShape,
    priorReturnShape,
    "list_student_fee_balances' return column list (names, types, and order) must be byte-for-byte unchanged - this is a body-only refactor",
  );
});

test("Story 10.5's list_student_fee_balances now selects from the shared base helper instead of inlining the CTEs", () => {
  const start = migration.indexOf(
    "create or replace function public.list_student_fee_balances",
  );
  const end = migration.indexOf("$$;", start);
  const body = migration.slice(start, end);
  assert(
    body.includes("from public.finance_student_balances_base(p_tenant_id) b"),
  );
  assert(
    !body.includes("left join lateral"),
    "the inline fee_structures lateral join must have moved into finance_student_balances_base, not stayed duplicated here",
  );
});

test("Story 10.5's get_finance_dashboard_summary gates through resolve_finance_actor with finance.reports.read and audits exactly once", () => {
  const start = migration.indexOf(
    "create or replace function public.get_finance_dashboard_summary",
  );
  const end = migration.indexOf("$$;", start);
  const body = migration.slice(start, end);

  assert(
    body.includes(
      "resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.reports.read')",
    ),
  );
  const auditCount = (body.match(/insert into public\.audit_events/g) ?? [])
    .length;
  assert.equal(
    auditCount,
    1,
    "must insert exactly one audit_events row per dashboard view, not one per summary shape",
  );
  assert(body.includes("'finance.report.viewed'"));
  assert(body.includes("'finance_dashboard'"));
});

test("Story 10.5's category summary left-joins payments so an archived category with history isn't dropped", () => {
  const start = migration.indexOf(
    "create or replace function public.get_finance_dashboard_summary",
  );
  const end = migration.indexOf("$$;", start);
  const body = migration.slice(start, end);
  assert(
    body.includes(
      "left join public.payments p on p.payment_category_id = pc.id and p.tenant_id = p_tenant_id",
    ),
  );
  assert(
    !/from public\.payment_categories pc[\s\S]{0,120}status = 'active'/.test(
      body,
    ),
    "category summary must not filter to status = 'active' - archived categories with historical payments must still appear",
  );
});

test("Story 10.5 grants execute on get_finance_dashboard_summary only to authenticated", () => {
  assert(
    migration.includes(
      "revoke all on function public.get_finance_dashboard_summary(uuid, text) from public, anon, authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.get_finance_dashboard_summary(uuid, text) to authenticated;",
    ),
  );
});

test("Story 10.5 wires the TypeScript query layer", () => {
  const financeQueries = read("src/features/finance/finance-queries.ts");
  assert(
    financeQueries.includes("export async function getFinanceDashboardSummary"),
  );
  assert(financeQueries.includes('"get_finance_dashboard_summary"'));
  assert(financeQueries.includes("export type FinanceDashboardSummary"));
});

test("Story 10.5 makes /finance the dashboard hub, with fee configuration moved to /finance/fees", () => {
  // Post-review UX change (direct user feedback): the dashboard is the
  // landing page at /finance, not a separate /finance/dashboard sub-route -
  // fee configuration (the original /finance content) moved to /finance/fees
  // instead. Regression test: the old /finance/dashboard route must not
  // reappear (that would mean the consolidation was reverted).
  assert(
    !fs.existsSync("src/app/(tenant)/[tenantSlug]/finance/dashboard/page.tsx"),
    "the old /finance/dashboard route must not exist - the dashboard now lives at /finance itself",
  );
  assert(
    fs.existsSync("src/app/(tenant)/[tenantSlug]/finance/fees/page.tsx"),
    "fee configuration must have moved to /finance/fees",
  );

  const page = read("src/app/(tenant)/[tenantSlug]/finance/page.tsx");
  const feesPage = read("src/app/(tenant)/[tenantSlug]/finance/fees/page.tsx");
  const financeAccess = read("src/features/finance/finance-access.ts");
  const dashboard = read(
    "src/features/finance/components/finance-dashboard.tsx",
  );
  const financeWorkspace = read(
    "src/features/finance/components/finance-workspace.tsx",
  );

  // Permission-code derivation is shared (deriveFinanceAccess) rather than
  // duplicated per page - assert the codes live in the one shared place,
  // and that both pages actually consume it.
  assert(financeAccess.includes("finance.reports.read"));
  assert(financeAccess.includes("finance.fees.read"));
  assert(page.includes("deriveFinanceAccess"));
  assert(feesPage.includes("deriveFinanceAccess"));
  assert(page.includes("getFinanceDashboardSummary"));
  assert(page.includes("ModuleDisabledState"));
  assert(
    page.includes("/finance/fees") && page.includes("/finance/balances"),
    "/finance must link to both /finance/fees and /finance/balances",
  );
  assert(dashboard.includes("recharts"));
  assert(dashboard.includes("router.refresh()"));
  assert(
    dashboard.includes("branding"),
    "the dashboard must accept tenant branding, matching the receipt page's established pattern",
  );
  assert(
    !financeWorkspace.includes("canViewReports"),
    "finance-workspace.tsx (now the /finance/fees page's content) no longer owns dashboard-related gating - that moved to /finance/page.tsx itself",
  );
});

test("Story 10.5 recharts dependency and shadcn chart primitive are present", () => {
  const packageJson = JSON.parse(read("package.json"));
  assert(
    packageJson.dependencies?.recharts,
    "recharts must be a declared dependency",
  );
  assert(
    fs.existsSync("src/components/ui/chart.tsx"),
    "shadcn's chart wrapper must exist",
  );
});
