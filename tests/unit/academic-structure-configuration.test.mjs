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

const requiredPaths = [
  "src/features/academic-structure/constants.ts",
  "src/features/academic-structure/schemas.ts",
  "src/features/academic-structure/filters.ts",
  "src/features/academic-structure/queries.ts",
  "src/features/academic-structure/action-states.ts",
  "src/features/academic-structure/actions.ts",
  "src/features/academic-structure/components/academic-structure-nav.tsx",
  "src/features/academic-structure/components/academic-structure-record-form.tsx",
  "src/features/academic-structure/components/archive-record-button.tsx",
  "src/features/academic-structure/components/academic-structure-sections.tsx",
  "src/app/(tenant)/[tenantSlug]/academic-structure/page.tsx",
  "supabase/migrations/000008_academic_structure_foundation.sql",
  "supabase/migrations/000016_academic_structure_write_rpc.sql",
  "supabase/tests/academic_structure_configuration.sql",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const schemas = read("src/features/academic-structure/schemas.ts");
const actions = read("src/features/academic-structure/actions.ts");
const queries = read("src/features/academic-structure/queries.ts");
const migration = read(
  "supabase/migrations/000008_academic_structure_foundation.sql",
);
const writeRpc = read(
  "supabase/migrations/000016_academic_structure_write_rpc.sql",
);
const sqlTest = read("supabase/tests/academic_structure_configuration.sql");
const page = read("src/app/(tenant)/[tenantSlug]/academic-structure/page.tsx");
const settings = read("src/features/tenants/school-tenant-settings.tsx");

// Schemas
for (const schemaName of [
  "academicSessionCreateSchema",
  "academicSessionUpdateSchema",
  "academicTermCreateSchema",
  "academicTermUpdateSchema",
  "academicLevelCreateSchema",
  "academicLevelUpdateSchema",
  "departmentCreateSchema",
  "departmentUpdateSchema",
  "subjectCreateSchema",
  "subjectUpdateSchema",
  "academicStructureArchiveSchema",
]) {
  assert(
    schemas.includes(schemaName),
    `schemas.ts should export ${schemaName}`,
  );
}
assert(
  schemas.includes(".strict()"),
  "Academic structure schemas should reject unexpected fields",
);

// Server Actions
const expectedActions = [
  "createAcademicSession",
  "updateAcademicSession",
  "archiveAcademicSession",
  "createAcademicTerm",
  "updateAcademicTerm",
  "archiveAcademicTerm",
  "createAcademicLevel",
  "updateAcademicLevel",
  "archiveAcademicLevel",
  "createDepartment",
  "updateDepartment",
  "archiveDepartment",
  "createSubject",
  "updateSubject",
  "archiveSubject",
];

for (const actionName of expectedActions) {
  assert(
    actions.includes(`export async function ${actionName}(`),
    `actions.ts should export Server Action ${actionName}`,
  );
}

assert(
  actions.startsWith('"use server";'),
  "actions.ts must be a Server Actions module",
);
assert(
  actions.includes("permissionCode: PERMISSION_CODE") &&
    actions.includes('PERMISSION_CODE = "academic_structure.manage"'),
  "Mutations should require the academic_structure.manage permission",
);
assert(
  !actions.includes("allowPlatformAuthority: true"),
  "Academic structure actions must not allow Platform platform authority bypass",
);
assert(
  actions.includes("isPlatformActor") && actions.includes('"FORBIDDEN"'),
  "Academic structure actions should deny Platform platform actors without a matching school membership",
);
// Audited writes flow through the security definer RPCs (Write-Pattern Policy),
// not a separate recordAuditEvent() call. The Server Actions must never write
// the tables directly or emit a second, non-atomic audit event.
assert(
  actions.includes("create_academic_structure_row") &&
    actions.includes("update_academic_structure_row") &&
    actions.includes("archive_academic_structure_row"),
  "Academic structure actions should route create/update/archive through the write RPCs",
);
assert(
  !actions.includes("recordAuditEvent") &&
    !actions.includes(".insert(") &&
    !actions.includes(".update("),
  "Academic structure actions must not perform direct table writes or a separate audit call",
);
assert(
  writeRpc.includes("academic_structure.created") &&
    writeRpc.includes("academic_structure.updated") &&
    writeRpc.includes("academic_structure.status_changed"),
  "Write RPC should emit audit events for create, update, and archive",
);
assert(
  writeRpc.includes("insert into public.audit_events") &&
    writeRpc.includes("previous_values") &&
    writeRpc.includes("new_values"),
  "Write RPC should record the audit event atomically with previous and new values",
);
assert(
  writeRpc.includes("security definer") &&
    writeRpc.includes("set search_path = public"),
  "Write RPC must be a security definer function with a pinned search_path",
);
assert(
  actions.includes("revalidatePath"),
  "Mutations should revalidate the academic structure path",
);
assert(
  writeRpc.includes("ACADEMIC_STRUCTURE_INVALID_SESSION") &&
    writeRpc.includes("ACADEMIC_STRUCTURE_TERM_DATE_RANGE"),
  "Write RPC should verify the term's session belongs to the tenant and validate dates against the session's range",
);
assert(
  writeRpc.includes("ACADEMIC_STRUCTURE_INVALID_DEPARTMENT"),
  "Write RPC should verify a supplied department belongs to the tenant",
);
assert(
  writeRpc.includes("revoke insert, update on\n  public.academic_sessions") &&
    writeRpc.includes("from authenticated"),
  "Write RPC migration should revoke direct authenticated INSERT/UPDATE on the academic structure tables",
);

// Queries
for (const fnName of [
  "listAcademicSessions",
  "listAcademicTerms",
  "listAcademicLevels",
  "listDepartments",
  "listSubjects",
]) {
  assert(queries.includes(fnName), `queries.ts should export ${fnName}`);
  assert(
    queries.includes('.eq("tenant_id"'),
    "List queries should be explicitly tenant-scoped",
  );
}

// Migration
for (const token of [
  "has_tenant_permission",
  "create table public.academic_sessions",
  "create table public.academic_terms",
  "create table public.academic_levels",
  "create table public.departments",
  "create table public.subjects",
  "enable row level security",
  "academic_structure.read",
  "academic_structure.manage",
  "school_administrator",
  "ict_administrator",
]) {
  assert(migration.includes(token), `Migration missing ${token}`);
}
assert(
  !migration.includes("create table public.courses"),
  "S4.2 must not introduce a separate courses table (subjects/courses alias decision)",
);

// SQL test coverage
assert(
  sqlTest.includes("select plan(") &&
    sqlTest.includes("select * from finish()"),
  "SQL test should use pgTAP plan/finish",
);
for (const token of [
  "another tenant",
  "school_administrator",
  "has_tenant_permission",
]) {
  assert(
    sqlTest.toLowerCase().includes(token.toLowerCase()),
    `SQL test should cover ${token}`,
  );
}

// Page-level gating
assert(
  page.includes("allowSetupTenant: true") &&
    !page.includes("allowPlatformAuthority: true"),
  "Academic structure page should allow setup tenants and reject platform authority bypass",
);
assert(
  page.includes("academic_structure.read") &&
    page.includes("academic_structure.manage"),
  "Academic structure page should gate access on the academic_structure permissions",
);

// Settings page links to the new route
assert(
  settings.includes("academic-structure"),
  "School tenant settings should link to the academic structure route",
);

// Out-of-scope guardrails
const combinedSource = [schemas, actions, queries, migration, page].join("\n");
for (const forbiddenToken of [
  "src/features/records",
  "src/features/admissions",
  "src/features/finance",
  "src/features/examinations",
  "parent portal",
  "student portal",
  "permission matrix",
  "branding upload",
  "Redux",
  "Zustand",
  "Resend",
  "Inngest",
  "Paystack",
]) {
  assert(
    !combinedSource.includes(forbiddenToken),
    `S4.2 should not introduce out-of-scope workflow: ${forbiddenToken}`,
  );
}
