import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const priorMigration = read(
  "supabase/migrations/000051_finance_fee_configuration.sql",
);
const migration = read(
  "supabase/migrations/000052_finance_student_balances.sql",
);

test("Story 10.2 adds the finance.balances.read permission and grants it to school_administrator/accountant only", () => {
  for (const token of [
    "'finance.balances.read', 'finance', 'balances', 'read'",
    "('school_administrator', 'finance.balances.read', true)",
    "('accountant', 'finance.balances.read', true)",
  ]) {
    assert(migration.includes(token), `missing migration token: ${token}`);
  }
  assert(
    !migration.includes("'parent_guardian', 'finance.balances.read'"),
    "parent_guardian must not be granted finance.balances.read in this story (Resolved Decision 6)",
  );
});

test("Story 10.2 extends resolve_finance_actor with an optional permission-code parameter without breaking Story 6.1's 12 existing call sites", () => {
  assert(
    migration.includes("p_permission_code text default 'finance.fees.manage'"),
    "resolve_finance_actor must gain an optional, backward-compatible permission-code parameter",
  );
  assert(
    migration.includes("has_tenant_permission(p_tenant_id, p_permission_code)"),
    "resolve_finance_actor must check the parameterized permission code, not a hardcoded one",
  );

  // Story 6.1 shipped 12 RPCs plus fee_structure_affected_student_count, all
  // calling the two-argument form. None of that call-site text lives in this
  // migration (000052 only adds new functions), so the guarantee is that the
  // prior migration is untouched by this story - verify it still contains
  // exactly the same 13 two-argument calls it always did.
  const twoArgCalls = (
    priorMigration.match(
      /resolve_finance_actor\(p_tenant_id, p_tenant_slug\)/g,
    ) ?? []
  ).length;
  assert.equal(
    twoArgCalls,
    13,
    "Story 6.1's migration must still have its original 13 two-argument resolve_finance_actor call sites (12 RPCs + fee_structure_affected_student_count) untouched",
  );
});

test("Story 10.2 gates list_student_fee_balances through the actor-authorization check before reading students", () => {
  // Mirrors the exact Story 9.6/10.1 regression test: security definer
  // functions reading student/financial data must authorize through
  // resolve_finance_actor, not skip it.
  const start = migration.indexOf(
    "create or replace function public.list_student_fee_balances",
  );
  assert(start !== -1, "list_student_fee_balances function not found");
  const body = migration.slice(start);
  const authIndex = body.indexOf(
    "resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.balances.read')",
  );
  const queryIndex = body.indexOf("from public.students");
  assert(
    authIndex !== -1,
    "must call resolve_finance_actor with the finance.balances.read permission code",
  );
  assert(queryIndex !== -1, "must query public.students");
  assert(
    authIndex < queryIndex,
    "resolve_finance_actor must be called before querying students",
  );
});

test("Story 10.2's academic-scope matching mirrors fee_structure_affected_student_count's exact semantics", () => {
  const priorStart = priorMigration.indexOf(
    "create or replace function public.fee_structure_affected_student_count",
  );
  const priorEnd = priorMigration.indexOf(
    "create or replace function public.create_fee_structure",
  );
  const priorBody = priorMigration.slice(priorStart, priorEnd);

  // Same matching predicate shape: level/department null-means-tenant-wide,
  // no session/term factored in (students has no session/term column).
  assert(
    priorBody.includes(
      "(v_fee_structure.academic_level_id is null or s.academic_level_id = v_fee_structure.academic_level_id)",
    ),
  );
  assert(
    migration.includes(
      "(f.academic_level_id is null or f.academic_level_id = s.academic_level_id)",
    ),
    "list_student_fee_balances must reuse the same null-means-tenant-wide level matching rule",
  );
  assert(
    migration.includes(
      "(f.department_id is null or f.department_id = s.department_id)",
    ),
    "list_student_fee_balances must reuse the same null-means-tenant-wide department matching rule",
  );
  assert(
    !migration.includes("academic_session_id = s.") &&
      !migration.includes("academic_term_id = s."),
    "session/term must not be factored into the balance calculation - students has no session/term column",
  );
  assert(
    migration.includes("f.status = 'active'"),
    "only active fee structures should count toward amount due",
  );
  assert(
    migration.includes("s.deleted_at is null"),
    "soft-deleted students must never appear in balances",
  );
});

test("Story 10.2's original amount_paid stub is preserved verbatim in 000052 (immutable, never edited again)", () => {
  // 000052/000053 must never be edited again once possibly applied to a
  // real database (see Story 10.2's Debug Log - a live production bug came
  // from breaking this rule). The stub staying put here is a regression
  // check for that immutability, not a claim about current behavior.
  assert(
    migration.includes("0::numeric as amount_paid"),
    "000052's original amount_paid stub must remain untouched",
  );
});

test("Story 10.3 makes amount_paid real by summing payments, superseding the Story 10.2 stub", () => {
  // The CURRENT, effective definition of list_student_fee_balances lives in
  // the latest migration that redefines it (000054, added by Story 10.3),
  // not in 000052/000053. This is the assertion that actually verifies
  // today's behavior - see Resolved Decision 9 in s10-3's story file.
  const latestBalancesMigration = read(
    "supabase/migrations/000054_finance_manual_payments.sql",
  );
  assert(
    latestBalancesMigration.includes(
      "select sum(p.amount) from public.payments p where p.tenant_id = p_tenant_id and p.student_id = s.id",
    ),
    "amount_paid must now sum real payments per student",
  );
  assert(
    !latestBalancesMigration.includes("0::numeric as amount_paid"),
    "the amount_paid literal-0 stub must not remain in the migration that makes it real",
  );
  for (const status of ["'no_fees'", "'paid'", "'partial'", "'unpaid'"]) {
    assert(
      latestBalancesMigration.includes(status),
      `balance_status must still compute the full state machine (missing ${status})`,
    );
  }
});

test("Story 10.2 keeps the balances query file client-safe (no server-only import)", () => {
  const balanceListQuery = read("src/features/finance/balance-list-query.ts");
  const balanceFilters = read("src/features/finance/balance-filters.ts");
  const financeQueries = read("src/features/finance/finance-queries.ts");

  assert(
    !balanceListQuery.includes('import "server-only"'),
    "balance-list-query.ts must be client-safe since use-balance-list.ts (a Client Component hook) imports it directly",
  );
  assert(
    !balanceFilters.includes('import "server-only"'),
    "balance-filters.ts must be client-safe",
  );
  assert(balanceListQuery.includes("fetchStudentFeeBalances"));
  assert(balanceListQuery.includes('"list_student_fee_balances"'));
  assert(
    financeQueries.includes('import "server-only"') &&
      financeQueries.includes("listStudentFeeBalances"),
    "the server-only wrapper for first paint stays in finance-queries.ts",
  );
});

test("Story 10.2 gates the balances page on finance.balances.read and MODULE_DISABLED", () => {
  const page = read("src/app/(tenant)/[tenantSlug]/finance/balances/page.tsx");
  assert(page.includes("finance.balances.read"));
  assert(page.includes('activeModuleSlugs.includes("finance")'));
  assert(page.includes("ModuleDisabledState"));
});

test("Story 10.2 builds the balances table client-fetch from the start", () => {
  // Story 10.2 shipped with no row actions (Resolved Decision 9: "no CRUD
  // exists on a balance itself... if a future story needs drill-down into
  // per-student payment history, that is Story 6.3's concern"). Story 10.3
  // is exactly that future story - AdminRowActions now legitimately
  // appears (see tests/unit/finance-manual-payments.test.mjs for the
  // Record-payment-row-action coverage), so that absence is no longer
  // asserted here.
  const workspace = read(
    "src/features/finance/components/balances-workspace.tsx",
  );
  const hook = read("src/features/finance/components/use-balance-list.ts");

  assert(workspace.includes("useBalanceList"));
  assert(workspace.includes("AdminTableShell"));
  assert(workspace.includes("AdminTablePagination"));
  assert(hook.includes("createBrowserSupabaseClient"));
  assert(hook.includes("SEARCH_DEBOUNCE_MS"));
});

test("Story 10.2 lets the Accountant filter balances by balance status, not just student status", () => {
  assert(
    migration.includes("p_balance_status text default 'all'"),
    "list_student_fee_balances must accept a balance-status filter",
  );
  assert(
    migration.includes(
      "where p_balance_status = 'all' or scored.balance_status = p_balance_status",
    ),
    "the balance-status filter must apply after balance_status is computed",
  );

  const filters = read("src/features/finance/balance-filters.ts");
  const listQuery = read("src/features/finance/balance-list-query.ts");
  const hook = read("src/features/finance/components/use-balance-list.ts");
  const workspace = read(
    "src/features/finance/components/balances-workspace.tsx",
  );

  assert(filters.includes("balanceStatus: string"));
  assert(listQuery.includes("p_balance_status: params.balanceStatus"));
  assert(hook.includes("setBalanceStatus"));
  assert(workspace.includes("setBalanceStatus"));
  assert(workspace.includes("Balance status"));
});
