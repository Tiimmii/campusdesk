import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { initiateBroadcastCreditPurchaseSchema } from "../../src/features/broadcast-credits/purchase-schemas.ts";

const root = process.cwd();

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// A valid v4-shaped UUID - zod's z.uuid() validates version/variant nibbles,
// which pgTAP-fixture-style ids (e.g. "d9870000-0000-...") don't satisfy.
const validTenantId = "3fa85f64-5717-4562-b3fc-2c963f66afa6";

test("Story 11.7: initiateBroadcastCreditPurchaseSchema requires a whole positive number of credits, capped at 1,000,000", () => {
  assert.equal(
    initiateBroadcastCreditPurchaseSchema.safeParse({
      tenantId: validTenantId,
      tenantSlug: "credit-school",
      creditsAmount: 100,
    }).success,
    true,
  );
  assert.equal(
    initiateBroadcastCreditPurchaseSchema.safeParse({
      tenantId: validTenantId,
      tenantSlug: "credit-school",
      creditsAmount: 0,
    }).success,
    false,
  );
  assert.equal(
    initiateBroadcastCreditPurchaseSchema.safeParse({
      tenantId: validTenantId,
      tenantSlug: "credit-school",
      creditsAmount: 1.5,
    }).success,
    false,
    "fractional credits are rejected - matches the ledger's own whole-number grant constraint",
  );
  assert.equal(
    initiateBroadcastCreditPurchaseSchema.safeParse({
      tenantId: validTenantId,
      tenantSlug: "credit-school",
      creditsAmount: 1_000_001,
    }).success,
    false,
  );
});

// tenants/schemas.ts imports "@/features/tenants/institution-profile-options"
// (a path-aliased import Node's raw ESM loader can't resolve outside the
// Next.js build) - checked structurally (regex against source text) instead
// of importing the module directly, matching this suite's own two-tier
// testing convention for a file that isn't import-safe in a plain .mjs test.
test("Story 11.7: setBroadcastCreditPricingSchema requires a positive price and has no tenant field - it is platform-wide", () => {
  const schemasSource = read("src/features/tenants/schemas.ts");
  const start = schemasSource.indexOf(
    "export const setBroadcastCreditPricingSchema",
  );
  assert.notEqual(start, -1);
  const body = schemasSource.slice(
    start,
    schemasSource.indexOf(".strict()", start),
  );
  assert.match(body, /pricePerCreditNaira:\s*z\s*\.coerce\s*\.number/);
  assert.match(body, /\.positive\(/);
  assert.doesNotMatch(
    body,
    /tenantId/,
    "no tenantId field - this setting is platform-wide, not per-school (unlike grantBroadcastCreditsSchema in the same file)",
  );
});

test("Story 11.7: initiateBroadcastCreditPurchase generates its own idempotency key server-side, never accepts one from the caller", () => {
  const actionsSource = read(
    "src/features/broadcast-credits/purchase-actions.ts",
  );
  assert.match(actionsSource, /randomUUID\(\)/);
  assert.doesNotMatch(actionsSource, /idempotencyKey:\s*z/);
  assert.match(
    actionsSource,
    /supabase\.rpc\("initiate_broadcast_credit_purchase"/,
  );
});

test("Story 11.7: this flow is tenant-permission-gated at the RPC layer, not via requirePermission in the Server Action (mirrors initiateOnlinePayment's own precedent for its different, payer-self-service gate)", () => {
  const actionsSource = read(
    "src/features/broadcast-credits/purchase-actions.ts",
  );
  assert.doesNotMatch(actionsSource, /requirePermission\(/);
});

test("Story 11.7: initiateBroadcastCreditPurchase calls the initialize-credit-purchase-transaction Edge Function action, then reuses an existing authorization_url on replay without re-initializing", () => {
  const actionsSource = read(
    "src/features/broadcast-credits/purchase-actions.ts",
  );
  assert.match(
    actionsSource,
    /action:\s*"initialize-credit-purchase-transaction"/,
  );
  assert.match(actionsSource, /initiateRow\.authorization_url/);
});

test("Story 11.7: checkBroadcastCreditPurchaseStatus calls verify-credit-purchase-transaction when still initiated, mirroring checkOnlinePaymentStatus's own one-shot fallback", () => {
  const actionsSource = read(
    "src/features/broadcast-credits/purchase-actions.ts",
  );
  assert.match(
    actionsSource,
    /status === "initiated"[\s\S]*?verify-credit-purchase-transaction/,
  );
});

test("Story 11.7: the paystack Edge Function's two new actions never trust the request body for money figures or identity - only the ownership-verified status lookup", () => {
  const edgeFunctionSource = read("supabase/functions/paystack/index.ts");
  assert.match(
    edgeFunctionSource,
    /case "initialize-credit-purchase-transaction"/,
  );
  assert.match(edgeFunctionSource, /case "verify-credit-purchase-transaction"/);
  assert.match(edgeFunctionSource, /getOwnedCreditPurchaseTransactionStatus/);
  assert.doesNotMatch(edgeFunctionSource, /body\.totalAmount/);
  assert.doesNotMatch(edgeFunctionSource, /body\.creditsAmount/);
});

test("Story 11.7 (Scope Decision #4): the credit-purchase Paystack initialize call omits subaccount/transaction_charge/bearer entirely - the full amount settles to CampusDesk, unlike the split fee-payment charge", () => {
  const edgeFunctionSource = read("supabase/functions/paystack/index.ts");
  const start = edgeFunctionSource.indexOf(
    "async function initializeCreditPurchaseTransaction",
  );
  assert.notEqual(start, -1);
  const end = edgeFunctionSource.indexOf("\n}\n", start);
  const body = edgeFunctionSource.slice(start, end);
  assert.doesNotMatch(body, /subaccount:/);
  assert.doesNotMatch(body, /transaction_charge:/);
  assert.doesNotMatch(body, /bearer:/);
});

test("Story 11.7 (Scope Decision #8): the webhook routes by reference prefix - 'amc_' goes to confirm_broadcast_credit_purchase, everything else keeps going to confirm_online_payment unchanged", () => {
  const webhookSource = read("supabase/functions/paystack-webhook/index.ts");
  assert.match(webhookSource, /startsWith\("amc_"\)/);
  assert.match(webhookSource, /confirm_broadcast_credit_purchase/);
  assert.match(webhookSource, /confirm_online_payment/);
});

test("Story 11.7: the broadcasts page gates the purchase dialog on broadcast_credits.purchase, distinct from the existing read-only broadcast_credits.view gate", () => {
  const pageSource = read("src/app/(tenant)/[tenantSlug]/broadcasts/page.tsx");
  assert.match(pageSource, /"broadcast_credits\.purchase"/);
  assert.match(pageSource, /"broadcast_credits\.view"/);
  assert.match(pageSource, /canPurchase \? \(/);
});

test("Story 11.7: the Platform pricing Server Action targets the platform tenant's own slug, not a school tenantId, since this setting is genuinely platform-wide", () => {
  const actionsSource = read(
    "src/features/tenants/broadcast-credit-pricing-actions.ts",
  );
  assert.match(actionsSource, /tenantSlug:\s*"platform"/);
  assert.match(actionsSource, /allowPlatformAuthority:\s*true/);
  assert.match(actionsSource, /supabase\.rpc\("set_broadcast_credit_pricing"/);
});

test("code review fix: getBroadcastCreditPricing/get_broadcast_credit_pricing threads real tenant context through, closing the 'any authenticated user can read the platform price' gap", () => {
  const queriesSource = read(
    "src/features/tenants/broadcast-credit-pricing-queries.ts",
  );
  const migration = read(
    "supabase/migrations/000152_purchase_broadcast_credits_review_fixes.sql",
  );
  assert.match(queriesSource, /p_tenant_id:\s*tenant\?\.tenantId/);
  assert.match(queriesSource, /p_tenant_slug:\s*tenant\?\.tenantSlug/);

  const pageSource = read("src/app/(tenant)/[tenantSlug]/broadcasts/page.tsx");
  assert.match(
    pageSource,
    /getBroadcastCreditPricing\(\{\s*\n?\s*tenantId,\s*\n?\s*tenantSlug,?\s*\n?\s*\}\)/,
  );

  const start = migration.indexOf(
    "create or replace function public.get_broadcast_credit_pricing",
  );
  assert.notEqual(start, -1);
  const body = migration.slice(start, migration.indexOf("$$;", start));
  assert.match(
    body,
    /has_tenant_permission\(p_tenant_id, 'broadcast_credits\.view'\)/,
  );
  assert.match(body, /has_platform_role\('platform_super_admin'\)/);
});

test("code review fix: the Platform pricing page wraps its price read in try/catch, matching the tenant page's own guarded fetch", () => {
  const pageSource = read(
    "src/app/(platform)/platform/broadcast-credits/page.tsx",
  );
  const tryIndex = pageSource.indexOf("try {");
  const callIndex = pageSource.indexOf("await getBroadcastCreditPricing()");
  const catchIndex = pageSource.indexOf("} catch");
  assert(
    tryIndex !== -1 && callIndex > tryIndex && catchIndex > callIndex,
    "getBroadcastCreditPricing() must be called inside a try block on the Platform page",
  );
});

test("code review fix: setBroadcastCreditPricingSchema and the RPC both cap the price at 1,000,000, matching creditsAmount's own ceiling", () => {
  const schemasSource = read("src/features/tenants/schemas.ts");
  const start = schemasSource.indexOf(
    "export const setBroadcastCreditPricingSchema",
  );
  const body = schemasSource.slice(
    start,
    schemasSource.indexOf(".strict()", start),
  );
  assert.match(body, /\.max\(1_000_000/);

  const migration = read(
    "supabase/migrations/000152_purchase_broadcast_credits_review_fixes.sql",
  );
  assert.match(migration, /p_price_per_credit_naira > 1000000/);
});

test("code review fix: initiateBroadcastCreditPurchase persists the authorization_url via a dedicated RPC, mirroring initiateOnlinePayment's record_online_payment_authorization_url call", () => {
  const actionsSource = read(
    "src/features/broadcast-credits/purchase-actions.ts",
  );
  assert.match(
    actionsSource,
    /supabase\.rpc\(\s*\n?\s*"record_broadcast_credit_purchase_authorization_url"/,
  );
  const migration = read(
    "supabase/migrations/000152_purchase_broadcast_credits_review_fixes.sql",
  );
  assert.match(
    migration,
    /create or replace function public\.record_broadcast_credit_purchase_authorization_url/,
  );
});

test("code review fix: the credits-amount input has a max attribute and visible inline validation copy, not just a silently-disabled button", () => {
  const dialogSource = read(
    "src/features/broadcast-credits/components/purchase-credits-dialog.tsx",
  );
  assert.match(dialogSource, /max="1000000"/);
  assert.match(dialogSource, /Enter a whole number between 1 and 1,000,000\./);
});

// Live feedback (2026-09-03): mirrors OnlinePaymentStatusBanner's own fix -
// the credit balance/ledger below this banner is server-rendered at initial
// page load and never re-fetches on its own, so a purchaser saw "confirmed"
// while the balance stayed stale until a manual reload.
test("live feedback fix: BroadcastCreditPurchaseStatusBanner calls router.refresh() on the confirmed transition, matching OnlinePaymentStatusBanner's fix", () => {
  const bannerSource = read(
    "src/features/broadcast-credits/components/broadcast-credit-purchase-status-banner.tsx",
  );
  assert.match(
    bannerSource,
    /import \{ useRouter, useSearchParams \} from "next\/navigation"/,
  );
  assert.match(bannerSource, /const router = useRouter\(\);/);
  assert.match(
    bannerSource,
    /if \(nextStatus === "confirmed"\) \{\s*router\.refresh\(\);\s*\}/,
  );
});

// Live feedback (2026-09-03): "Save price" (the Platform platform-wide pricing
// setter) previously had no disabled logic at all beyond the `required`/
// `min` HTML attributes - freely resubmittable with the exact same value
// indefinitely. Mirrors FeeCategoryPaymentPlanRow's lastSaved/isDirty
// pattern (project-context.md's UI standard).
test("live feedback fix: BroadcastCreditPricingControl's Save price button is disabled until the price actually changes", () => {
  const controlSource = read(
    "src/features/tenants/components/broadcast-credit-pricing-control.tsx",
  );
  assert.match(
    controlSource,
    /<PendingButton disabled=\{!isDirty\} pendingLabel="Saving">/,
  );
  assert.match(
    controlSource,
    /const isDirty = String\(pricePerCreditNaira\) !== String\(lastSaved\);/,
  );
});

console.log("Broadcast credit purchase (Story 11.7) wiring verified.");
