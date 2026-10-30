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
  "src/features/tenants/institution-profile-options.ts",
  "src/features/tenants/institution-profile-form.tsx",
  "src/features/tenants/schemas.ts",
  "src/features/tenants/actions.ts",
  "src/features/tenants/action-states.ts",
  "src/features/tenants/school-settings-queries.ts",
  "src/features/tenants/school-tenant-settings.tsx",
  "supabase/migrations/000007_institution_profile_configuration.sql",
  "supabase/tests/institution_profile_configuration.sql",
]) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const options = read("src/features/tenants/institution-profile-options.ts");
const form = read("src/features/tenants/institution-profile-form.tsx");
const schemas = read("src/features/tenants/schemas.ts");
const actions = read("src/features/tenants/actions.ts");
const queries = read("src/features/tenants/school-settings-queries.ts");
const settings = read("src/features/tenants/school-tenant-settings.tsx");
const route = read("src/app/(tenant)/[tenantSlug]/page.tsx");
const migration = read(
  "supabase/migrations/000007_institution_profile_configuration.sql",
);
const sqlTest = read("supabase/tests/institution_profile_configuration.sql");

for (const institutionType of [
  "nursery",
  "primary",
  "secondary",
  "boarding",
  "day",
  "university",
  "online",
  "hybrid",
]) {
  assert(
    options.includes(`"${institutionType}"`) &&
      form.includes(`value={value}`) &&
      migration.includes(`'${institutionType}'`),
    `Institution profile must support ${institutionType}`,
  );
}

assert(
  schemas.includes("institutionProfileSchema") &&
    schemas.includes(".array") &&
    schemas.includes("z.enum(institutionTypeValues)") &&
    schemas.includes("Primary institution type must be one of the selected"),
  "Institution profile schema should validate multi-type profile input",
);

const actionStart = actions.indexOf(
  "export async function updateInstitutionProfile",
);
const nextActionStart = actions.indexOf(
  "export async function updateTenantStatus",
  actionStart,
);
const actionBody = actions.slice(actionStart, nextActionStart);

assert(actionStart >= 0, "Institution profile action should be exported");
assert(
  actions.includes("institutionProfileSchema.safeParse") &&
    actionBody.includes("parseInstitutionProfileFormData"),
  "Institution profile action should use Zod validation",
);
assert(
  actionBody.includes("requirePermission") &&
    actionBody.includes('permissionCode: "institution_profile.manage"') &&
    actionBody.includes("allowSetupTenant: true"),
  "Institution profile action should require the precise tenant permission",
);
assert(
  !actionBody.includes("allowPlatformAuthority: true"),
  "Institution profile action must not allow Platform platform authority bypass",
);
assert(
  actions.includes("update_tenant_institution_profile") &&
    actionBody.includes("persistInstitutionProfileUpdate"),
  "Institution profile action should persist through constrained RPC",
);
assert(
  // Story 9.4: SchoolTenantSettings moved to /settings - this data only
  // ever renders there now, not on the tenant root (now the dashboard).
  actionBody.includes(
    "revalidatePath(`/${persisted.data.tenant_slug}/settings`)",
  ),
  "Institution profile action should revalidate the tenant settings page",
);

for (const token of [
  "institutionTypes",
  "primaryInstitutionType",
  "countryCode",
  "timeZone",
  "institution_profile",
]) {
  assert(queries.includes(token), `Settings query should expose ${token}`);
}

assert(
  route.includes("allowSetupTenant: true") &&
    route.includes("allowSuspendedTenant: true") &&
    !route.includes("allowPlatformAuthority: true"),
  "Tenant settings route should allow setup tenants and reject platform authority bypass",
);

for (const token of [
  "InstitutionProfileForm",
  "Institution types",
  "Primary institution type",
  "Country",
  "Time zone",
]) {
  assert(settings.includes(token), `Settings UI should include ${token}`);
}

for (const token of [
  "useActionState",
  "PendingButton",
  "FeedbackMessage",
  'name="institutionTypes"',
  'name="primaryInstitutionType"',
]) {
  assert(form.includes(token), `Institution profile form missing ${token}`);
}

for (const token of [
  "institution_profile.manage",
  "update_tenant_institution_profile",
  "security definer",
  "INSTITUTION_PROFILE_FORBIDDEN",
  "INSTITUTION_PROFILE_INVALID_TYPES",
  "institution_profile.updated",
  "previous_values",
  "new_values",
  "audit_events",
]) {
  assert(migration.includes(token), `Migration missing ${token}`);
}

assert(
  migration.indexOf("update public.tenants") <
    migration.indexOf("insert into public.audit_events"),
  "Migration should write audit inside the same database function transaction",
);
assert(
  sqlTest.includes("select plan(9)") &&
    sqlTest.includes("School Administrator can update own tenant") &&
    sqlTest.includes("Non-admin tenant members cannot update") &&
    sqlTest.includes(
      "Platform platform actor cannot use school institution profile RPC",
    ),
  "SQL test should cover success and authorization boundaries",
);

for (const forbiddenToken of [
  "src/features/records",
  "src/features/admissions",
  "src/features/finance",
  "src/features/examinations",
  "parent portal",
  "student portal",
  "branding upload",
  "Redux",
  "Zustand",
  "Resend",
  "Inngest",
  "Paystack",
]) {
  const combined = [form, actions, migration].join("\n");

  assert(
    !combined.includes(forbiddenToken),
    `S4.1 should not introduce out-of-scope workflow: ${forbiddenToken}`,
  );
}

// Live feedback (2026-09-03): this form previously had no disabled logic at
// all - submittable completely empty (blank display name, no institution
// type selected) AND freely resubmittable unchanged. Mirrors
// FeeCategoryPaymentPlanRow's lastSaved*/isValid/isDirty pattern
// (project-context.md's UI standard).
assert(
  form.includes(
    "InstitutionProfileSubmitButton disabled={!isValid || !isDirty}",
  ),
  "the Save profile button must be disabled on both invalid AND unchanged form state",
);
assert(
  form.includes("required") && form.match(/required/g).length >= 3,
  "displayName, primaryInstitutionType, and timeZone must each carry a required attribute - the three fields that made the form submittable empty",
);
assert(
  form.includes("displayName.trim().length >= 2") &&
    form.includes("selectedTypes.length > 0") &&
    form.includes("timeZone.trim().length >= 3"),
  "isValid must check the same required-field emptiness the RPC itself would reject",
);
