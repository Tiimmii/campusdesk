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

// AC1/AC3/Task 2-6 - the files this story adds/touches exist.
const requiredPaths = [
  "supabase/migrations/000035_admissions_requirements_configuration.sql",
  "supabase/tests/admissions_requirements_configuration.sql",
  "src/features/admissions/constants.ts",
  "src/features/admissions/schemas.ts",
  "src/features/admissions/action-states.ts",
  "src/features/admissions/queries.ts",
  "src/features/admissions/actions.ts",
  "src/features/admissions/components/admissions-requirements-list.tsx",
  "src/features/admissions/components/admissions-requirement-create-dialog.tsx",
  "src/features/admissions/components/admissions-requirement-edit-dialog.tsx",
  "src/features/admissions/components/admissions-requirement-archive-dialog.tsx",
  "src/app/(tenant)/[tenantSlug]/admissions/page.tsx",
  "src/app/(tenant)/[tenantSlug]/admissions/requirements/page.tsx",
];
for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const migration = read(
  "supabase/migrations/000035_admissions_requirements_configuration.sql",
);
const rlsTest = read(
  "supabase/tests/admissions_requirements_configuration.sql",
);
const constants = read("src/features/admissions/constants.ts");
const schemas = read("src/features/admissions/schemas.ts");
const queries = read("src/features/admissions/queries.ts");
const actions = read("src/features/admissions/actions.ts");
const events = read("src/lib/audit/events.ts");
const hubPage = read("src/app/(tenant)/[tenantSlug]/admissions/page.tsx");
const requirementsPage = read(
  "src/app/(tenant)/[tenantSlug]/admissions/requirements/page.tsx",
);

// ---------------------------------------------------------------------------
// AC1/AC3 - migration: table, module flip, permissions, module-gated RLS,
// RPC-mediated writes only.
// ---------------------------------------------------------------------------
for (const token of [
  "create table public.admissions_requirements",
  "check (kind in ('field', 'document', 'question'))",
  "check (field_key in ('email', 'phone', 'date_of_birth'))",
  "uidx_admissions_requirements_tenant_field_key",
  "where kind = 'field'",
  "alter table public.admissions_requirements enable row level security",
  "admissions_requirements_select_permitted",
  "has_active_tenant_module(tenant_id, 'admissions')",
  "has_tenant_permission(tenant_id, 'admissions.requirements.read')",
  "set is_future_domain = false",
  "where slug = 'admissions'",
  "'admissions.requirements.read'",
  "'admissions.requirements.manage'",
  "'school_administrator', 'admissions.requirements.manage'",
  "'admissions_officer', 'admissions.requirements.manage'",
  "create or replace function public.resolve_admissions_requirement_actor",
  "create or replace function public.create_admissions_requirement_row",
  "create or replace function public.update_admissions_requirement_row",
  "create or replace function public.archive_admissions_requirement_row",
  "revoke execute on function public.resolve_admissions_requirement_actor",
  "grant execute on function public.create_admissions_requirement_row",
  "grant execute on function public.update_admissions_requirement_row",
  "grant execute on function public.archive_admissions_requirement_row",
]) {
  assert(
    migration.includes(token),
    `Expected migration 000035 to include token: ${token}`,
  );
}

// No insert/update/delete RLS policy on the table itself - every write must
// be RPC-mediated (Write-Pattern Policy: this table's writes produce audit
// rows).
assert(
  !/create policy .*admissions_requirements.*for (insert|update|delete)/i.test(
    migration,
  ),
  "admissions_requirements must have no direct insert/update/delete RLS policy - writes must go through the RPC",
);

// ---------------------------------------------------------------------------
// AC1 - RPC error codes are stable and feature-prefixed (matches every other
// RPC family in this codebase).
// ---------------------------------------------------------------------------
for (const code of [
  "ADMISSIONS_REQUIREMENTS_PROFILE_REQUIRED",
  "ADMISSIONS_REQUIREMENTS_TENANT_NOT_FOUND",
  "ADMISSIONS_REQUIREMENTS_TENANT_SUSPENDED",
  "ADMISSIONS_REQUIREMENTS_TENANT_NOT_ACTIVE",
  "ADMISSIONS_REQUIREMENTS_MODULE_DISABLED",
  "ADMISSIONS_REQUIREMENTS_FORBIDDEN",
  "ADMISSIONS_REQUIREMENTS_AUDIT_MODULE_NOT_FOUND",
  "ADMISSIONS_REQUIREMENTS_INVALID_KIND",
  "ADMISSIONS_REQUIREMENTS_INVALID_FIELD_KEY",
  "ADMISSIONS_REQUIREMENTS_LABEL_REQUIRED",
  "ADMISSIONS_REQUIREMENTS_DUPLICATE_FIELD_REQUIREMENT",
  "ADMISSIONS_REQUIREMENTS_INVALID_PAYLOAD",
  "ADMISSIONS_REQUIREMENTS_NOT_FOUND",
  "ADMISSIONS_REQUIREMENTS_ALREADY_ARCHIVED",
]) {
  assert(
    migration.includes(code),
    `Expected migration 000035 to raise exception code: ${code}`,
  );
}

// ---------------------------------------------------------------------------
// RLS/pgTAP test file exercises the catalog, grants, and every exception
// code above (this file cannot be executed by `node --test` - it requires a
// live Postgres instance; the string-token check here only guards that the
// pgTAP file's own coverage didn't silently drop a code between edits).
// ---------------------------------------------------------------------------
for (const token of [
  "select plan(36)",
  "admissions.requirements.read",
  "admissions.requirements.manage",
  "create_admissions_requirement_row",
  "update_admissions_requirement_row",
  "archive_admissions_requirement_row",
  "ADMISSIONS_REQUIREMENTS_MODULE_DISABLED",
  "ADMISSIONS_REQUIREMENTS_DUPLICATE_FIELD_REQUIREMENT",
  "rollback;",
]) {
  assert(
    rlsTest.includes(token),
    `Expected the RLS test file to include token: ${token}`,
  );
}

// ---------------------------------------------------------------------------
// Shared constants: kind/field-key catalogs stay in sync between the app
// layer and the migration (AC1).
// ---------------------------------------------------------------------------
for (const token of [
  '"field"',
  '"document"',
  '"question"',
  '"email"',
  '"phone"',
  '"date_of_birth"',
  "Email address",
  "Phone number",
  "Date of birth",
]) {
  assert(
    constants.includes(token),
    `Expected constants.ts to include token: ${token}`,
  );
}

// ---------------------------------------------------------------------------
// Schemas: discriminated union on kind, confirmation literals per action
// (mirrors account-expectations-form.tsx's confirmation-checkbox mechanism).
// ---------------------------------------------------------------------------
for (const token of [
  'z.discriminatedUnion("kind"',
  'z.literal("field")',
  "NON_FIELD_KIND_VALUES",
  "z.enum(NON_FIELD_KIND_VALUES)",
  'z.literal("confirm-admissions-requirement-create")',
  'z.literal("confirm-admissions-requirement-update")',
  'z.literal("confirm-admissions-requirement-archive")',
]) {
  assert(
    schemas.includes(token),
    `Expected schemas.ts to include token: ${token}`,
  );
}

// ---------------------------------------------------------------------------
// AC1 - queries.ts reads are tenant-scoped and RLS-protected, never
// service-role, never wrapped in a caching primitive (architecture.md line
// 175 - prefer fresh reads for tenant/module state).
// ---------------------------------------------------------------------------
assert(
  queries.includes("createServerSupabaseClient"),
  "listAdmissionsRequirements must use the RLS-protected server client",
);
assert(
  !queries.includes("createServiceRoleSupabaseClient") &&
    !queries.includes("service-role") &&
    !queries.includes("service_role"),
  "listAdmissionsRequirements must never use a service-role client",
);
for (const cachingPrimitive of [
  "unstable_cache",
  '"use cache"',
  "revalidateTag",
]) {
  assert(
    !queries.includes(cachingPrimitive),
    `queries.ts must not use ${cachingPrimitive} - tenant/module state must stay a fresh read`,
  );
}

// ---------------------------------------------------------------------------
// AC1/AC3 - actions.ts gates every mutation on admissions.requirements.manage
// AND the admissions module, and never allows platform authority through.
// ---------------------------------------------------------------------------
for (const token of [
  '"admissions.requirements.manage"',
  "moduleSlug: MODULE_SLUG",
  'MODULE_SLUG = "admissions"',
  "isPlatformActor",
  "create_admissions_requirement_row",
  "update_admissions_requirement_row",
  "archive_admissions_requirement_row",
]) {
  assert(
    actions.includes(token),
    `Expected actions.ts to include token: ${token}`,
  );
}
assert(
  !actions.includes("allowPlatformAuthority: true"),
  "actions.ts must never pass allowPlatformAuthority: true for this school-facing feature",
);

// ---------------------------------------------------------------------------
// AC2 - audit wiring: module slug, actions, entity type, and descriptions
// all present and consistent with the RPC's own action strings.
// ---------------------------------------------------------------------------
for (const token of [
  'ADMISSIONS: "admissions"',
  'ADMISSIONS_REQUIREMENT: "admissions_requirement"',
  "ADMISSIONS_REQUIREMENTS_CREATED",
  '"admissions_requirements.created"',
  "ADMISSIONS_REQUIREMENTS_UPDATED",
  '"admissions_requirements.updated"',
  "ADMISSIONS_REQUIREMENTS_STATUS_CHANGED",
  '"admissions_requirements.status_changed"',
]) {
  assert(
    events.includes(token),
    `Expected events.ts to include token: ${token}`,
  );
}
assert(
  migration.includes("'admissions_requirements.created'") &&
    migration.includes("'admissions_requirements.updated'") &&
    migration.includes("'admissions_requirements.status_changed'"),
  "the RPCs' audit action strings must match the AUDIT_ACTIONS constants exactly",
);

// ---------------------------------------------------------------------------
// AC3 - hub and settings pages hide/block with MODULE_DISABLED-equivalent
// state, gated on admissions.requirements.read/.manage.
// ---------------------------------------------------------------------------
for (const page of [hubPage, requirementsPage]) {
  assert(
    page.includes("admissionsModuleActive") &&
      page.includes('"admissions"') &&
      page.includes("ModuleDisabledState"),
    "each admissions page must gate rendering on the admissions module being active and render a ModuleDisabledState otherwise",
  );
  assert(
    page.includes("admissions.requirements.read") &&
      page.includes("admissions.requirements.manage"),
    "each admissions page must check admissions.requirements.read/.manage before rendering",
  );
}
