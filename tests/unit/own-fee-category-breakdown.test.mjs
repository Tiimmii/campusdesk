import { existsSync, readFileSync } from "node:fs";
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

// Live feedback (post s13-5b): student/parent dashboards should show which
// fee category makes up their balance, not just one lump number. Confirmed
// via investigation that no fee-category breakdown exists anywhere in this
// codebase for any user (staff included) - payments carry no
// fee_category_id, so only the DUE side can be broken down honestly; the
// paid/balance totals stay aggregate-only (see 000124's own header for the
// full reasoning). This test covers the due-only breakdown RPCs, the new
// shared /my-fees page, and the sidebar wiring for both roles.

const requiredPaths = [
  "supabase/migrations/000124_finance_own_fee_category_breakdown.sql",
  "src/features/finance/own-fee-category-queries.ts",
  "src/app/(tenant)/[tenantSlug]/my-fees/page.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const migration = read(
  "supabase/migrations/000124_finance_own_fee_category_breakdown.sql",
);
const ownFeeQueries = read("src/features/finance/own-fee-category-queries.ts");
const myFeesPage = read("src/app/(tenant)/[tenantSlug]/my-fees/page.tsx");
const tenantPage = read("src/app/(tenant)/[tenantSlug]/page.tsx");
const navGroups = read("src/components/app-shell/tenant-nav-groups.ts");

// --- Migration: helper + two self-service RPCs -----------------------------

assert(
  migration.includes(
    "create or replace function public.finance_student_balances_by_category_base(",
  ),
  "Missing the shared per-category due helper",
);
assert(
  migration.includes("group by s.id, fc.id, fc.name"),
  "The per-category helper must group by (student, category), not collapse into one aggregate row",
);
assert(
  migration.includes(
    "create or replace function public.get_own_student_fee_category_breakdown(",
  ) &&
    migration.includes(
      "create or replace function public.get_own_linked_students_fee_category_breakdown(",
    ),
  "Missing the student/guardian self-service category-breakdown RPCs",
);
assert(
  migration.includes("s.status = 'active'") &&
    (migration.match(/status = 'active'/g) ?? []).length >= 2,
  "Every RPC touching a student row must filter to status='active', matching the established self-service precedent",
);
assert(
  migration.toLowerCase().includes("no ground truth") ||
    migration.includes("no fee_category_id"),
  "The migration must document why the paid side is NOT broken down by category (payments carry no category link) - this is a real data-model constraint, not an oversight",
);

// --- TypeScript: query wrappers ---------------------------------------------

for (const [fnName, rpcName] of [
  ["getOwnStudentFeeSummary", "get_own_student_fee_summary"],
  [
    "getOwnStudentFeeCategoryBreakdown",
    "get_own_student_fee_category_breakdown",
  ],
  [
    "getOwnLinkedStudentsFeeCategoryBreakdown",
    "get_own_linked_students_fee_category_breakdown",
  ],
]) {
  const start = ownFeeQueries.indexOf(`export async function ${fnName}(`);
  assert(start >= 0, `own-fee-category-queries.ts must export ${fnName}`);
  const end = ownFeeQueries.indexOf("\n}", start);
  const body = ownFeeQueries.slice(start, end);
  assert(body.includes(`"${rpcName}"`), `${fnName} must call ${rpcName}`);
  assert(
    body.includes("if (error) {"),
    `${fnName} must degrade gracefully on error, not throw`,
  );
}

// --- /my-fees page: shared route, branches by role --------------------------

assert(
  myFeesPage.includes('roleTemplateSlug === "student"') &&
    myFeesPage.includes('roleTemplateSlug === "parent_guardian"') &&
    myFeesPage.includes("<StudentFees") &&
    myFeesPage.includes("<ParentFees"),
  "/my-fees must branch its rendering by role on one shared route",
);
assert(
  myFeesPage.includes('activeModuleSlugs.includes("finance")'),
  "/my-fees must gate on the finance module being active",
);
assert(
  myFeesPage.includes("aren&rsquo;t yet") || myFeesPage.includes("aren't yet"),
  "The page copy must honestly disclose that paid amounts aren't tracked per category yet, not imply a false precision",
);

// --- Dashboard cards link through to /my-fees -------------------------------

assert(
  (tenantPage.match(/href: `\/\$\{tenant\.slug\}\/my-fees`/g) ?? []).length ===
    2,
  "Both the student and parent dashboard fee cards must link to /my-fees",
);

// --- Sidebar: My Fees (student) / Family Fees (parent), finance-gated ------

assert(
  navGroups.includes('label: "My Fees"') &&
    navGroups.includes('label: "Family Fees"'),
  "Sidebar must offer My Fees (student) and Family Fees (parent_guardian), mirroring the My Results precedent for roles with no finance.* permission",
);
assert(
  (navGroups.match(/activeModuleSlugs\.includes\("finance"\)/g) ?? []).length >=
    2,
  "Both new nav items must be gated on the finance module being active, not always-on",
);

console.log("Own fee-category breakdown (student/parent) verified.");
