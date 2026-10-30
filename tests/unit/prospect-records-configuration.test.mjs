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
  "supabase/migrations/000021_prospect_records_foundation.sql",
  "supabase/tests/prospect_records_configuration.sql",
  "src/features/records/prospect-action-states.ts",
  "src/features/records/prospect-constants.ts",
  "src/features/records/prospect-schemas.ts",
  "src/features/records/prospect-actions.ts",
  "src/features/records/prospect-queries.ts",
  "src/features/records/prospect-filters.ts",
  "src/features/records/components/prospect-record-form.tsx",
  "src/features/records/components/archive-prospect-button.tsx",
  "src/features/records/components/link-prospect-guardian-form.tsx",
  "src/features/records/components/unlink-prospect-guardian-button.tsx",
  "src/features/records/components/prospect-records-section.tsx",
  "src/features/records/components/prospect-records-table.tsx",
  "src/app/(tenant)/[tenantSlug]/records/prospects/page.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const migration = read(
  "supabase/migrations/000021_prospect_records_foundation.sql",
);
const seedCatalog = read("supabase/seeds/001_platform_catalog.sql");
const schemas = read("src/features/records/prospect-schemas.ts");
const actions = read("src/features/records/prospect-actions.ts");
const queries = read("src/features/records/prospect-queries.ts");
const listQuery = read("src/features/records/prospect-list-query.ts");
const page = read("src/app/(tenant)/[tenantSlug]/records/prospects/page.tsx");
const section = read(
  "src/features/records/components/prospect-records-section.tsx",
);
const table = read(
  "src/features/records/components/prospect-records-table.tsx",
);
const auditEvents = read("src/lib/audit/events.ts");
const sqlTest = read("supabase/tests/prospect_records_configuration.sql");

// Schema.
for (const token of [
  "create table public.prospects",
  "create table public.prospect_guardians",
  "constraint prospect_guardians_unique_link unique (prospect_id, guardian_id)",
  "enable row level security",
]) {
  assert(migration.includes(token), `Migration missing token: ${token}`);
}

// Prospects are distinguishable from students - no shared identifiers, no
// module gate on 'admissions' (still a placeholder domain per the seed
// catalog's own module description).
assert(
  !migration.includes("mo.slug = 'admissions'"),
  "Prospect RPCs must gate on the records module, not the still-placeholder admissions module",
);
assert(
  migration.includes("mo.slug = 'records'"),
  "Prospect RPCs must be gated by the records module",
);

// Permission catalog.
assert(
  migration.includes("records.prospect.read") &&
    migration.includes("records.prospect.manage"),
  "Migration should seed records.prospect.* permissions",
);
assert(
  seedCatalog.includes("records.prospect.read") &&
    seedCatalog.includes("records.prospect.manage"),
  "Seed catalog must also seed records.prospect.* permissions",
);
assert(
  /admissions_officer[^\n]*records\.prospect\.manage/.test(seedCatalog) ||
    /'admissions_officer', 'records\.prospect\.manage'/.test(seedCatalog),
  "admissions_officer must be granted records.prospect.manage",
);
assert(
  /'admissions_officer', 'records\.guardian\.manage'/.test(seedCatalog),
  "admissions_officer must be granted records.guardian.manage - required to link prospects to guardians",
);
assert(
  !/'teacher', 'records\.prospect\.(read|manage)'/.test(seedCatalog) &&
    !/'hod', 'records\.prospect\.(read|manage)'/.test(seedCatalog),
  "teacher/hod should not be granted records.prospect.* - no established use case",
);

// status doubles as the soft-archive marker; eligibility_status is separate.
assert(
  /status text not null default 'inquiry'[\s\S]*?check \(status in \([^)]*'archived'[^)]*\)\)/.test(
    migration,
  ),
  "prospects.status must include 'archived' as a terminal value",
);
assert(
  migration.includes("eligibility_status text not null default 'pending'"),
  "prospects must have a separate eligibility_status field",
);
assert(
  !migration.includes("'converted'"),
  "prospect->student conversion status is Epic 5's job, not this story's",
);

// link_prospect_guardian/unlink_prospect_guardian gated by
// records.guardian.manage, not a prospect permission - mirrors
// link_student_guardian's identical choice in 000019.
const linkFunctionBody = migration.slice(
  migration.indexOf("create or replace function public.link_prospect_guardian"),
  migration.indexOf(
    "create or replace function public.unlink_prospect_guardian",
  ),
);
assert(
  linkFunctionBody.includes("records.guardian.manage") &&
    !linkFunctionBody.includes("records.prospect.manage"),
  "link_prospect_guardian must be gated by records.guardian.manage, not a prospect permission",
);
assert(
  linkFunctionBody.includes("has_guardian_scope"),
  "link_prospect_guardian must re-verify has_guardian_scope on the guardian side (defense-in-depth, mirrors link_student_guardian)",
);

// prospect_guardians' own read policy must agree with the same permission
// family as the RPCs that write it (records.guardian.manage), not the
// unrelated records.prospect.* family - mirrors
// student_guardians_select_permitted's identical choice in 000019.
const prospectGuardiansPolicyBody = migration.slice(
  migration.indexOf("create policy prospect_guardians_select_permitted"),
  migration.indexOf("create policy prospect_guardians_select_permitted") + 400,
);
assert(
  prospectGuardiansPolicyBody.includes("records.guardian.read") &&
    !prospectGuardiansPolicyBody.includes("records.prospect.read"),
  "prospect_guardians_select_permitted must gate on records.guardian.read, matching the link RPCs' permission family",
);

// Write-Pattern Policy: five RPCs, not direct writes.
for (const rpc of [
  "create_prospect_record",
  "update_prospect_record",
  "archive_prospect_record",
  "link_prospect_guardian",
  "unlink_prospect_guardian",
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
  "Prospect/guardian-link RPCs run as the acting school user, not service_role",
);

// Server Action layer.
assert(
  actions.startsWith('"use server";'),
  "prospect-actions.ts must be a Server Actions module",
);
for (const fn of [
  "createProspect",
  "updateProspect",
  "archiveProspect",
  "linkProspectGuardian",
  "unlinkProspectGuardian",
]) {
  assert(
    actions.includes(`export async function ${fn}`),
    `prospect-actions.ts should export ${fn}`,
  );
}
assert(
  actions.includes("create_prospect_record") &&
    actions.includes("update_prospect_record") &&
    actions.includes("archive_prospect_record") &&
    actions.includes("link_prospect_guardian") &&
    actions.includes("unlink_prospect_guardian"),
  "Server Actions should call the RPCs, not write the prospects/prospect_guardians tables directly",
);
assert(
  !actions.includes('.from("prospects")') &&
    !actions.includes('.from("prospect_guardians")') &&
    !actions.includes(".insert(") &&
    !actions.includes(".update(") &&
    !actions.includes(".delete("),
  "prospect-actions.ts must not perform direct table writes",
);
assert(
  actions.includes('PROSPECT_PERMISSION_CODE = "records.prospect.manage"') &&
    actions.includes('GUARDIAN_PERMISSION_CODE = "records.guardian.manage"'),
  "Prospect mutations should require records.prospect.manage; link mutations should require records.guardian.manage",
);

// Queries.
assert(
  queries.includes("listProspects") && queries.includes('.eq("tenant_id"'),
  "listProspects should be tenant-scoped",
);
assert(
  listQuery.includes('PUBLIC_ADMISSIONS_ROUTE = "/api/public-admissions"') &&
    listQuery.includes("RECORDS_PROSPECT_VISIBILITY_FILTER") &&
    listQuery.includes("source_metadata->>route.is.null") &&
    listQuery.includes("source_metadata->>route.neq.") &&
    listQuery.includes("eligibility_status.eq.eligible") &&
    listQuery.includes(".or(RECORDS_PROSPECT_VISIBILITY_FILTER)"),
  "Records prospect lists should hide public-admissions applicants unless they are eligible, while keeping manual prospects visible",
);
assert(
  queries.includes("listActiveGuardianOptions"),
  "prospect-queries.ts should expose listActiveGuardianOptions for the link-guardian form",
);

// Zod schemas.
for (const schemaName of [
  "createProspectSchema",
  "updateProspectSchema",
  "archiveProspectSchema",
  "linkProspectGuardianSchema",
  "unlinkProspectGuardianSchema",
]) {
  assert(
    schemas.includes(schemaName),
    `prospect-schemas.ts should export ${schemaName}`,
  );
}
assert(
  schemas.includes(".strict()"),
  "Prospect schemas should reject unexpected fields",
);

// Page-level gating.
assert(
  page.includes("records.prospect.read") &&
    page.includes("records.prospect.manage"),
  "The prospect records page should gate on records.prospect permissions",
);
assert(
  page.includes("records.guardian.manage"),
  "The prospect records page should separately gate the guardian-link section on records.guardian.manage",
);
assert(
  page.includes("recordsModuleActive"),
  "The prospect records page must gate on the records module being active",
);
assert(
  table.includes("AdminRowActions") &&
    /label=\{`\$\{row\.[^`]*actions`\}/.test(table),
  "Row actions should carry per-row aria-labels from the start (now the accessible name on the consolidated row-actions dropdown trigger)",
);
assert(
  table.includes("editRequestedButNotFound"),
  "The prospect UI must handle a stale edit link (record archived or on a different page)",
);
assert(
  section.includes("manually created prospects") &&
    section.includes("admissions applicants who") &&
    section.includes("Admissions workspace until they qualify"),
  "Prospect records section should explain that raw public applications stay in Admissions until eligible",
);

// Audit constants.
assert(
  auditEvents.includes(
    'RECORDS_PROSPECT_CREATED: "records.prospect.created"',
  ) &&
    auditEvents.includes(
      'RECORDS_PROSPECT_UPDATED: "records.prospect.updated"',
    ) &&
    auditEvents.includes(
      'RECORDS_PROSPECT_STATUS_CHANGED: "records.prospect.status_changed"',
    ),
  "events.ts should define the records.prospect.* audit actions",
);
assert(
  auditEvents.includes('PROSPECT: "prospect"') &&
    auditEvents.includes('PROSPECT_GUARDIAN_LINK: "prospect_guardian_link"'),
  "events.ts should define the prospect and prospect_guardian_link entity types",
);
assert(
  auditEvents.includes(
    'RECORDS_GUARDIAN_LINK_CREATED: "records.guardian_link.created"',
  ) &&
    auditEvents.includes(
      'RECORDS_GUARDIAN_LINK_REMOVED: "records.guardian_link.removed"',
    ),
  "prospect-guardian links should reuse the existing records.guardian_link.* audit actions, not invent new ones",
);

// SQL test coverage.
assert(
  sqlTest.includes("select plan(") &&
    sqlTest.includes("select * from finish()"),
  "SQL test should use pgTAP plan/finish",
);
for (const token of [
  "PROSPECT_RECORD_ALREADY_ARCHIVED",
  "PROSPECT_RECORD_INVALID_PAYLOAD",
  "GUARDIAN_RECORD_LINK_ALREADY_EXISTS",
  "GUARDIAN_RECORD_SCOPE_DENIED",
  "PROSPECT_RECORD_MODULE_DISABLED",
]) {
  assert(sqlTest.includes(token), `SQL test should cover: ${token}`);
}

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
  "Resend",
  "Inngest",
  "Redux",
  "Zustand",
]) {
  assert(
    !combinedSource.includes(forbiddenToken),
    `S6.5 should not introduce out-of-scope workflow: ${forbiddenToken}`,
  );
}
assert(
  !combinedSource.includes("convertProspect") &&
    !combinedSource.includes("scheduleAssessment") &&
    !combinedSource.includes("admissions_portal"),
  "S6.5 must not build the public admissions portal, assessment linkage, or prospect->student conversion - Epic 5's job",
);

console.log("Prospect records (S6.5) verified.");
