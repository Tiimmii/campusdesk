import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// Story 9.1 (s13-1): scoped audit log views. The underlying schema/RLS/
// permission codes already existed (audit_events since 000001, audit.read/
// audit.platform_read seeded in 001_platform_catalog.sql) but had never
// been consumed by any filterable UI - the initial implementation needed
// no migration. Code review (all 3 layers) found the filter-option
// fetchers weren't a genuine DISTINCT query though, which did need one
// (000101) - see the tests near the end of this file.

test("audit_events schema/RLS/permission seed data this story depends on is unchanged from what research found", () => {
  const migration = read("supabase/migrations/000001_platform_foundation.sql");
  assert.match(migration, /create table public\.audit_events/);
  assert.match(
    migration,
    /create policy audit_events_select_authenticated_member/,
  );
  const seeds = read("supabase/seeds/001_platform_catalog.sql");
  assert.match(seeds, /'audit\.read'/);
  assert.match(seeds, /'audit\.platform_read'/);
});

test("filters.ts is client-importable (no server-only guard) and defines all 7 AC1 filter dimensions plus pagination", () => {
  const content = read("src/features/audit/filters.ts");
  assert.doesNotMatch(content, /import "server-only"/);
  for (const field of [
    "search:",
    "action:",
    "moduleId:",
    "entityType:",
    "entityId:",
    "tenantId:",
    "outcome:",
    "dateFrom:",
    "dateTo:",
    "page:",
    "pageSize:",
  ]) {
    assert.match(
      content,
      new RegExp(field.replace(".", "\\.")),
      `AuditLogListParams missing field: ${field}`,
    );
  }
  // Outcome values are defined locally, not imported from
  // src/lib/audit/events.ts (which is server-only) - mirrors the exact DB
  // CHECK constraint values, not the TS AUDIT_OUTCOMES import.
  assert.doesNotMatch(content, /from "@\/lib\/audit\/events"/);
  assert.match(content, /"success"/);
  assert.match(content, /"failure"/);
  assert.match(content, /"denied"/);
  assert.match(content, /"pending"/);
});

test("audit-log-query.ts is client-importable (no server-only guard) and scopes tenant vs platform correctly via the list_audit_events RPC", () => {
  const content = read("src/features/audit/audit-log-query.ts");
  assert.doesNotMatch(content, /import "server-only"/);
  assert.match(content, /\.rpc\(\s*"list_audit_events"/);
  assert.match(
    content,
    /p_tenant_id: scope\.kind === "tenant" \? scope\.tenantId : null/,
  );
});

test('use-audit-log-list.ts is a "use client" hook mirroring use-platform-access-request-list.ts\'s debounced-search/URL-sync pattern', () => {
  const content = read("src/features/audit/use-audit-log-list.ts");
  assert.match(content, /^"use client";/);
  assert.match(content, /SEARCH_DEBOUNCE_MS/);
  assert.match(content, /window\.history\.replaceState/);
});

test("queries.ts (server-only) provides both the list loader and the dynamic filter-option loaders - action/module/entity/tenant options are NOT hardcoded from AUDIT_ACTIONS (Resolved Decision 2)", () => {
  const content = read("src/features/audit/queries.ts");
  assert.match(content, /^import "server-only";/);
  assert.match(content, /export async function loadAuditLogList/);
  assert.match(content, /export async function loadAuditLogFilterOptions/);
  assert.doesNotMatch(content, /AUDIT_ACTIONS/);

  const queryModule = read("src/features/audit/audit-log-query.ts");
  assert.match(queryModule, /export async function fetchDistinctAuditActions/);
  assert.match(queryModule, /export async function fetchDistinctAuditModules/);
  assert.match(
    queryModule,
    /export async function fetchDistinctAuditEntityTypes/,
  );
  assert.match(queryModule, /export async function fetchDistinctAuditTenants/);
});

test("audit-log-table.tsx renders previous/new values in a modal per row, not two more always-visible grid columns (Resolved Decision 7, revised live: an inline disclosure didn't give the jsonb diff enough room to be readable)", () => {
  const content = read("src/features/audit/components/audit-log-table.tsx");
  assert.match(content, /function ChangesDialog/);
  assert.match(content, /from "@\/components\/ui\/dialog"/);
  assert.match(content, /View changes/);
  assert.doesNotMatch(content, /<TableHead>Previous<\/TableHead>/);
  assert.doesNotMatch(content, /<TableHead>New<\/TableHead>/);
});

test("the filter toolbar is a plain responsive grid, not AdminTableToolbar's search/filters slot system - that primitive's 2-column layout (one search box + one compact filter) overlapped when fed 7 filter controls (live-caught bug)", () => {
  const content = read("src/features/audit/components/audit-log-table.tsx");
  assert.doesNotMatch(
    content,
    /from "@\/components\/admin\/admin-table-toolbar"/,
  );
  assert.doesNotMatch(content, /<AdminTableToolbar/);
  assert.match(content, /grid gap-3 sm:grid-cols-2 lg:grid-cols-4/);
  // Actor gets extra column width per live feedback.
  assert.match(
    content,
    /className="grid gap-1 text-sm font-medium sm:col-span-2"/,
  );
});

test("tenant audit page gates on audit.read via the tenant context's membership.permissionCodes, matching the permissions page's own established read-gating pattern", () => {
  const content = read("src/app/(tenant)/[tenantSlug]/audits/page.tsx");
  assert.match(content, /resolveTenantContextBySlug/);
  assert.match(
    content,
    /membership\.permissionCodes\.includes\("audit\.read"\)/,
  );
  assert.match(content, /kind: "tenant" as const/);
});

test("Platform audit page gates on BOTH Platform platform-role membership AND an explicit audit.platform_read permission check (Resolved Decision 3) - a deliberate departure from the coarse role-only gate every other Platform page uses", () => {
  const content = read("src/app/(platform)/platform/audits/page.tsx");
  assert.match(content, /isPlatformMembership/);
  assert.match(
    content,
    /platformMembership\.permissionCodes\.includes\("audit\.platform_read"\)/,
  );
  assert.match(content, /kind: "platform" as const/);
});

test("tenant-scoped page never renders a tenant filter control (Resolved Decision 6) - showTenantColumn/tenant select only appears for platform scope", () => {
  const tableContent = read(
    "src/features/audit/components/audit-log-table.tsx",
  );
  assert.match(tableContent, /showTenantColumn = scope\.kind === "platform"/);
  assert.match(tableContent, /showTenantColumn \?/);
});

test("both nav sidebars link to the new audit routes - tenant-nav-groups.ts already had a placeholder 'Audits' item pointing at /audits, Platform sidebar gets a new one at /platform/audits", () => {
  const tenantNav = read("src/components/app-shell/tenant-nav-groups.ts");
  // Rework phase 1: hrefs are built from `base` (= `/${tenantSlug}`); the
  // tenant link now sits in the school menu as "Activity".
  assert.match(tenantNav, /href: `\$\{base\}\/audits`/);

  const platformNav = read("src/components/app-shell/platform-sidebar-nav.tsx");
  assert.match(platformNav, /href: "\/platform\/audits"/);
});

test("PlatformTenantDetail's existing 'Recent platform audit' widget gets a link to the new full audit log, pre-filtered to that tenant - the widget's own rendering (5-row cap, no filters) is otherwise untouched (Resolved Decision 8)", () => {
  const content = read("src/features/tenants/platform-tenant-detail.tsx");
  // Code review fix: was a raw template-literal URL, now built via the
  // shared auditLogListHref helper (see the test near the end of this
  // file) - only checking the tenantId override survives here, not the
  // whole URL shape, since that's the helper's own contract to own.
  assert.match(content, /tenantId: tenant\.id/);
  // Still capped/rendered the same way as before this story - confirms the
  // widget itself wasn't refactored, only a link was added around it.
  assert.match(content, /Recent platform audit/);
  assert.match(content, /tenant\.recentAuditEvents\.length > 0/);
});

// Code review fix (Blind Hunter): the original version of this test
// hardcoded "highest migration === 100" and would fail with a misleading
// message the moment ANY future story added a migration, coupling an
// unrelated future PR's success to this file. This story did end up
// needing one migration after all (000101, added during code review to fix
// the "not a real DISTINCT query" finding below) - replaced the brittle
// "nothing changed" assertion with a check for that specific migration's
// content instead of a moving "highest number" target.
test("000101 adds the 4 permission-checked distinct-value RPCs the review fix relies on", () => {
  const content = read(
    "supabase/migrations/000101_audit_log_distinct_filter_options.sql",
  );
  for (const fn of [
    "list_distinct_audit_actions",
    "list_distinct_audit_entity_types",
    "list_distinct_audit_modules",
    "list_distinct_audit_tenants",
  ]) {
    assert.match(
      content,
      new RegExp(`create or replace function public\\.${fn}`),
    );
    assert.match(
      content,
      new RegExp(`grant execute on function public\\.${fn}`),
    );
  }
  assert.match(content, /has_tenant_permission\(p_tenant_id, 'audit\.read'\)/);
  assert.match(content, /has_platform_role\('platform_super_admin'\)/);
});

test("audit-log-query.ts's distinct-value fetchers call the RPCs (genuine SQL DISTINCT, no row cap) instead of the original .select().limit(1000) + client-side Set dedup - all 3 review layers independently flagged the original approach as reproducing the exact 'silently miss real values' bug Resolved Decision 2 exists to prevent", () => {
  const content = read("src/features/audit/audit-log-query.ts");
  assert.match(content, /\.rpc\(\s*"list_distinct_audit_actions"/);
  assert.match(content, /\.rpc\(\s*"list_distinct_audit_entity_types"/);
  assert.match(content, /\.rpc\(\s*"list_distinct_audit_modules"/);
  assert.match(content, /\.rpc\(\s*"list_distinct_audit_tenants"/);
  assert.doesNotMatch(content, /new Set\(/);
});

test("filters.ts validates moduleId/entityId/tenantId as uuids (or the 'all'/'platform' sentinels) before they can reach a Supabase .eq() on a uuid column - a malformed value now degrades to the default instead of crashing the query (Edge Case Hunter, 3 findings)", () => {
  const content = read("src/features/audit/filters.ts");
  assert.match(content, /UUID_PATTERN/);
  assert.match(content, /isValidUuid/);
  assert.match(
    content,
    /moduleIdValue === "platform" \|\| isValidUuid\(moduleIdValue\)/,
  );
  assert.match(content, /isValidUuid\(entityIdValue\)/);
  assert.match(content, /isValidUuid\(tenantIdValue\)/);
});

test("page number is capped (MAX_PAGE) before it can inflate a Postgres range() offset, and client-side search re-applies MAX_SEARCH_LENGTH (Edge Case Hunter)", () => {
  const filtersContent = read("src/features/audit/filters.ts");
  assert.match(filtersContent, /MAX_PAGE = 10_000/);
  assert.match(filtersContent, /export const MAX_SEARCH_LENGTH/);

  const hookContent = read("src/features/audit/use-audit-log-list.ts");
  assert.match(hookContent, /value\.trim\(\)\.slice\(0, MAX_SEARCH_LENGTH\)/);
});

// ---------------------------------------------------------------------------
// Live-caught bug (reported by user after shipping, before this review even
// closed): every actor in the audit log rendered as "System". Root cause:
// the list query resolved the actor's name/email via a PostgREST embedded
// join (user_profiles ( display_name, email )) issued through the caller's
// own authenticated client - but user_profiles' only SELECT policy
// (user_profiles_select_self) permits a user to read ONLY their own
// profile row, so the embed silently returned null for every actor who
// wasn't the viewer themselves. This also made the earlier
// sanitizeSearchTerm fix (above test, now removed) moot for this query -
// once the whole list moved into a parameterized RPC, there's no
// client-built PostgREST filter-DSL string left to sanitize at all.
// ---------------------------------------------------------------------------

test("000102 adds a security definer list_audit_events RPC so actor display_name/email can be resolved despite user_profiles' self-only RLS, gated by the same audit.read/audit.platform_read permission check", () => {
  const content = read("supabase/migrations/000102_audit_log_list_rpc.sql");
  assert.match(content, /create or replace function public\.list_audit_events/);
  assert.match(content, /security definer/);
  assert.match(content, /has_tenant_permission\(p_tenant_id, 'audit\.read'\)/);
  assert.match(content, /has_platform_role\('platform_super_admin'\)/);
  assert.match(
    content,
    /left join public\.user_profiles up on up\.id = ae\.actor_profile_id/,
  );
  assert.match(content, /grant execute on function public\.list_audit_events/);
});

test("fetchAuditLogList calls the list_audit_events RPC (not a direct .from('audit_events').select() with an embedded user_profiles join) - the previous embedded-join approach was blocked by user_profiles' own RLS for every actor except the viewer", () => {
  const content = read("src/features/audit/audit-log-query.ts");
  assert.match(content, /supabase\.rpc\("list_audit_events"/);
  assert.doesNotMatch(content, /user_profiles \( display_name, email \)/);
  assert.doesNotMatch(content, /function sanitizeSearchTerm/);
  assert.doesNotMatch(content, /function applyScopeAndFilters/);
});

test("a failed client-side refetch now surfaces a toast instead of failing silently (Blind Hunter)", () => {
  const content = read("src/features/audit/use-audit-log-list.ts");
  assert.match(content, /from "sonner"/);
  assert.match(content, /toast\.error\(/);
});

test("PlatformTenantDetail's audit link is built via the shared auditLogListHref helper, not a raw string template, so it can't drift from filters.ts's own query-param contract (Blind Hunter)", () => {
  const content = read("src/features/tenants/platform-tenant-detail.tsx");
  assert.match(content, /auditLogListHref\(/);
  assert.doesNotMatch(content, /\/platform\/audits\?tenantId=\$\{tenant\.id\}/);
});

test("AuditLogTableLoading (unused dead code - both pages use their own pre-existing skeletons) was removed (Blind Hunter)", () => {
  const content = read("src/features/audit/components/audit-log-table.tsx");
  assert.doesNotMatch(content, /AuditLogTableLoading/);
});

test("an Entity ID text input now exists in the toolbar - entityId was fully wired into params/query filtering but had no way to actually set it (Blind Hunter + Acceptance Auditor)", () => {
  const content = read("src/features/audit/components/audit-log-table.tsx");
  assert.match(content, /Filter by exact entity ID/);
});

test("the Source column was removed from the table per live user feedback - not shown for either tenant or Platform scope", () => {
  const content = read("src/features/audit/components/audit-log-table.tsx");
  assert.doesNotMatch(content, /<TableHead>Source<\/TableHead>/);
});

// Task 8 follow-up fix: 000102's list_audit_events RPC correctly resolved
// actor names for rows that HAD an actor_profile_id set, but live data
// showed most platform-level rows (auth.sign_in.success, auth.sign_out.success,
// auth.password.updated) never had one - recordAuthAuditEvent's call sites
// only ever pass actorAuthUserId, and record-event.ts's platformActor branch
// read actorProfileId straight off the input with no fallback, so it landed
// null on every one of those rows regardless of the RPC fix.
test("recordAuditEvent resolves a missing actorProfileId from actorAuthUserId via user_profiles before insert, so callers that only know the auth user id (recordAuthAuditEvent) still get a real actor recorded", () => {
  const content = read("src/lib/audit/record-event.ts");
  assert.match(content, /let actorProfileId = fields\.actorProfileId/);
  assert.match(content, /if \(!actorProfileId && fields\.actorAuthUserId\)/);
  assert.match(content, /\.from\("user_profiles"\)/);
  assert.match(content, /\.eq\("auth_user_id", fields\.actorAuthUserId\)/);
  assert.match(content, /actor_profile_id: actorProfileId,/);
});

test("the Actor column shows the actor's email as a smaller line under their display name (both tenant and Platform scope share the one table component), not just the display name alone", () => {
  const content = read("src/features/audit/components/audit-log-table.tsx");
  assert.match(content, /entry\.actorDisplayName && entry\.actorEmail/);
});
