import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000051_finance_fee_configuration.sql",
);

test("Story 10.1 flips the finance module live and grants the expected permissions", () => {
  for (const token of [
    "update public.modules",
    "set is_future_domain = false",
    "where slug = 'finance'",
    "finance.fees.read",
    "finance.fees.manage",
    "'school_administrator', 'finance.fees.manage', true",
    "'accountant', 'finance.fees.manage', true",
  ]) {
    assert(migration.includes(token), `missing migration token: ${token}`);
  }
});

test("Story 10.1 adds resolve_finance_actor mirroring resolve_admission_period_actor", () => {
  for (const token of [
    "create or replace function public.resolve_finance_actor",
    "has_active_tenant_module(p_tenant_id, 'finance')",
    "has_tenant_permission(p_tenant_id, 'finance.fees.manage')",
    "FINANCE_MODULE_DISABLED",
    "FINANCE_FORBIDDEN",
  ]) {
    assert(migration.includes(token), `missing migration token: ${token}`);
  }
});

test("Story 10.1 gates fee_structure_affected_student_count through the actor-authorization check", () => {
  // Mirrors the exact Story 9.6 regression test: security definer count
  // functions must authorize through resolve_*_actor, not skip it because
  // "it's just a count."
  const start = migration.indexOf(
    "create or replace function public.fee_structure_affected_student_count",
  );
  const end = migration.indexOf(
    "create or replace function public.create_fee_structure",
  );
  assert(start !== -1 && end !== -1 && start < end);
  const body = migration.slice(start, end);
  assert(
    body.includes("resolve_finance_actor(p_tenant_id, p_tenant_slug)"),
    "fee_structure_affected_student_count must call resolve_finance_actor before counting students",
  );
});

test("Story 10.1 keeps raw table mutation revoked from authenticated on all three tables", () => {
  for (const table of [
    "fee_categories",
    "payment_categories",
    "fee_structures",
  ]) {
    assert(
      migration.includes(
        `revoke all on public.${table} from public, anon, authenticated`,
      ),
      `expected raw mutation revoked on ${table}`,
    );
    assert(
      migration.includes(`grant select on public.${table} to authenticated`),
      `expected select granted on ${table}`,
    );
  }
});

test("Story 10.1 blocks fee category deletion when fee structures reference it", () => {
  assert(migration.includes("FINANCE_FEE_CATEGORY_HAS_FEE_STRUCTURES"));
  assert(
    migration.includes(
      "constraint fee_structures_tenant_category_fk\n    foreign key (tenant_id, fee_category_id)\n    references public.fee_categories(tenant_id, id) on delete restrict",
    ),
    "expected the tenant-scoped composite FK from fee_structures to fee_categories with on delete restrict",
  );
});

test("Story 10.1 makes fee structure academic scope optional with simple set-null FKs", () => {
  for (const token of [
    "academic_session_id uuid references public.academic_sessions(id) on delete set null",
    "academic_term_id uuid references public.academic_terms(id) on delete set null",
    "academic_level_id uuid references public.academic_levels(id) on delete set null",
    "department_id uuid references public.departments(id) on delete set null",
    "fee_structures_term_requires_session",
  ]) {
    assert(migration.includes(token), `missing migration token: ${token}`);
  }
});

test("Story 10.1 wires TS Server Actions for all three entities via a shared category-action factory", () => {
  const actions = read("src/features/finance/finance-actions.ts");
  const schemas = read("src/features/finance/finance-schemas.ts");

  for (const token of [
    "makeCreateCategoryAction",
    "makeUpdateCategoryAction",
    "makeArchiveCategoryAction",
    "makeDeleteCategoryAction",
    "export const createFeeCategory",
    "export const createPaymentCategory",
    "export async function createFeeStructure",
    "export async function updateFeeStructure",
    "export async function archiveFeeStructure",
    "export async function deleteFeeStructure",
  ]) {
    assert(actions.includes(token), `missing action token: ${token}`);
  }
  assert(schemas.includes("export function createCategorySchema"));
  assert(schemas.includes("export const createFeeStructureSchema"));
});

test("Story 10.1 adds a client-safe impact-preview query, not a server-only one", () => {
  const impactQuery = read(
    "src/features/finance/fee-structure-impact-query.ts",
  );
  const financeQueries = read("src/features/finance/finance-queries.ts");

  assert(
    !impactQuery.includes('import "server-only"'),
    "the fee-structure impact query must be client-safe since the edit dialog fetches it client-side",
  );
  assert(impactQuery.includes("fetchFeeStructureAffectedStudentCount"));
  assert(
    financeQueries.includes('import "server-only"'),
    "the list queries stay server-only, unlike the impact-preview query",
  );
});

test("Story 10.1 reuses AdminRowActions and one generic category manager for both category kinds", () => {
  const categoryManager = read(
    "src/features/finance/components/category-manager.tsx",
  );
  const workspace = read(
    "src/features/finance/components/finance-workspace.tsx",
  );

  assert(categoryManager.includes("AdminRowActions"));
  assert(categoryManager.includes("export function CategoryManager"));
  assert(workspace.includes('kind="fee"'));
  assert(workspace.includes('kind="payment"'));
  assert(workspace.includes("AdminRowActions"));
});

test("Story 10.1 shows the affected-student impact preview on fee structure edit", () => {
  const dialogs = read(
    "src/features/finance/components/fee-structure-dialogs.tsx",
  );
  assert(dialogs.includes("fetchFeeStructureAffectedStudentCount"));
  assert(dialogs.includes("affects"));
});

test("Story 10.1 gates the fee configuration page on module activation and the read permission", () => {
  // Story 10.5 made /finance the dashboard hub and moved fee configuration
  // (this story's original page) to /finance/fees - this assertion follows
  // that move rather than silently passing against the wrong file (the new
  // /finance/page.tsx also happens to contain these same substrings as
  // part of computing canReadFees, which would have made this test a false
  // green if left pointed at the old path).
  //
  // A later review pass extracted the permission-code derivation itself
  // into a shared `deriveFinanceAccess` helper (`finance-access.ts`), so
  // "finance.fees.read" no longer appears as a literal in the page file -
  // assert the page consumes the shared helper, and that the code lives in
  // that one shared place.
  const page = read("src/app/(tenant)/[tenantSlug]/finance/fees/page.tsx");
  const financeAccess = read("src/features/finance/finance-access.ts");
  assert(page.includes('activeModuleSlugs.includes("finance")'));
  assert(page.includes("deriveFinanceAccess"));
  assert(financeAccess.includes("finance.fees.read"));
  assert(page.includes("ModuleDisabledState"));
});
