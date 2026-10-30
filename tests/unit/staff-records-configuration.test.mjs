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
  "supabase/migrations/000020_staff_records_foundation.sql",
  "supabase/migrations/000033_staff_directory_view.sql",
  "supabase/tests/staff_records_configuration.sql",
  "src/features/records/staff-action-states.ts",
  "src/features/records/staff-constants.ts",
  "src/features/records/staff-schemas.ts",
  "src/features/records/staff-actions.ts",
  "src/features/records/staff-queries.ts",
  "src/features/records/staff-list-query.ts",
  "src/features/records/staff-filters.ts",
  "src/features/records/components/staff-record-form.tsx",
  "src/features/records/components/archive-staff-button.tsx",
  "src/features/records/components/membership-assignment-form.tsx",
  "src/features/records/components/staff-records-section.tsx",
  "src/features/records/components/staff-records-table.tsx",
  "src/app/(tenant)/[tenantSlug]/records/staff/page.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const migration = read(
  "supabase/migrations/000020_staff_records_foundation.sql",
);
const staffDirectoryMigration = read(
  "supabase/migrations/000033_staff_directory_view.sql",
);
const seedCatalog = read("supabase/seeds/001_platform_catalog.sql");
const schemas = read("src/features/records/staff-schemas.ts");
const actions = read("src/features/records/staff-actions.ts");
const queries = read("src/features/records/staff-queries.ts");
// The actual .from("staff_directory") query shape (tenant scoping, role
// exclusions) lives here, shared between the server-rendered initial load
// and the client-side refetch used for search/filter/pagination (see
// staff-queries.ts / use-staff-list.ts). staff_directory (000033) flattens
// memberships + user_profiles so display_name/email are genuine top-level
// columns - PostgREST cannot correctly filter or order a query by an
// embedded resource's column, only by a column on the queried
// table/view itself.
const listQuery = read("src/features/records/staff-list-query.ts");
const page = read("src/app/(tenant)/[tenantSlug]/records/staff/page.tsx");
const section = read(
  "src/features/records/components/staff-records-section.tsx",
);
const table = read("src/features/records/components/staff-records-table.tsx");
const form = read("src/features/records/components/staff-record-form.tsx");
const auditEvents = read("src/lib/audit/events.ts");
const sqlTest = read("supabase/tests/staff_records_configuration.sql");

// Schema.
for (const token of [
  "create table public.staff",
  "membership_id uuid not null references public.memberships(id)",
  "constraint staff_tenant_membership_key unique (tenant_id, membership_id)",
  "enable row level security",
]) {
  assert(migration.includes(token), `Migration missing token: ${token}`);
}
const staffTableDefinition = migration.slice(
  migration.indexOf("create table public.staff"),
  migration.indexOf(");", migration.indexOf("create table public.staff")),
);
for (const identityColumn of ["first_name", "last_name", "email"]) {
  assert(
    !staffTableDefinition.includes(identityColumn),
    `The staff table must not duplicate identity data already on user_profiles: ${identityColumn}`,
  );
}

// Permission catalog.
assert(
  migration.includes("records.staff.read") &&
    migration.includes("records.staff.manage"),
  "Migration should seed records.staff.* permissions",
);
assert(
  seedCatalog.includes("records.staff.read") &&
    seedCatalog.includes("records.staff.manage"),
  "Seed catalog must also seed records.staff.* permissions",
);

// The two RLS policies this story adds so a staff list is possible at all.
assert(
  migration.includes("create policy memberships_select_tenant_staff") &&
    migration.includes("create policy user_profiles_select_tenant_staff"),
  "Migration must add tenant-staff visibility policies to memberships and user_profiles - without them a staff list would return zero rows for anyone but the viewer's own membership",
);

// update_membership_assignment: platform-tier, NOT module-gated.
const assignmentFunctionBody = migration.slice(
  migration.indexOf(
    "create or replace function public.update_membership_assignment",
  ),
  migration.indexOf(
    "grant execute on function public.update_membership_assignment",
  ),
);
assert(
  !assignmentFunctionBody.includes("STAFF_RECORD_MODULE_DISABLED") &&
    !/mo\.slug = 'records'/.test(assignmentFunctionBody),
  "update_membership_assignment must not be module-gated - membership.manage is platform-tier authorization",
);
assert(
  assignmentFunctionBody.includes("MEMBERSHIP_ASSIGNMENT_SELF_FORBIDDEN"),
  "update_membership_assignment must guard against self-lockout",
);
assert(
  assignmentFunctionBody.includes("parent_guardian") &&
    assignmentFunctionBody.includes("'student'"),
  "update_membership_assignment must reject assigning the parent_guardian/student role templates",
);

// Write-Pattern Policy: four RPCs, not direct writes.
for (const rpc of [
  "create_staff_record",
  "update_staff_record",
  "archive_staff_record",
  "update_membership_assignment",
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
  "Staff/membership-assignment RPCs run as the acting school user, not service_role",
);

// Server Action layer.
assert(
  actions.startsWith('"use server";'),
  "staff-actions.ts must be a Server Actions module",
);
for (const fn of [
  "createStaff",
  "updateStaff",
  "archiveStaff",
  "updateMembershipAssignment",
]) {
  assert(
    actions.includes(`export async function ${fn}`),
    `staff-actions.ts should export ${fn}`,
  );
}
assert(
  actions.includes("create_staff_record") &&
    actions.includes("update_staff_record") &&
    actions.includes("archive_staff_record") &&
    actions.includes("update_membership_assignment"),
  "Server Actions should call the RPCs, not write the staff/memberships tables directly",
);
assert(
  !actions.includes('.from("staff")') &&
    !actions.includes('.from("memberships")') &&
    !actions.includes(".insert(") &&
    !actions.includes(".update(") &&
    !actions.includes(".delete("),
  "staff-actions.ts must not perform direct table writes",
);
assert(
  actions.includes('STAFF_PERMISSION_CODE = "records.staff.manage"') &&
    actions.includes('MEMBERSHIP_PERMISSION_CODE = "membership.manage"'),
  "Staff mutations should require records.staff.manage; assignment mutations should require membership.manage",
);
assert(
  /authorizeMembershipAssignment[\s\S]*?requirePermission\(\{[\s\S]*?permissionCode: MEMBERSHIP_PERMISSION_CODE,[\s\S]*?\}\)/.test(
    actions,
  ) &&
    !/permissionCode: MEMBERSHIP_PERMISSION_CODE,\s*moduleSlug/.test(actions),
  "authorizeMembershipAssignment must not pass a moduleSlug - membership.manage is platform-tier, not module-gated",
);

// Queries.
assert(
  queries.includes("listStaff") && listQuery.includes('.eq("tenant_id"'),
  "listStaff should be tenant-scoped",
);
assert(
  listQuery.includes("staff_directory") &&
    staffDirectoryMigration.includes(
      "join public.user_profiles up on up.id = m.user_profile_id",
    ),
  "listStaff must query the staff_directory view, and that view must disambiguate the memberships->user_profiles relationship (memberships has two FKs to user_profiles) via an explicit join condition",
);
assert(
  staffDirectoryMigration.includes("security_invoker = true"),
  "staff_directory must be security_invoker so it enforces the querying user's own RLS, not the view owner's",
);
assert(
  listQuery.includes("parent_guardian") &&
    listQuery.includes("student") &&
    queries.includes("parent_guardian") &&
    queries.includes("student"),
  "listStaff/listAssignableRoleTemplates should exclude parent_guardian/student role templates",
);

// Zod schemas.
for (const schemaName of [
  "createStaffSchema",
  "updateStaffSchema",
  "archiveStaffSchema",
  "updateMembershipAssignmentSchema",
]) {
  assert(
    schemas.includes(schemaName),
    `staff-schemas.ts should export ${schemaName}`,
  );
}
assert(
  schemas.includes(".strict()"),
  "Staff schemas should reject unexpected fields",
);

// Page-level gating.
assert(
  page.includes("records.staff.read") && page.includes("records.staff.manage"),
  "The staff records page should gate the employment-info section on records.staff permissions",
);
assert(
  page.includes("membership.read") && page.includes("membership.manage"),
  "The staff records page should gate the role/scope section on membership permissions",
);
assert(
  page.includes("recordsModuleActive"),
  "The staff records page must compute module-active state separately, since membership.manage must not be blocked by it",
);
assert(
  table.includes("isEditingSelf"),
  "The staff UI must hide the role/scope editor when editing the acting actor's own membership (UI mirror of the RPC's self-lockout guard)",
);
assert(
  table.includes("AdminRowActions") &&
    /label=\{`\$\{row\.[^`]*actions`\}/.test(table),
  "Row actions should carry per-row aria-labels from the start (now the accessible name on the consolidated row-actions dropdown trigger)",
);

// Audit constants.
assert(
  auditEvents.includes('RECORDS_STAFF_CREATED: "records.staff.created"') &&
    auditEvents.includes('RECORDS_STAFF_UPDATED: "records.staff.updated"') &&
    auditEvents.includes(
      'RECORDS_STAFF_STATUS_CHANGED: "records.staff.status_changed"',
    ),
  "events.ts should define the records.staff.* audit actions",
);
assert(
  auditEvents.includes('STAFF: "staff"'),
  "events.ts should define the staff entity type",
);
assert(
  auditEvents.includes('MEMBERSHIP_UPDATED: "membership.updated"'),
  "update_membership_assignment should reuse the existing membership.updated audit action, not invent a new one",
);

// SQL test coverage.
assert(
  sqlTest.includes("select plan(") &&
    sqlTest.includes("select * from finish()"),
  "SQL test should use pgTAP plan/finish",
);
for (const token of [
  "STAFF_RECORD_ALREADY_EXISTS",
  "STAFF_RECORD_MEMBERSHIP_NOT_STAFF",
  "MEMBERSHIP_ASSIGNMENT_SELF_FORBIDDEN",
  "MEMBERSHIP_ASSIGNMENT_INVALID_ROLE",
  "MEMBERSHIP_ASSIGNMENT_INVALID_SCOPE",
  "MEMBERSHIP_ASSIGNMENT_TARGET_NOT_ACTIVE",
  "AC2 proof",
  "keeps working even when the records module is disabled",
]) {
  assert(sqlTest.includes(token), `SQL test should cover: ${token}`);
}

// membership_scope_is_valid must reject an explicit empty array, not just an
// absent key - has_student_scope treats a present-but-empty array as fully
// restricted, not unrestricted.
assert(
  /jsonb_array_length\(target_scope -> 'academicLevelIds'\) = 0/.test(
    migration,
  ) &&
    /jsonb_array_length\(target_scope -> 'departmentIds'\) = 0/.test(migration),
  "membership_scope_is_valid must reject an explicit empty array for academicLevelIds/departmentIds",
);

// update_membership_assignment must fail closed on a non-active target
// membership (suspended/revoked/archived), not just a missing one.
assert(
  assignmentFunctionBody.includes("MEMBERSHIP_ASSIGNMENT_TARGET_NOT_ACTIVE"),
  "update_membership_assignment must reject reassigning a non-active target membership",
);
assert(
  actions.includes("MEMBERSHIP_ASSIGNMENT_TARGET_NOT_ACTIVE"),
  "staff-actions.ts must map MEMBERSHIP_ASSIGNMENT_TARGET_NOT_ACTIVE to a user-facing error",
);

// Out-of-scope guardrails.
const combinedSource = [
  schemas,
  actions,
  queries,
  migration,
  page,
  section,
  table,
].join("\n");
for (const forbiddenToken of [
  "src/features/admissions",
  "src/features/finance",
  "src/features/examinations",
  "attendance_history",
  "performance_history",
  "Inngest",
  "Redux",
  "Zustand",
]) {
  assert(
    !combinedSource.includes(forbiddenToken),
    `S6.4 should not introduce out-of-scope workflow: ${forbiddenToken}`,
  );
}
assert(
  !combinedSource.includes("sendInvitation") &&
    !combinedSource.includes("inviteNewStaff"),
  "S6.4 must not build a new staff-invitation/email flow - only existing memberships are managed",
);
// The bare "Resend" token used to be in the forbidden list above to block
// the resend npm email package, but that also caught the legitimate
// "Resend invitation" UI copy added in S7-support once resend became a
// real, in-scope feature (reusing the existing inviteStaffMember action,
// not a new send/email flow) - so check for the actual package import
// instead of the English word.
assert(
  !/from ["']resend["']/.test(combinedSource) &&
    !/require\(["']resend["']\)/.test(combinedSource),
  "S6.4 must not introduce the resend npm email package - only existing memberships are managed",
);

// Live feedback (2026-09-03): StaffRecordForm had no per-field required
// concept and no dirty-check - submittable completely empty AND freely
// resubmittable unchanged. Mirrors FeeCategoryPaymentPlanRow's
// isValid/isDirty pattern (project-context.md's UI standard).
assert(
  form.includes("disabled={!isValid || !isDirty}"),
  "StaffRecordForm's submit button must be disabled on both invalid AND unchanged form state",
);
assert(
  form.includes("required?: boolean"),
  "StaffRecordFormField must support an opt-in required flag",
);
assert(
  section.includes('name: "email",\n                  required: true,'),
  "the invite-staff form marks email as required, matching inviteStaffMemberSchema",
);
assert(
  section.includes(
    'name: "membershipId",\n                  placeholder: "Choose a staff member",\n                  options: unattachedMembershipOptions,\n                  required: true,',
  ),
  "the create-employment-record form marks membershipId as required, matching createStaffSchema",
);

console.log("Staff records, roles, and scopes (S6.4) verified.");
