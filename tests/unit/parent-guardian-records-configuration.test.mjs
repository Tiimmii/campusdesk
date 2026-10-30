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
  "supabase/migrations/000019_parent_guardian_records_foundation.sql",
  "supabase/tests/parent_guardian_records_configuration.sql",
  "src/features/records/guardian-action-states.ts",
  "src/features/records/guardian-constants.ts",
  "src/features/records/guardian-schemas.ts",
  "src/features/records/guardian-actions.ts",
  "src/features/records/guardian-queries.ts",
  "src/features/records/guardian-filters.ts",
  "src/features/records/components/guardian-record-form.tsx",
  "src/features/records/components/archive-guardian-button.tsx",
  "src/features/records/components/unlink-student-guardian-button.tsx",
  "src/features/records/components/link-student-guardian-form.tsx",
  "src/features/records/components/possible-guardian-matches-panel.tsx",
  "src/features/records/components/guardian-records-section.tsx",
  "src/features/records/components/guardian-records-table.tsx",
  "src/app/(tenant)/[tenantSlug]/records/guardians/page.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const migration = read(
  "supabase/migrations/000019_parent_guardian_records_foundation.sql",
);
const seedCatalog = read("supabase/seeds/001_platform_catalog.sql");
const schemas = read("src/features/records/guardian-schemas.ts");
const actions = read("src/features/records/guardian-actions.ts");
const queries = read("src/features/records/guardian-queries.ts");
const page = read("src/app/(tenant)/[tenantSlug]/records/guardians/page.tsx");
const section = read(
  "src/features/records/components/guardian-records-section.tsx",
);
const table = read(
  "src/features/records/components/guardian-records-table.tsx",
);
const auditEvents = read("src/lib/audit/events.ts");
const form = read("src/features/records/components/guardian-record-form.tsx");
const sqlTest = read(
  "supabase/tests/parent_guardian_records_configuration.sql",
);

// Schema: guardians + the first many-to-many junction table in this codebase.
for (const token of [
  "create table public.guardians",
  "create table public.student_guardians",
  "tenant_id uuid not null references public.tenants(id)",
  "student_id uuid not null references public.students(id)",
  "guardian_id uuid not null references public.guardians(id)",
  "constraint student_guardians_unique_link unique (student_id, guardian_id)",
  "enable row level security",
]) {
  assert(migration.includes(token), `Migration missing token: ${token}`);
}
const guardiansTableDefinition = migration.slice(
  migration.indexOf("create table public.guardians"),
  migration.indexOf(");", migration.indexOf("create table public.guardians")),
);
assert(
  !guardiansTableDefinition.includes("auth_user_id"),
  "The guardians table must not carry a portal-login linkage (auth_user_id) - out of scope for this story",
);

// Permission catalog.
assert(
  migration.includes("records.guardian.read") &&
    migration.includes("records.guardian.manage"),
  "Migration should seed records.guardian.* permissions",
);
assert(
  seedCatalog.includes("records.guardian.read") &&
    seedCatalog.includes("records.guardian.manage"),
  "Seed catalog must also seed records.guardian.* permissions, matching the records.student.* precedent",
);

// Scope-based RLS helper: mirrors has_student_scope through the join, with
// the unplaced/unlinked-entity fix baked in from day one (not patched in
// after a second review pass, as it was for has_student_scope).
assert(
  migration.includes("create or replace function public.has_guardian_scope") &&
    migration.includes("security definer") &&
    migration.includes("set search_path = public"),
  "has_guardian_scope must be a security definer function with a pinned search_path",
);
assert(
  migration.includes(
    "has_tenant_permission(tenant_id, 'records.guardian.read')",
  ) &&
    migration.includes("has_guardian_scope(") &&
    migration.includes("has_active_tenant_module(tenant_id, 'records')"),
  "The guardians select RLS policy must combine module activation, has_tenant_permission, and has_guardian_scope",
);
assert(
  (
    migration.match(
      /not exists \(\s*select 1 from public\.student_guardians sg where sg\.guardian_id = target_guardian_id\s*\)/,
    ) ?? []
  ).length > 0,
  "has_guardian_scope must include the unlinked-guardian-visible-to-manager branch from day one",
);

// Write-Pattern Policy: five RPCs, not direct writes (including the one
// legitimate hard DELETE in this domain - unlinking).
for (const rpc of [
  "create_guardian_record",
  "update_guardian_record",
  "archive_guardian_record",
  "link_student_guardian",
  "unlink_student_guardian",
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
  "Guardian record RPCs run as the acting school user, not service_role",
);
assert(
  migration.includes("insert into public.audit_events") &&
    migration.includes("'records.guardian.created'") &&
    migration.includes("'records.guardian.updated'") &&
    migration.includes("'records.guardian.status_changed'") &&
    migration.includes("'records.guardian_link.created'") &&
    migration.includes("'records.guardian_link.removed'"),
  "Each RPC must record its audit event atomically inside the same transaction",
);
assert(
  migration.includes("delete from public.student_guardians"),
  "unlink_student_guardian must perform the removal inside the RPC (no direct DELETE grant to authenticated)",
);

// Server Action layer.
assert(
  actions.startsWith('"use server";'),
  "guardian-actions.ts must be a Server Actions module",
);
for (const fn of [
  "createGuardian",
  "updateGuardian",
  "archiveGuardian",
  "linkStudentGuardian",
  "unlinkStudentGuardian",
]) {
  assert(
    actions.includes(`export async function ${fn}`),
    `guardian-actions.ts should export ${fn}`,
  );
}
assert(
  actions.includes("create_guardian_record") &&
    actions.includes("update_guardian_record") &&
    actions.includes("archive_guardian_record") &&
    actions.includes("link_student_guardian") &&
    actions.includes("unlink_student_guardian"),
  "Server Actions should call the RPCs, not write the guardian tables directly",
);
assert(
  !actions.includes('.from("guardians")') &&
    !actions.includes(".insert(") &&
    !actions.includes(".update(") &&
    !actions.includes(".delete("),
  "guardian-actions.ts must not perform direct table writes",
);
assert(
  actions.includes('PERMISSION_CODE = "records.guardian.manage"') &&
    actions.includes("moduleSlug: MODULE_SLUG") &&
    actions.includes('MODULE_SLUG = "records"'),
  "Mutations should require records.guardian.manage and gate on the records module",
);
assert(
  actions.includes("hasStudentPlacementScope") &&
    actions.includes("authorizeLinkMutation"),
  "Link/unlink actions should mirror the SQL level-or-department student scope semantics against the linked student",
);

// Possible-duplicate search (AC2): simple, no fuzzy matching.
assert(
  actions.includes("searchPossibleGuardianMatches") &&
    queries.includes("findPossibleGuardianMatches"),
  "A possible-duplicate search action/query should exist for AC2",
);
for (const forbiddenFuzzyToken of ["levenshtein", "fuzzystrmatch", "pg_trgm"]) {
  assert(
    !queries.toLowerCase().includes(forbiddenFuzzyToken) &&
      !migration.toLowerCase().includes(forbiddenFuzzyToken),
    `Possible-duplicate search should not use fuzzy matching: ${forbiddenFuzzyToken}`,
  );
}

// Queries rely on RLS, not a redundant client-side scope filter.
assert(
  queries.includes("listGuardians") && queries.includes('.eq("tenant_id"'),
  "listGuardians should be tenant-scoped",
);
assert(
  !queries.includes("academicLevelIds") && !queries.includes(".scope"),
  "guardian-queries.ts must rely on RLS (has_guardian_scope/has_student_scope) for scope filtering, not reimplement it client-side",
);

// Zod schemas.
for (const schemaName of [
  "createGuardianSchema",
  "updateGuardianSchema",
  "archiveGuardianSchema",
  "linkStudentGuardianSchema",
  "unlinkStudentGuardianSchema",
]) {
  assert(
    schemas.includes(schemaName),
    `guardian-schemas.ts should export ${schemaName}`,
  );
}
assert(
  schemas.includes(".strict()"),
  "Guardian record schemas should reject unexpected fields",
);

// Page-level gating.
assert(
  page.includes('activeModuleSlugs.includes("records")'),
  "The guardian records page must check that the records module is activated for this tenant",
);
assert(
  page.includes("records.guardian.read") &&
    page.includes("records.guardian.manage"),
  "The guardian records page should gate access on the records.guardian permissions",
);
assert(
  page.includes("canManage") && section.includes("canManage"),
  "The guardian records UI should hide mutation controls from read-only users",
);
assert(
  table.includes("AdminRowActions") &&
    /label=\{`\$\{row\.[^`]*actions`\}/.test(table) &&
    read(
      "src/features/records/components/archive-guardian-button.tsx",
    ).includes("triggerAriaLabel={`Archive"),
  "Row actions should carry per-row aria-labels from the start (learned from S6.2's review; s6-6 moved the archive trigger's aria-label into CriticalActionDialog's triggerAriaLabel prop, still rendered as a real aria-label attribute on the underlying button; now the consolidated row-actions dropdown trigger carries the per-row label)",
);
assert(
  table.includes("editRequestedButNotFound"),
  "A stale/bookmarked edit link should show feedback instead of silently falling back to the create form (learned from S6.2's review)",
);

// Audit constants.
assert(
  auditEvents.includes(
    'RECORDS_GUARDIAN_CREATED: "records.guardian.created"',
  ) &&
    auditEvents.includes(
      'RECORDS_GUARDIAN_UPDATED: "records.guardian.updated"',
    ) &&
    auditEvents.includes(
      'RECORDS_GUARDIAN_STATUS_CHANGED: "records.guardian.status_changed"',
    ) &&
    auditEvents.includes(
      'RECORDS_GUARDIAN_LINK_CREATED: "records.guardian_link.created"',
    ) &&
    auditEvents.includes(
      'RECORDS_GUARDIAN_LINK_REMOVED: "records.guardian_link.removed"',
    ),
  "events.ts should define the records.guardian.* and records.guardian_link.* audit actions",
);
assert(
  auditEvents.includes('GUARDIAN: "guardian"') &&
    auditEvents.includes('STUDENT_GUARDIAN_LINK: "student_guardian_link"'),
  "events.ts should define the guardian and student_guardian_link entity types",
);

// SQL test coverage.
assert(
  sqlTest.includes("select plan(") &&
    sqlTest.includes("select * from finish()"),
  "SQL test should use pgTAP plan/finish",
);
for (const token of [
  "GUARDIAN_RECORD_FORBIDDEN",
  "GUARDIAN_RECORD_SCOPE_DENIED",
  "GUARDIAN_RECORD_LINK_ALREADY_EXISTS",
  "GUARDIAN_RECORD_ALREADY_ARCHIVED",
  "scoped teacher (read-only, no .manage) cannot see an unlinked guardian",
  "empty/default scope does not see every guardian",
  "records.guardian.manage can see an unlinked guardian",
  "relationship-integrity proof",
]) {
  assert(sqlTest.includes(token), `SQL test should cover: ${token}`);
}

// Out-of-scope guardrails: no portal/sign-in linkage, no other domains.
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
  "communication_history",
  "financial_responsibility",
  "Redux",
  "Zustand",
  // "Resend" (the invitation-resend workflow, not the email provider - no
  // Resend-the-provider integration exists anywhere in this codebase) was
  // out of scope for S6.3 but is now deliberately in scope: s13-5b added
  // guardian portal/sign-in accounts, including "Resend invitation" (see
  // ResendGuardianInvitationButton), mirroring the student account system.
  "Inngest",
  "Paystack",
]) {
  assert(
    !combinedSource.includes(forbiddenToken),
    `S6.3 should not introduce out-of-scope workflow: ${forbiddenToken}`,
  );
}
assert(
  !seedCatalog.includes("'parent_guardian', 'records.guardian"),
  "S6.3 must not grant records.guardian.* to the parent_guardian role template - that would grant tenant-wide visibility via has_tenant_permission alone, exactly the anti-pattern AC3 warns against",
);

// Live feedback (2026-09-03): GuardianRecordForm had no per-field required
// concept and no dirty-check - submittable completely empty AND freely
// resubmittable unchanged. Mirrors FeeCategoryPaymentPlanRow's
// isValid/isDirty pattern (project-context.md's UI standard).
assert(
  form.includes("disabled={!isValid || !isDirty}"),
  "GuardianRecordForm's submit button must be disabled on both invalid AND unchanged form state",
);
assert(
  form.includes("required?: boolean"),
  "GuardianRecordFormField must support an opt-in required flag",
);
assert(
  section.includes('name: "firstName",\n                required: true,'),
  "the create-guardian form marks firstName as required, matching guardianSchemas' nameField min(1)",
);
assert(
  table.includes(
    'name: "firstName",\n                defaultValue: editingGuardian.firstName,\n                required: true,',
  ),
  "the edit-guardian form also marks firstName as required",
);

console.log("Parent and guardian records (S6.3) verified.");
