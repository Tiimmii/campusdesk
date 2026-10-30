import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = process.cwd();

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// UX fix (2026-09-03): the installment-plan editor was a raw comma-
// separated text field ("60,40") an admin had to type by hand - a real
// error trap (typos, totals that don't sum to 100, no feedback until after
// Save). Rebuilt as a per-installment row list with live sum validation.
// This suite guards the properties that fix depends on, structurally
// (regex against source), matching this codebase's own established
// two-tier testing convention for a component with no pure/side-effect-
// free logic worth importing directly.

const componentSource = read(
  "src/features/finance/components/fee-category-payment-plans.tsx",
);
const schemaSource = read("src/features/finance/finance-schemas.ts");

test("the raw comma-separated text input is gone - percentages are entered as separate number inputs", () => {
  assert.doesNotMatch(componentSource, /Comma-separated percentages/);
  assert.match(componentSource, /type="number"/);
  assert.match(componentSource, /step="0\.01"/);
});

test("the wire format submitted to the Server Action is unchanged - a comma-joined string, same as before", () => {
  assert.match(
    componentSource,
    /installmentPercentagesText = installments\.join\(","\)/,
  );
  assert.match(
    componentSource,
    /name="installmentPercentages"\s*\n\s*type="hidden"\s*\n\s*value={installmentPercentagesText}/,
  );
});

test("Save is disabled until the installments actually sum to 100, not just after a failed submission", () => {
  assert.match(componentSource, /total === 100/);
  assert.match(
    componentSource,
    /<PendingButton disabled={!isValid \|\| !isDirty}/,
  );
});

test("live feedback fix: Save also disables once the current state matches what's already saved, not just when it's mathematically valid - it previously stayed clickable immediately after a successful save with nothing changed", () => {
  assert.match(componentSource, /const isDirty =/);
  assert.match(componentSource, /split !== lastSavedSplit/);
  assert.match(
    componentSource,
    /installments\.some\(\(value, i\) => value !== lastSavedInstallments\[i\]\)/,
  );
  // The "last saved" baseline must update on a successful save, not stay
  // pinned to the originally-fetched prop (which never changes again).
  assert.match(componentSource, /setLastSavedSplit\(split\)/);
  assert.match(componentSource, /setLastSavedInstallments\(installments\)/);
});

test("the row builder shares MAX_INSTALLMENTS with the schema it feeds, instead of hardcoding a second copy of the cap", () => {
  assert.match(componentSource, /import\s*{\s*\n\s*MAX_INSTALLMENTS,/);
  assert.match(componentSource, /installments\.length >= MAX_INSTALLMENTS/);
  assert.match(schemaSource, /export const MAX_INSTALLMENTS = 12/);
});

test("turning off 'split into installments' resets to a single 100% installment - paid in full, never a stray leftover row", () => {
  assert.match(componentSource, /setInstallments\(\[100\]\)/);
});

console.log("Fee category payment plan UX fix wiring verified.");
