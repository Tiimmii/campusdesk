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

// Story 11.2: "As an Platform operator, I want to configure the commission
// percentage and payer service fee for a school". Guards the two safety
// properties this story's own permission model depends on: only Platform
// platform administrators can reach this RPC (never a school configuring
// its own commission), and every submission carries an idempotency key
// (not a raw fire-and-forget mutation).

const actionsSource = read(
  "src/features/tenants/payment-commission-settings-actions.ts",
);

assert(
  actionsSource.includes('permissionCode: "finance.commission.manage"') &&
    actionsSource.includes("allowPlatformAuthority: true"),
  "setPaymentCommissionSettings gates on finance.commission.manage with platform authority allowed",
);

assert(
  actionsSource.includes("isPlatformActor") &&
    (actionsSource.match(/"FORBIDDEN"/g) ?? []).length >= 1,
  "the Server Action layer rejects non-Platform actors too, not just the RPC layer",
);

assert(
  actionsSource.includes("p_idempotency_key: parsed.data.idempotencyKey"),
  "the RPC is called with an idempotency key, not a raw fire-and-forget mutation",
);

// Live feedback (2026-09-03): "Save settings" previously gated only on
// moduleActive - freely resubmittable with identical values indefinitely.
// Mirrors FeeCategoryPaymentPlanRow's lastSaved*/isDirty pattern
// (project-context.md's UI standard).
const controlSource = read(
  "src/features/tenants/components/payment-commission-settings-control.tsx",
);
assert(
  controlSource.includes(
    "<CommissionSubmitButton disabled={!moduleActive || !isDirty} />",
  ),
  "CommissionSubmitButton must be disabled on both module-inactive AND unchanged form state",
);
assert(
  controlSource.includes(
    "String(commissionPercentage) !== String(lastSaved.commissionPercentage)",
  ) &&
    controlSource.includes(
      "String(serviceFeePercentage) !== String(lastSaved.serviceFeePercentage)",
    ) &&
    controlSource.includes(
      "String(serviceFeeCapAmount) !== String(lastSaved.serviceFeeCapAmount)",
    ),
  "isDirty must compare all three fields against their lastSaved baseline",
);

console.log("Payment commission settings Server Action wiring verified.");
