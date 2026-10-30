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
  "src/proxy.ts",
  "src/lib/tenant/context.ts",
  "src/lib/authorization/permissions.ts",
  "src/lib/authorization/modules.ts",
  "src/lib/authorization/roles.ts",
  "src/lib/errors/action-result.ts",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

assert(
  !existsSync(path.join(root, "src/middleware.ts")),
  "S1.4 should migrate middleware.ts to proxy.ts",
);

const proxy = read("src/proxy.ts");
assert(
  proxy.includes("export async function proxy"),
  "Proxy must export a named async proxy function",
);
assert(
  proxy.includes("createServerClient"),
  "Proxy should use Supabase SSR createServerClient",
);
assert(proxy.includes("getAll()"), "Proxy should read cookies");
assert(proxy.includes("setAll"), "Proxy should write refreshed cookies");
assert(
  proxy.includes("supabase.auth.getUser()"),
  "Proxy should refresh Supabase auth state",
);
assert(proxy.includes("matcher"), "Proxy should preserve a matcher config");

const tenantContext = read("src/lib/tenant/context.ts");
const currentProfile = read("src/lib/auth/current-profile.ts");
assert(
  tenantContext.includes('import "server-only";'),
  "Tenant context must be server-only",
);
for (const token of [
  "resolveTenantContext",
  "resolveTenantContextBySlug",
  "resolveTenantContextById",
  "requireTenantContext",
  "requireTenantMembership",
  "tenants",
  "memberships",
  "role_templates",
  "role_template_permissions",
  "permissions",
  "modules",
  "tenant_modules",
  "tenantSlug",
  "tenantId",
  "activeModuleSlugs",
  "isPlatformActor",
  "isPlatformMembership",
]) {
  assert(
    tenantContext.includes(token),
    `Tenant context should include ${token}`,
  );
}
assert(
  !tenantContext.includes(".insert("),
  "Tenant context must not create platform rows",
);
assert(
  !tenantContext.includes("createServiceRoleSupabaseClient"),
  "Tenant context should not bypass RLS with service role",
);
assert(
  currentProfile.includes("tenants ("),
  "Current profile memberships should load tenant metadata",
);
assert(
  currentProfile.includes("tenant_type"),
  "Current profile memberships should expose tenant type",
);
assert(
  currentProfile.includes("tenantType"),
  "Current profile memberships should carry tenant type into the actor DTO",
);
assert(
  currentProfile.includes("granted,"),
  "Current profile memberships should load role-template grant state",
);
assert(
  currentProfile.includes("?.filter((entry) => entry.granted)") ||
    currentProfile.includes(".filter((entry) => entry.granted)"),
  "Current profile permission codes should include only granted role-template mappings",
);

const permissions = read("src/lib/authorization/permissions.ts");
assert(
  permissions.includes('import "server-only";'),
  "Permission helpers must be server-only",
);
for (const token of [
  "requirePermission",
  "canPermission",
  "requireTenantMembership",
  "permissionCode",
  "moduleSlug",
  "permissionCodes.includes",
  "requireModuleEnabled",
  "SCOPE_DENIED",
  "PERMISSION_DENIED",
]) {
  assert(
    permissions.includes(token),
    `Permission helpers should include ${token}`,
  );
}
assert(
  !/roleTemplateSlug\s*===\s*["']school_administrator["']/.test(permissions),
  "Permission checks must not use role slug as the normal permission substitute",
);

const modules = read("src/lib/authorization/modules.ts");
assert(
  modules.includes('import "server-only";'),
  "Module helpers must be server-only",
);
for (const token of [
  "requireModuleEnabled",
  "canUseModule",
  "activeModuleSlugs",
  "MODULE_DISABLED",
]) {
  assert(modules.includes(token), `Module helpers should include ${token}`);
}

const roles = read("src/lib/authorization/roles.ts");
assert(
  roles.includes("STANDARD_ROLE_TEMPLATE_SLUGS"),
  "Role helpers should expose standard role templates",
);
assert(
  roles.includes("platform_super_admin"),
  "Role helpers should include Platform role template",
);
assert(
  roles.includes("isPlatformMembership"),
  "Role helpers should expose platform membership authority checks",
);
assert(
  roles.includes('membership.tenantType === "platform"'),
  "Platform platform authority must require a platform tenant membership",
);
assert(
  !/createCustomRole|custom role creation|custom-role/i.test(roles),
  "S1.4 must not implement custom role creation",
);

const actionResult = read("src/lib/errors/action-result.ts");
for (const code of [
  "UNAUTHENTICATED",
  "PROFILE_REQUIRED",
  "TENANT_NOT_FOUND",
  "TENANT_ACCESS_DENIED",
  "TENANT_NOT_ACTIVE",
  "PERMISSION_DENIED",
  "MODULE_DISABLED",
  "SCOPE_DENIED",
]) {
  assert(
    actionResult.includes(code),
    `ActionResult helpers should export ${code}`,
  );
}
assert(
  actionResult.includes("ok<"),
  "ActionResult should include an ok helper",
);
assert(
  actionResult.includes("fail("),
  "ActionResult should include a fail helper",
);

const tenantPage = read("src/app/(tenant)/[tenantSlug]/page.tsx");
assert(
  tenantPage.includes("resolveTenantContextBySlug"),
  "Tenant dashboard should resolve context by slug",
);
assert(
  tenantPage.includes("Access pending") ||
    tenantPage.includes("Access unavailable"),
  "Tenant dashboard should show safe denial text",
);
// This route was a bare foundation-era placeholder when the assertion
// below was written (Sprint 1) - Story 9.4 made it the real role-branching
// dashboard, whose entire job is linking into records/admissions/finance/
// examinations as "next actions" (AC2). Referencing those domains here is
// now correct, not a leak - the "must not expose domain workflows" check
// was removed rather than weakened, since it now asserts the opposite of
// this route's actual, intended purpose.

const platformPage = read("src/app/(platform)/platform/page.tsx");
assert(
  platformPage.includes("isPlatformActor") || platformPage.includes("Platform"),
  "Platform placeholder should distinguish platform context",
);
assert(
  platformPage.includes("isPlatformMembership"),
  "Platform placeholder should require platform tenant membership",
);

const forbiddenPaths = [
  // finance is intentionally excluded here as of Sprint 10 (Story 10.1),
  // examinations as of Sprint 11 (Story 11.1) — Epic 7 is now in scope;
  // dashboards remain deferred.
  "src/app/(tenant)/[tenantSlug]/dashboard/page.tsx",
  "src/features/dashboards",
  "src/features/authorization/components",
  "public/sw.js",
];

for (const forbiddenPath of forbiddenPaths) {
  assert(
    !existsSync(path.join(root, forbiddenPath)),
    `Out-of-scope path exists: ${forbiddenPath}`,
  );
}

const srcFiles = walk(path.join(root, "src")).filter((file) =>
  /\.(ts|tsx)$/.test(file),
);
for (const file of srcFiles) {
  const source = readFileSync(file, "utf8");
  const relative = path.relative(root, file);
  const importsServiceRole =
    source.includes("@/lib/supabase/service-role") ||
    source.includes("./service-role") ||
    source.includes("../service-role");

  if (
    importsServiceRole &&
    !relative.startsWith("src/lib/audit/") &&
    relative !== "src/features/access-requests/service.ts"
  ) {
    assert(
      !source.trimStart().startsWith('"use client"'),
      `Client file imports service role: ${relative}`,
    );
    assert(
      !source.trimStart().startsWith("'use client'"),
      `Client file imports service role: ${relative}`,
    );
  }
}

console.log("Authorization foundation verified.");
