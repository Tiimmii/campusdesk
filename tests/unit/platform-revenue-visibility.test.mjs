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

// Platform platform revenue visibility (s15-support, scoped directly from a
// live conversation, 2026-09-03 - no Epic/FR number). Guards the wiring the
// pgTAP suite can't see: the TypeScript query layer calls the right RPC
// names with date params actually threaded through, the migration gates
// both RPCs on has_platform_role (not a weaker check), and the query layer
// never reads public.payments directly - the RPCs remain the sole
// authority, matching this codebase's universal "RPC is the boundary"
// convention.

const migration = read(
  "supabase/migrations/000158_platform_revenue_visibility.sql",
);
const queries = read("src/features/tenants/platform-queries.ts");
const page = read("src/app/(platform)/platform/revenue/page.tsx");
const sidebarNav = read("src/components/app-shell/platform-sidebar-nav.tsx");

assert(
  migration.includes(
    "if not public.has_platform_role('platform_super_admin') then",
  ) &&
    (
      migration.match(
        /if not public\.has_platform_role\('platform_super_admin'\) then/g,
      ) ?? []
    ).length === 2,
  "both get_platform_revenue_summary and list_platform_revenue_by_tenant gate on has_platform_role('platform_super_admin')",
);

assert(
  migration.includes("where p.source = 'online'") &&
    (migration.match(/where p\.source = 'online'/g) ?? []).length === 2,
  "both RPCs scope to online payments only - manual payments generate zero CampusDesk revenue",
);

assert(
  migration.includes(
    "coalesce(\n        (select sum(c.amount) from public.payments c where c.corrects_payment_id = p.id),\n        0\n      ) as corrections_total",
  ),
  "the netting subquery sums ALL corrections against an original regardless of the correction's own payment_date - the AC2 edge case",
);

assert(
  migration.includes(
    "revoke all on function public.get_platform_revenue_summary(date, date) from public, anon, authenticated;",
  ) &&
    migration.includes(
      "grant execute on function public.get_platform_revenue_summary(date, date) to authenticated;",
    ),
  "get_platform_revenue_summary is revoked from anon and only granted to authenticated - the RPC's own check is the real gate",
);

assert(
  queries.includes('.rpc("get_platform_revenue_summary"'),
  "getPlatformRevenueSummary calls the get_platform_revenue_summary RPC",
);
assert(
  /\.rpc\(\s*"list_platform_revenue_by_tenant"/.test(queries),
  "listPlatformRevenueByTenant calls the list_platform_revenue_by_tenant RPC",
);
assert(
  queries.includes("p_date_from: dateFrom") &&
    queries.includes("p_date_to: dateTo"),
  "both date params are threaded through to the RPC calls, not dropped",
);

assert(
  !queries.includes('.from("payments")'),
  "platform-queries.ts never queries the payments table directly for revenue data - the two RPCs remain the sole authority",
);

assert(
  page.includes("requireResolvedProfile(BASE_PATH)") &&
    page.includes("isPlatformMembership"),
  "the /platform/revenue page mirrors /platform/analytics's own access-gate shape (Task 3.1), not a reinvented check",
);
assert(
  page.includes("getPlatformRevenueSummary(") &&
    page.includes("listPlatformRevenueByTenant("),
  "the page calls both query functions",
);

assert(
  sidebarNav.includes('{ label: "Revenue", href: "/platform/revenue"'),
  "the Platform sidebar has a Revenue entry pointing at the new page",
);

// Live feedback (2026-09-04): payment-level drill-down per school.
const breakdownMigration = read(
  "supabase/migrations/000159_platform_revenue_payment_breakdown.sql",
);
const breakdownQuery = read(
  "src/features/tenants/platform-revenue-payments-query.ts",
);
const breakdownDialog = read(
  "src/features/tenants/components/platform-revenue-payments-dialog.tsx",
);

assert(
  breakdownMigration.includes(
    "if not public.has_platform_role('platform_super_admin') then",
  ),
  "list_platform_revenue_payments gates on has_platform_role('platform_super_admin') too",
);
assert(
  breakdownQuery.includes('.rpc("list_platform_revenue_payments"'),
  "fetchPlatformRevenuePayments calls the list_platform_revenue_payments RPC",
);
assert(
  !breakdownQuery.includes('import "server-only"'),
  "the payments query file has no server-only guard - it must be callable from the client-side dialog, mirroring audit-log-query.ts's own split",
);
assert(
  breakdownDialog.includes("createBrowserSupabaseClient") &&
    breakdownDialog.includes("fetchPlatformRevenuePayments"),
  "the dialog fetches via the browser Supabase client on open, not a Server Action",
);
assert(
  page.includes("PlatformRevenuePaymentsDialog"),
  "the /platform/revenue page wires the payments dialog into the per-school table",
);

console.log("Platform platform revenue visibility wiring verified.");
