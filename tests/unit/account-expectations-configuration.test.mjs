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

for (const requiredPath of [
  "src/features/tenants/account-expectations-form.tsx",
  "src/features/tenants/schemas.ts",
  "src/features/tenants/actions.ts",
  "src/features/tenants/action-states.ts",
  "src/features/tenants/school-settings-queries.ts",
  "src/features/tenants/school-tenant-settings.tsx",
  "supabase/migrations/000009_account_expectations_configuration.sql",
  "supabase/tests/account_expectations_configuration.sql",
]) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const form = read("src/features/tenants/account-expectations-form.tsx");
const schemas = read("src/features/tenants/schemas.ts");
const actions = read("src/features/tenants/actions.ts");
const actionStates = read("src/features/tenants/action-states.ts");
const queries = read("src/features/tenants/school-settings-queries.ts");
const settings = read("src/features/tenants/school-tenant-settings.tsx");
const migration = read(
  "supabase/migrations/000009_account_expectations_configuration.sql",
);
const sqlTest = read("supabase/tests/account_expectations_configuration.sql");
const seeds = read("supabase/seeds/001_platform_catalog.sql");
const events = read("src/lib/audit/events.ts");

assert(
  schemas.includes("accountExpectationsSchema") &&
    schemas.includes(".strict()") &&
    schemas.includes('z.literal("confirm-account-expectations-change"'),
  "accountExpectationsSchema should be strict and require explicit confirmation",
);

for (const requirement of ["required", "optional", "disabled"]) {
  assert(
    schemas.includes(`"${requirement}"`),
    `Schema should support the ${requirement} account requirement value`,
  );
}

assert(
  actionStates.includes("AccountExpectationsUpdateState") &&
    actionStates.includes("initialAccountExpectationsUpdateState"),
  "action-states.ts should export the account expectations action state",
);

const actionStart = actions.indexOf(
  "export async function updateAccountExpectations",
);
const nextActionStart = actions.indexOf(
  "\nexport async function ",
  actionStart + 1,
);
const actionBody = actions.slice(
  actionStart,
  nextActionStart === -1 ? actions.length : nextActionStart,
);

assert(actionStart >= 0, "updateAccountExpectations should be exported");
assert(
  actionBody.includes("accountExpectationsSchema") ||
    actions.includes("parseAccountExpectationsFormData"),
  "Account expectations action should use Zod validation",
);
assert(
  actionBody.includes("requirePermission") &&
    actionBody.includes('permissionCode: "account_expectations.manage"') &&
    actionBody.includes("allowSetupTenant: true"),
  "Account expectations action should require the precise tenant permission",
);
assert(
  !actionBody.includes("allowPlatformAuthority: true"),
  "Account expectations action must not allow Platform platform authority bypass",
);
assert(
  actionBody.includes("isPlatformActor") && actionBody.includes('"FORBIDDEN"'),
  "Account expectations action should deny Platform platform actors without a matching school membership",
);
assert(
  actions.includes("update_tenant_account_expectations") &&
    actionBody.includes("persistAccountExpectationsUpdate"),
  "Account expectations action should persist through the constrained RPC",
);
assert(
  // Story 9.4: SchoolTenantSettings moved to /settings - this data only
  // ever renders there now, not on the tenant root (now the dashboard).
  actionBody.includes(
    "revalidatePath(`/${persisted.data.tenant_slug}/settings`)",
  ),
  "Account expectations action should revalidate the tenant settings page",
);

for (const token of [
  "parentAccountRequirement",
  "studentAccountRequirement",
  "parent_account_requirement",
  "student_account_requirement",
]) {
  assert(queries.includes(token), `Settings query should expose ${token}`);
}

assert(
  settings.includes("AccountExpectationsForm"),
  "Tenant settings UI should render AccountExpectationsForm",
);

for (const token of [
  "useActionState",
  "PendingButton",
  "FeedbackMessage",
  'name="parentAccountRequirement"',
  'name="studentAccountRequirement"',
  'name="confirmation"',
  'value="confirm-account-expectations-change"',
  "DialogContent",
]) {
  assert(form.includes(token), `Account expectations form missing ${token}`);
}

for (const token of [
  "account_expectations.manage",
  "update_tenant_account_expectations",
  "security definer",
  "parent_account_requirement",
  "student_account_requirement",
  "check (parent_account_requirement in",
  "check (student_account_requirement in",
  "ACCOUNT_EXPECTATIONS_FORBIDDEN",
  "ACCOUNT_EXPECTATIONS_INVALID_PARENT_REQUIREMENT",
  "ACCOUNT_EXPECTATIONS_INVALID_STUDENT_REQUIREMENT",
  "account_expectations.updated",
  "previous_values",
  "new_values",
  "audit_events",
  "school_administrator",
]) {
  assert(migration.includes(token), `Migration missing ${token}`);
}

assert(
  migration.indexOf("update public.tenants") <
    migration.indexOf("insert into public.audit_events"),
  "Migration should write audit inside the same database function transaction",
);

assert(
  migration.includes(
    "v_parent_requirement = v_target_tenant.parent_account_requirement",
  ) &&
    migration.includes(
      "v_student_requirement = v_target_tenant.student_account_requirement",
    ) &&
    migration.indexOf("v_parent_requirement = v_target_tenant") <
      migration.indexOf("insert into public.audit_events"),
  "Migration should short-circuit before the audit insert when submitted values match the current row",
);

assert(
  !migration.includes("('ict_administrator', 'account_expectations.manage'"),
  "S4.3 must not grant ict_administrator the account_expectations.manage permission",
);
assert(
  !seeds.includes("('ict_administrator', 'account_expectations.manage'"),
  "Seed catalog must not grant ict_administrator the account_expectations.manage permission",
);
assert(
  seeds.includes(
    "('school_administrator', 'account_expectations.manage', true)",
  ),
  "Seed catalog should grant school_administrator the account_expectations.manage permission",
);

assert(
  events.includes("ACCOUNT_EXPECTATIONS_UPDATED") &&
    events.includes("account_expectations.updated"),
  "Audit events should define ACCOUNT_EXPECTATIONS_UPDATED",
);

assert(
  sqlTest.includes("select plan(") &&
    sqlTest.includes("select * from finish()"),
  "SQL test should use pgTAP plan/finish",
);
for (const token of [
  "another tenant",
  "school_administrator",
  "update_tenant_account_expectations",
  "suspended",
]) {
  assert(
    sqlTest.toLowerCase().includes(token.toLowerCase()),
    `SQL test should cover ${token}`,
  );
}

const accountExpectationsSchemaStart = schemas.indexOf(
  "export const accountExpectationsSchema",
);
const nextSchemaExportStart = schemas.indexOf(
  "\nexport",
  accountExpectationsSchemaStart + 1,
);
const accountExpectationsSchemaBody = schemas.slice(
  accountExpectationsSchemaStart,
  nextSchemaExportStart === -1 ? schemas.length : nextSchemaExportStart,
);
const combinedNewSource = [
  accountExpectationsSchemaBody,
  actionBody,
  actionStates,
  queries,
  settings,
  form,
  migration,
  seeds,
].join("\n");

for (const forbiddenToken of [
  "src/features/records",
  "src/features/admissions",
  "src/features/finance",
  "src/features/examinations",
  "parent portal",
  "student portal",
  "academic_levels",
  "institution_types",
  "branding upload",
  "Redux",
  "Zustand",
  "Resend",
  "Inngest",
  // Paystack was later added on purpose (online fee payments), so it is
  // no longer out of scope for the codebase as a whole.
]) {
  assert(
    !combinedNewSource.includes(forbiddenToken),
    `S4.3 should not introduce out-of-scope workflow or per-type/per-level granularity: ${forbiddenToken}`,
  );
}
