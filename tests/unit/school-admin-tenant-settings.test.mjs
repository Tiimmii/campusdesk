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
  // Story 9.4: relocated from the tenant root, which is now the real
  // dashboard (see the forbidden-path block near the end of this file for
  // the matching update to that expectation).
  "src/app/(tenant)/[tenantSlug]/settings/page.tsx",
  "src/features/tenants/school-settings-policy.mjs",
  "src/features/tenants/school-settings-policy.d.mts",
  "src/features/tenants/school-settings-queries.ts",
  "src/features/tenants/school-tenant-settings.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const page = read("src/app/(tenant)/[tenantSlug]/settings/page.tsx");
const policy = read("src/features/tenants/school-settings-policy.mjs");
const queries = read("src/features/tenants/school-settings-queries.ts");
const settings = read("src/features/tenants/school-tenant-settings.tsx");
const schoolTenantSource = [page, queries, settings].join("\n");
const sourceFiles = walk(path.join(root, "src")).map((file) => ({
  relativePath: path.relative(root, file),
  contents: read(path.relative(root, file)),
}));

assert(
  page.includes("SchoolTenantSettings") &&
    page.includes("getSchoolTenantSettingsByContext"),
  "Tenant settings route should render the school tenant settings overview",
);
assert(
  page.includes("resolveTenantContextBySlug"),
  "Tenant settings route should resolve tenant context by slug",
);
assert(
  page.indexOf("const context = await resolveTenantContextBySlug") <
    page.indexOf("const settings = await getSchoolTenantSettingsByContext"),
  "Tenant context must be resolved before settings data is loaded",
);
assert(
  page.includes("school_administrator"),
  "Tenant settings route should require school administrator membership",
);
assert(
  page.includes("Access unavailable") &&
    page.includes("Workspace access is not ready"),
  "Tenant settings route should preserve safe no-leak denial messaging",
);
assert(
  !page.includes("allowPlatformAuthority: true"),
  "School tenant route must not use Platform platform authority",
);
assert(
  !schoolTenantSource.includes("updateTenantModuleActivation"),
  "School tenant settings must not import or render Platform module mutation",
);
assert(
  policy.includes("normalizeSchoolTenantModules") &&
    policy.includes("SCHOOL_ADMINISTRATOR_ROLE"),
  "School settings policy should expose executable visibility and role helpers",
);

assert(
  queries.includes('import "server-only";'),
  "School tenant settings query helper must be server-only",
);
assert(
  queries.includes("createServerSupabaseClient"),
  "School tenant settings reads should use the authenticated server Supabase client",
);
for (const token of [
  "SchoolTenantSettingsSummary",
  "getSchoolTenantSettingsByContext",
  "SCHOOL_ADMINISTRATOR_ROLE",
  'from("tenants")',
  'from("tenant_modules")',
  "modules (",
  "display_name",
  "school_type",
  "subscription_status",
  "subscriptionDirection",
  "metadata",
  "created_at",
  "getBrandingStatus",
  "enabledModules",
  "configurationModules",
  "normalizeSchoolTenantModules",
]) {
  assert(queries.includes(token), `School settings query missing ${token}`);
}
for (const forbiddenQueryToken of [
  ".insert(",
  ".update(",
  ".delete(",
  ".upsert(",
  ".rpc(",
  "update_tenant_module_activation",
  'from("audit_events")',
  "invitation_status",
  "allowPlatformAuthority: true",
  "throw new Error",
]) {
  assert(
    !queries.includes(forbiddenQueryToken),
    `School settings query must not include ${forbiddenQueryToken}`,
  );
}

for (const token of [
  "School settings",
  "School profile",
  "Branding status",
  "Subscription direction",
  "Available modules",
  "Configuration visibility",
  "Read-only",
  "School Administrator",
  "No enabled modules",
]) {
  assert(settings.includes(token), `School settings UI missing ${token}`);
}

for (const forbiddenUiToken of [
  "Enable module",
  "Disable module",
  "Confirm module change",
  "Module activation",
  "Dashboard implications",
  "Audit consequence",
  "useActionState",
  "confirmation",
  'name="enabled"',
  "module_activation.manage",
  "Platform tenant detail",
]) {
  assert(
    !settings.includes(forbiddenUiToken),
    `School settings UI must not include ${forbiddenUiToken}`,
  );
}

assert(
  settings.includes("grid") && settings.includes("md:grid-cols"),
  "School settings UI should include responsive layouts",
);

const {
  getBrandingStatus,
  normalizeSchoolTenantModules,
  SCHOOL_ADMINISTRATOR_ROLE,
} = await import("../../src/features/tenants/school-settings-policy.mjs");

assert(
  SCHOOL_ADMINISTRATOR_ROLE === "school_administrator",
  "Policy should define the canonical school administrator role",
);

assert(
  getBrandingStatus({ branding: { logoUrl: "  " } }) === "Not configured",
  "Blank branding metadata should not be reported as configured",
);
assert(
  getBrandingStatus({
    branding: { logoUrl: "https://example.test/logo.png" },
  }) === "Configured",
  "Meaningful branding metadata should be reported as configured",
);

const normalizedModules = normalizeSchoolTenantModules([
  {
    id: "tenant-module-records",
    status: "active",
    modules: {
      slug: "records",
      display_name: "Records",
      description: "Tenant-owned records module",
      category: "domain",
      is_active: true,
    },
  },
  {
    id: "tenant-module-finance",
    status: "inactive",
    modules: {
      slug: "finance",
      display_name: "Finance",
      description: "Tenant-owned inactive finance module",
      category: "domain",
      is_active: true,
    },
  },
  {
    id: "catalog-only-admissions",
    status: "inactive",
    modules: null,
  },
  {
    id: "inactive-catalog-entry",
    status: "active",
    modules: {
      slug: "examinations",
      display_name: "Examinations",
      description: "Inactive catalog entry",
      category: "domain",
      is_active: false,
    },
  },
]);

assert(
  normalizedModules.length === 2,
  "Module visibility should be based only on active catalog modules assigned to this tenant",
);
assert(
  normalizedModules.some(
    (module) => module.slug === "records" && module.isAvailable,
  ),
  "Active tenant module rows should be visible as available modules",
);
assert(
  normalizedModules.some(
    (module) => module.slug === "finance" && !module.isAvailable,
  ),
  "Inactive tenant module rows should remain visible only as read-only configuration context",
);
assert(
  !normalizedModules.some((module) => module.slug === "admissions"),
  "Catalog-only downstream modules must not leak into school configuration visibility",
);
assert(
  !normalizedModules.some((module) => module.slug === "examinations"),
  "Inactive catalog entries must not be shown as tenant module visibility",
);

for (const forbiddenPath of [
  // finance is intentionally excluded here as of Sprint 10 (Story 10.1),
  // examinations as of Sprint 11 (Story 11.1) — Epic 7 is now in scope.
  // Dashboards are ALSO now in scope as of Epic 9 Story 9.4 - the tenant
  // root itself (src/app/(tenant)/[tenantSlug]/page.tsx) is the real
  // dashboard, not a /dashboard sub-route, so that specific path check
  // was removed rather than becoming a false failure. billing genuinely
  // remains deferred.
  "src/features/billing",
]) {
  assert(
    !existsSync(path.join(root, forbiddenPath)),
    `Out-of-scope school workflow path exists: ${forbiddenPath}`,
  );
}

for (const { relativePath, contents } of sourceFiles) {
  if (
    relativePath.includes("src/app/(platform)/") ||
    relativePath.includes("src/features/tenants/platform") ||
    relativePath === "src/features/tenants/actions.ts"
  ) {
    continue;
  }

  assert(
    !contents.includes("update_tenant_module_activation"),
    `School-facing source should not call activation RPC in ${relativePath}`,
  );
}
