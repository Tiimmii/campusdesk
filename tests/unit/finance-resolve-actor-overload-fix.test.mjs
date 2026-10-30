import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000055_finance_resolve_actor_overload_fix.sql",
);

test("Story 10.3 support fix: 000055 drops the original resolve_finance_actor(uuid, text) overload", () => {
  assert(
    migration.includes(
      "drop function if exists public.resolve_finance_actor(uuid, text);",
    ),
    "the two-arg overload from 000051 must be dropped - it left every 2-arg call site (all 13 original Finance write RPCs) ambiguous against the 3-arg overload 000052 added, raising Postgres error 42725 'function ... is not unique' on live calls",
  );
});

test("Story 10.3 support fix: 000055 revokes direct client access to the surviving 3-arg resolve_finance_actor", () => {
  assert(
    migration.includes(
      "revoke all on function public.resolve_finance_actor(uuid, text, text) from public, anon, authenticated;",
    ),
    "resolve_finance_actor is an internal helper for other security definer RPCs only - it must not be directly callable via RPC, matching resolve_admission_period_actor's established access pattern",
  );
});

test("Story 10.3 support fix: action-result.ts exposes attachDebugDetail for dev-mode RPC error visibility", () => {
  const source = read("src/lib/errors/action-result.ts");
  assert(source.includes("export function attachDebugDetail"));
  assert(
    source.includes('process.env.NODE_ENV === "production"'),
    "the raw RPC error detail must not be appended to the user-facing message in production",
  );
  assert(
    source.includes("console.error"),
    "the raw RPC error must always be logged server-side (dev and prod) so it's visible in the dev server's terminal output",
  );
});

test("Story 10.3 support fix: finance-actions.ts and payment-actions.ts wire every RPC error through attachDebugDetail", () => {
  const financeActions = read("src/features/finance/finance-actions.ts");
  const paymentActions = read("src/features/finance/payment-actions.ts");

  const financeErrorSites = (financeActions.match(/if \(error\)/g) ?? [])
    .length;
  const financeDebugDetailSites = (
    financeActions.match(/attachDebugDetail\(/g) ?? []
  ).length;
  assert(
    financeErrorSites > 0 && financeDebugDetailSites === financeErrorSites,
    `every "if (error)" RPC-error branch in finance-actions.ts must route through attachDebugDetail (found ${financeErrorSites} error branches, ${financeDebugDetailSites} attachDebugDetail calls)`,
  );

  assert(paymentActions.includes("attachDebugDetail(mapPaymentRpcError"));
});
