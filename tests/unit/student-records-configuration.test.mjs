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
  "supabase/migrations/000018_student_records_foundation.sql",
  "supabase/tests/student_records_configuration.sql",
  "src/features/records/action-states.ts",
  "src/features/records/constants.ts",
  "src/features/records/schemas.ts",
  "src/features/records/actions.ts",
  "src/features/records/queries.ts",
  "src/features/records/filters.ts",
  "src/features/records/components/student-record-form.tsx",
  "src/features/records/components/archive-student-button.tsx",
  "src/features/records/components/student-records-section.tsx",
  "src/app/(tenant)/[tenantSlug]/records/students/page.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const migration = read(
  "supabase/migrations/000018_student_records_foundation.sql",
);
const seedCatalog = read("supabase/seeds/001_platform_catalog.sql");
const schemas = read("src/features/records/schemas.ts");
const actions = read("src/features/records/actions.ts");
const queries = read("src/features/records/queries.ts");
const page = read("src/app/(tenant)/[tenantSlug]/records/students/page.tsx");
const auditEvents = read("src/lib/audit/events.ts");
const sqlTest = read("supabase/tests/student_records_configuration.sql");

// Schema.
for (const token of [
  "create table public.students",
  "tenant_id uuid not null references public.tenants(id)",
  "references public.academic_levels(id)",
  "references public.departments(id)",
  "enable row level security",
]) {
  assert(migration.includes(token), `Migration missing token: ${token}`);
}
assert(
  !migration.includes("create table public.classes"),
  "Story must alias 'classes' to the existing academic_levels table, not introduce a new classes table",
);
const studentsTableDefinition = migration.slice(
  migration.indexOf("create table public.students"),
  migration.indexOf(");", migration.indexOf("create table public.students")),
);
assert(
  !studentsTableDefinition.includes("auth_user_id"),
  "The students table must not carry a portal-login linkage (auth_user_id) - out of scope for this story",
);

// The 'records' module de-placeholdering.
assert(
  migration.includes("set is_future_domain = false") &&
    migration.includes("where slug = 'records'"),
  "Migration should flip the records module out of is_future_domain",
);
assert(
  seedCatalog.includes("'records', 'Records'") &&
    /'records',\s*'Records'[^)]*,\s*false\)/.test(seedCatalog),
  "Seed catalog's records module row must also be is_future_domain=false, or a fresh reset would flip it back to true",
);
assert(
  seedCatalog.includes("records.student.read") &&
    seedCatalog.includes("records.student.manage"),
  "Seed catalog must also seed records.student.* permissions (mirrors the academic_structure redundant-seeding precedent, since the module doesn't exist yet at migration time on a fresh reset)",
);

// New scope-based RLS helper - the first of its kind in this codebase.
assert(
  migration.includes("create or replace function public.has_student_scope") &&
    migration.includes("security definer") &&
    migration.includes("set search_path = public"),
  "has_student_scope must be a security definer function with a pinned search_path",
);
assert(
  migration.includes(
    "has_tenant_permission(tenant_id, 'records.student.read')",
  ) &&
    migration.includes("has_student_scope(") &&
    migration.includes("has_active_tenant_module(tenant_id, 'records')"),
  "The students select RLS policy must combine module activation, has_tenant_permission, and has_student_scope",
);
assert(
  migration.includes(
    "create or replace function public.student_placement_is_valid",
  ) && migration.includes("STUDENT_RECORD_INVALID_PLACEMENT"),
  "RPCs must validate that academic placement belongs to the same tenant and is active",
);

// Write-Pattern Policy: RPCs, not direct writes.
for (const rpc of [
  "create_student_record",
  "update_student_record",
  "archive_student_record",
]) {
  assert(
    migration.includes(`create or replace function public.${rpc}`),
    `Missing RPC: ${rpc}`,
  );
  assert(
    migration.includes(`grant execute on function public.${rpc}`) &&
      new RegExp(
        `grant execute on function public\\.${rpc}\\([^)]*\\) to authenticated`,
      ).test(migration),
    `${rpc} must be granted to authenticated, not service_role`,
  );
}
assert(
  !migration.includes("to service_role"),
  "Student record RPCs run as the acting school user, not service_role",
);
assert(
  migration.includes("insert into public.audit_events") &&
    migration.includes("'records.student.created'") &&
    migration.includes("'records.student.updated'") &&
    migration.includes("'records.student.status_changed'"),
  "Each RPC must record its audit event atomically inside the same transaction",
);
assert(
  (migration.match(/re-verif(y|ied)/gi) ?? []).length > 0 ||
    migration.includes("A definer function bypasses RLS"),
  "RPCs must document why scope is re-verified inside the function body, not just left to RLS",
);

// Server Action layer.
assert(
  actions.startsWith('"use server";'),
  "actions.ts must be a Server Actions module",
);
for (const fn of ["createStudent", "updateStudent", "archiveStudent"]) {
  assert(
    actions.includes(`export async function ${fn}`),
    `actions.ts should export ${fn}`,
  );
}
assert(
  actions.includes("create_student_record") &&
    actions.includes("update_student_record") &&
    actions.includes("archive_student_record"),
  "Server Actions should call the RPCs, not write the students table directly",
);
assert(
  !actions.includes('.from("students")') &&
    !actions.includes(".insert(") &&
    !actions.includes(".update("),
  "actions.ts must not perform direct table writes",
);
assert(
  actions.includes("permissionCode: PERMISSION_CODE") &&
    actions.includes('PERMISSION_CODE = "records.student.manage"') &&
    actions.includes("moduleSlug: MODULE_SLUG") &&
    actions.includes('MODULE_SLUG = "records"'),
  "Mutations should require records.student.manage and gate on the records module",
);
assert(
  actions.includes("hasStudentPlacementScope") &&
    actions.includes("scopeValueAllows"),
  "Mutation-time authorization should mirror the SQL level-or-department student scope semantics",
);

// Queries rely on RLS, not a redundant client-side scope filter.
assert(
  queries.includes("listStudents") && queries.includes('.eq("tenant_id"'),
  "listStudents should be tenant-scoped",
);
assert(
  !queries.includes("academicLevelIds") && !queries.includes(".scope"),
  "queries.ts must rely on RLS (has_student_scope) for scope filtering, not reimplement it client-side",
);

// Zod schemas.
for (const schemaName of [
  "createStudentSchema",
  "updateStudentSchema",
  "archiveStudentSchema",
]) {
  assert(
    schemas.includes(schemaName),
    `schemas.ts should export ${schemaName}`,
  );
}
assert(
  schemas.includes(".strict()"),
  "Student record schemas should reject unexpected fields",
);

// Page-level gating: records is a real activatable module, unlike platform.
assert(
  page.includes('activeModuleSlugs.includes("records")'),
  "The student records page must check that the records module is activated for this tenant",
);
assert(
  page.includes("records.student.read") &&
    page.includes("records.student.manage"),
  "The student records page should gate access on the records.student permissions",
);
assert(
  page.includes("canManage") &&
    read(
      "src/features/records/components/student-records-section.tsx",
    ).includes("canManage"),
  "The student records UI should hide mutation controls from read-only users",
);

// Audit constants.
assert(
  auditEvents.includes('RECORDS_STUDENT_CREATED: "records.student.created"') &&
    auditEvents.includes(
      'RECORDS_STUDENT_UPDATED: "records.student.updated"',
    ) &&
    auditEvents.includes(
      'RECORDS_STUDENT_STATUS_CHANGED: "records.student.status_changed"',
    ),
  "events.ts should define the records.student.* audit actions",
);
assert(
  auditEvents.includes('STUDENT: "student"') &&
    auditEvents.includes('RECORDS: "records"'),
  "events.ts should define the student entity type and records module slug",
);

// SQL test coverage.
assert(
  sqlTest.includes("select plan(") &&
    sqlTest.includes("select * from finish()"),
  "SQL test should use pgTAP plan/finish",
);
for (const token of [
  "STUDENT_RECORD_FORBIDDEN",
  "STUDENT_RECORD_SCOPE_DENIED",
  "STUDENT_RECORD_MODULE_DISABLED",
  "STUDENT_RECORD_INVALID_PLACEMENT",
  "STUDENT_RECORD_INVALID_PAYLOAD",
  "STUDENT_RECORD_DUPLICATE_ADMISSION_NUMBER",
  "STUDENT_RECORD_ALREADY_ARCHIVED",
  "scoped to JSS 1 cannot see the out-of-scope",
  "empty/default scope does not see every student",
  "explicit wildcard scope allows",
]) {
  assert(sqlTest.includes(token), `SQL test should cover: ${token}`);
}

// Out-of-scope guardrails.
const combinedSource = [schemas, actions, queries, migration, page].join("\n");
for (const forbiddenToken of [
  "student_guardians",
  "src/features/admissions",
  "src/features/finance",
  "src/features/examinations",
  "parent portal",
  "student portal",
  "admissions conversion",
  "Redux",
  "Zustand",
  "Resend",
  "Inngest",
  "Paystack",
]) {
  assert(
    !combinedSource.includes(forbiddenToken),
    `S6.2 should not introduce out-of-scope workflow: ${forbiddenToken}`,
  );
}

// Account visibility: hasAccount/accountEmail were already fetched by
// student-list-query.ts but never rendered anywhere in the table - only
// used to gate the Delete action and hide account-creation form fields.
// This is the first time they're surfaced to the user.
const studentListQuery = read("src/features/records/student-list-query.ts");
const studentRecordsTable = read(
  "src/features/records/components/student-records-table.tsx",
);
assert(
  studentListQuery.includes("accountEmail: string | null;"),
  "StudentRow must expose accountEmail",
);
assert(
  // s14-3 (Story 10.3): widened to also select id (accountProfileId), needed
  // to target a student's account as a broadcast recipient - email/status
  // are still selected exactly as before.
  studentListQuery.includes("user_profiles ( id, email, status )"),
  "the account lookup must embed the linked user_profiles row to read its id/email/status",
);
assert(
  studentRecordsTable.includes("<TableHead>Account</TableHead>"),
  "the Students table must have a visible Account column",
);
assert(
  studentRecordsTable.includes("function AccountCell"),
  "the table must render hasAccount/accountEmail via a dedicated cell, not leave them display-only in data",
);
assert(
  studentRecordsTable.includes("accountEmail={row.accountEmail}") &&
    studentRecordsTable.includes("hasAccount={row.hasAccount}"),
  "AccountCell must actually be wired to each row's data",
);

console.log("Student records (S6.2) verified.");
