import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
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

function walk(dir) {
  if (!existsSync(dir)) {
    return [];
  }

  return readdirSync(dir).flatMap((entry) => {
    const fullPath = path.join(dir, entry);
    const stat = statSync(fullPath);

    return stat.isDirectory() ? walk(fullPath) : [fullPath];
  });
}

const requiredPaths = [
  "src/app/(platform)/platform/tenants/[tenantSlug]/page.tsx",
  "src/app/(platform)/platform/tenants/[tenantSlug]/error.tsx",
  "src/features/tenants/platform-queries.ts",
  "src/features/tenants/actions.ts",
  "src/features/tenants/action-states.ts",
  "src/features/tenants/schemas.ts",
  "src/features/tenants/platform-tenant-detail.tsx",
  "supabase/migrations/000117_platform_tenant_subscription_status_control.sql",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const page = read("src/app/(platform)/platform/tenants/[tenantSlug]/page.tsx");
const errorPage = read(
  "src/app/(platform)/platform/tenants/[tenantSlug]/error.tsx",
);
const queries = read("src/features/tenants/platform-queries.ts");
const actions = read("src/features/tenants/actions.ts");
const states = read("src/features/tenants/action-states.ts");
const schemas = read("src/features/tenants/schemas.ts");
const detail = read("src/features/tenants/platform-tenant-detail.tsx");
const migration = read(
  "supabase/migrations/000005_platform_tenant_module_controls.sql",
);
const sqlTest = read("supabase/tests/tenant_module_activation_controls.sql");
const sourceFiles = walk(path.join(root, "src")).map((file) =>
  read(path.relative(root, file)),
);
const joinedSource = sourceFiles.join("\n");
const subscriptionMigration = read(
  "supabase/migrations/000117_platform_tenant_subscription_status_control.sql",
);

assert(
  page.includes("requirePlatformActorForTenantDetail"),
  "Tenant detail route should require platform authorization",
);
assert(
  page.indexOf("const actor = await requirePlatformActorForTenantDetail") <
    page.indexOf("const tenant = await getPlatformTenantDetailBySlug"),
  "Tenant detail route must authorize before loading tenant data",
);
assert(
  page.includes("PlatformTenantDetail") && page.includes("notFound"),
  "Tenant detail route should render the detail component and hide missing tenants",
);
assert(
  errorPage.includes("School data could not be loaded") &&
    errorPage.includes("Retry"),
  "Tenant detail route should include a clear local error state",
);
assert(
  page.includes("isPlatformMembership") &&
    page.includes("roleTemplateSlug") &&
    page.includes("tenantType"),
  "Tenant detail authorization should use platform membership semantics",
);

assert(
  queries.includes('import "server-only";'),
  "Tenant detail query helper must be server-only",
);
assert(
  queries.includes("createServerSupabaseClient"),
  "Tenant detail reads should use the authenticated server Supabase client",
);
assert(
  queries.includes("requireTenantMembership") &&
    queries.includes("allowPlatformAuthority: true"),
  "Tenant detail reads should reuse tenant context helpers with platform authority",
);
for (const token of [
  'from("tenants")',
  'from("tenant_modules")',
  'from("memberships")',
  'from("audit_events")',
  "getPlatformTenantDetailBySlug",
  "display_name",
  "school_type",
  "subscription_status",
  "metadata",
  "created_at",
  "brandingStatus",
  "activeModules",
  "initialAdminInvitation",
  "recentAuditEvents",
  "studentCount",
  "staffCount",
]) {
  assert(queries.includes(token), `Tenant detail query missing ${token}`);
}
for (const mutationToken of [".insert(", ".update(", ".delete(", ".upsert("]) {
  assert(
    !queries.includes(mutationToken),
    `Tenant detail read helper must not use ${mutationToken}`,
  );
}

assert(
  actions.includes('"use server"'),
  "Module activation mutation must be a Server Action",
);
assert(
  actions.includes("updateTenantModuleActivation"),
  "Module activation action should expose updateTenantModuleActivation",
);
assert(
  actions.indexOf("tenantModuleActivationSchema.safeParse") <
    actions.indexOf("const permission = await requirePermission"),
  "Module activation action should validate input before authorization-dependent writes",
);
assert(
  actions.includes('permissionCode: "module_activation.manage"') &&
    actions.includes("allowPlatformAuthority: true"),
  "Module activation action must require Platform module activation authority",
);
for (const token of [
  "tenantModuleActivationSchema",
  "moduleSlug",
  "enabled",
  "confirmation",
  "safeParse",
  "VALIDATION_FAILED",
  "createServerSupabaseClient",
  ".rpc(",
  "update_tenant_module_activation",
  "p_tenant_id",
  "p_tenant_slug",
  "p_module_slug",
  "p_enabled",
  "mapTenantModuleActivationError",
  "TENANT_MODULE_ACTIVATION_TENANT_NOT_FOUND",
  "TENANT_MODULE_ACTIVATION_MODULE_NOT_FOUND",
  "AUDIT_WRITE_FAILED",
  "revalidatePath",
  "/platform/tenants/",
]) {
  assert(actions.includes(token), `Module activation action missing ${token}`);
}

for (const forbiddenActionToken of [
  '.from("tenant_modules").insert',
  '.from("tenant_modules").update',
  "recordAuditEvent",
]) {
  assert(
    !actions.includes(forbiddenActionToken),
    `Module activation action should delegate transactional writes instead of using ${forbiddenActionToken}`,
  );
}

assert(
  states.includes("TenantModuleActivationState") &&
    states.includes("initialTenantModuleActivationState"),
  "Tenant module activation action state should be reusable by the UI",
);

for (const token of [
  ".uuid(",
  "moduleSlug",
  "enabled",
  "confirmation",
  '.enum(["true", "false"]',
  'value === "true"',
]) {
  assert(schemas.includes(token), `Module activation schema missing ${token}`);
}

for (const token of [
  "School summary",
  "Module activation",
  "Branding",
  "Subscription direction",
  "Initial administrator invitation",
  "Recent platform audit",
  "Student count unavailable",
  "Staff count unavailable",
  "Dashboard implications",
  "Dependency note",
  "Permission implications",
  "Audit consequence",
  "Enable module",
  "Disable module",
  "Confirm module change",
  "useActionState",
  "updateTenantModuleActivation",
]) {
  assert(detail.includes(token), `Tenant detail UI missing ${token}`);
}

for (const token of [
  "create or replace function public.update_tenant_module_activation",
  "security definer",
  "p_tenant_id uuid",
  "p_tenant_slug text",
  "p_module_slug text",
  "p_enabled boolean",
  "public.has_platform_role('platform_super_admin')",
  "t.tenant_type = 'school'",
  "t.status in ('setup', 'active', 'suspended')",
  "t.deleted_at is null",
  "pg_advisory_xact_lock",
  "for update",
  "insert into public.tenant_modules",
  "update public.tenant_modules",
  "insert into public.audit_events",
  "return query",
  "revoke execute on function public.update_tenant_module_activation",
  "grant execute on function public.update_tenant_module_activation",
]) {
  assert(
    migration.includes(token),
    `Module activation migration missing ${token}`,
  );
}

for (const forbiddenMigrationToken of [
  "create policy tenant_modules_insert_platform_module_activation",
  "create policy tenant_modules_update_platform_module_activation",
]) {
  assert(
    !migration.includes(forbiddenMigrationToken),
    `Module activation migration must not expose broad table policy ${forbiddenMigrationToken}`,
  );
}

for (const token of [
  "select plan(8)",
  "update_tenant_module_activation",
  "module-school",
  "'records'",
  "true",
  "false",
  "module_activation.updated",
  "TENANT_MODULE_ACTIVATION_TENANT_NOT_FOUND",
  "TENANT_MODULE_ACTIVATION_FORBIDDEN",
  "school actors cannot mutate module activation through the RPC",
]) {
  assert(
    sqlTest.includes(token),
    `Module activation SQL test missing ${token}`,
  );
}
assert(
  detail.includes("grid") && detail.includes("md:grid-cols"),
  "Tenant detail UI should include responsive summary/module layouts",
);

for (const forbidden of [
  // finance is intentionally excluded here as of Sprint 10 (Story 10.1),
  // examinations as of Sprint 11 (Story 11.1) — Epic 7 is now in scope;
  // billing remains deferred. Paystack was later added for online fee
  // payments, so it is no longer forbidden here.
  "@/features/billing",
  "subscription payment",
  "School Administrator self-service",
]) {
  assert(
    !joinedSource.includes(forbidden),
    `S2.5 must not introduce out-of-scope workflow: ${forbidden}`,
  );
}

// --- User-reported: "Users" count included every non-deleted membership --
// regardless of status (invited/revoked as well as active), massively
// overstating a tenant's real headcount. Fixed to separate active from
// invited rather than silently dropping the invited signal.

assert(
  queries.includes("async function loadUserCounts(tenantId: string)") &&
    queries.includes('row.status === "active"') &&
    queries.includes('row.status === "invited"'),
  "loadUserCounts must separate active memberships from invited ones, not count every non-deleted membership as a 'user'",
);
assert(
  queries.includes("activeUserCount: number | null;") &&
    queries.includes("invitedUserCount: number | null;"),
  "PlatformTenantDetail must expose activeUserCount/invitedUserCount separately",
);
assert(
  detail.includes("tenant.activeUserCount") &&
    detail.includes("tenant.invitedUserCount"),
  "The tenant detail UI must render active and invited user counts separately, not one conflated 'Users' number",
);

// --- User-reported: Platform had no way to change a school's subscription --
// status after provisioning - only ever set once at tenant creation.

assert(
  subscriptionMigration.includes(
    "create or replace function public.update_tenant_subscription_status",
  ) &&
    subscriptionMigration.includes("security definer") &&
    subscriptionMigration.includes("rt.slug = 'platform_super_admin'"),
  "update_tenant_subscription_status must be a security-definer RPC gated on an platform_super_admin membership, mirroring update_tenant_status",
);
assert(
  subscriptionMigration.includes(
    "'trial', 'active', 'past_due', 'suspended', 'cancelled'",
  ),
  "update_tenant_subscription_status must validate against all 5 real subscription_status values",
);
assert(
  subscriptionMigration.includes("'tenant_subscription_status.updated'") &&
    subscriptionMigration.includes("insert into public.audit_events"),
  "update_tenant_subscription_status must write an audit event in the same transaction",
);
assert(
  schemas.includes("tenantSubscriptionStatusUpdateSchema") &&
    schemas.includes('z.literal("confirm-tenant-subscription-status-change"'),
  "A strict, confirmation-gated schema must exist for the subscription status form",
);
assert(
  actions.includes("export async function updateTenantSubscriptionStatus") &&
    actions.includes('permissionCode: "tenant_status.manage"') &&
    actions.includes("update_tenant_subscription_status"),
  "updateTenantSubscriptionStatus must reuse the existing tenant_status.manage permission and call the new RPC",
);
assert(
  detail.includes("function TenantSubscriptionStatusControl") &&
    detail.includes("updateTenantSubscriptionStatus"),
  "The tenant detail UI must render a subscription status control wired to the new action",
);

// --- User-requested: Platform can see (not just count) a specific school's --
// own finance/examinations/record-growth data directly on its detail page.

const domainSummaryMigration = read(
  "supabase/migrations/000120_platform_tenant_domain_summary_category_id_fix.sql",
);

assert(
  domainSummaryMigration.includes(
    "create or replace function public.get_platform_tenant_domain_summary",
  ) &&
    domainSummaryMigration.includes("security definer") &&
    domainSummaryMigration.includes(
      "has_platform_role('platform_super_admin')",
    ),
  "get_platform_tenant_domain_summary must be a security-definer RPC gated on has_platform_role('platform_super_admin'), not a call into the membership-gated resolve_finance_actor/resolve_examination_actor",
);
assert(
  domainSummaryMigration.includes(
    "public.finance_student_balances_base(p_tenant_id)",
  ) && domainSummaryMigration.includes("from public.assessments a"),
  "get_platform_tenant_domain_summary must cover both finance and examinations for the target tenant",
);
assert(
  queries.includes(
    "export async function getPlatformTenantAnalyticsSummary(tenantId: string)",
  ) && queries.includes("get_platform_tenant_domain_summary"),
  "platform-queries.ts must expose a TS wrapper for the new domain-summary RPC",
);
assert(
  page.includes(
    'import {\n  getPlatformTenantAnalyticsSummary,\n  getPlatformTenantDetailBySlug,\n} from "@/features/tenants/platform-queries";',
  ) || page.includes("getPlatformTenantAnalyticsSummary(tenant.id)"),
  "The tenant detail page must fetch the new Platform domain summary",
);
assert(
  page.includes(
    'import { fetchPlatformRecordGrowthSeries } from "@/features/analytics/platform-growth-query";',
  ) && page.includes("fetchPlatformRecordGrowthSeries(supabase, {"),
  "The tenant detail page must fetch this tenant's own record growth series too",
);
assert(
  detail.includes(
    'import { TenantAnalyticsView } from "@/features/analytics/components/tenant-analytics-view";',
  ) &&
    detail.includes("<TenantAnalyticsView") &&
    detail.includes("summary={analyticsSummary}"),
  "The tenant detail UI must reuse TenantAnalyticsView (not a duplicate chart component) for Platform's own per-tenant analytics",
);

// --- User-reported: this school's own analytics didn't match its own -----
// tenant branding when viewed from Platform.

assert(
  page.includes(
    'import { getCurrentTenantBranding } from "@/features/branding/queries";',
  ) && page.includes("getCurrentTenantBranding(tenant.id)"),
  "The Platform tenant detail page must fetch this specific school's own branding",
);
assert(
  detail.includes("branding: CurrentTenantBranding;") &&
    detail.includes("branding={branding}"),
  "The Platform tenant detail UI must thread this school's own branding into the reused TenantAnalyticsView, not leave it unbranded",
);
assert(
  detail.includes(
    'import { PlatformGrowthChart } from "@/features/analytics/components/platform-growth-chart";',
  ) &&
    detail.includes("fixedTenantId={tenant.id}") &&
    detail.includes("tenantOptions={[]}"),
  "The tenant detail UI must embed the growth chart locked to this one tenant, not a free-choice school selector",
);
assert(
  read("src/features/analytics/components/platform-growth-chart.tsx").includes(
    "fixedTenantId?: string | null;",
  ) &&
    read(
      "src/features/analytics/components/platform-growth-chart.tsx",
    ).includes("fixedTenantId === null ? ("),
  "PlatformGrowthChart must hide the school selector when fixedTenantId is set - switching schools makes no sense on a single school's own detail page",
);
