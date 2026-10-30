import { readFileSync } from "node:fs";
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

// Live user report (2026-09-05): a custom role holding only custom_role.
// manage never saw "Permissions" in the sidebar, even though the page
// itself would have let them in for that one feature. Root cause: the
// whole "Configuration" nav group (Settings/Academic Structure/Branding/
// Permissions) and the "Audits" item were gated as a single unit behind
// bare isAdmin (role-slug) - the same class of bug already fixed for
// Operations items (Records/Finance/etc, via MODULE_ENTRY_PERMISSIONS) but
// never extended here. A second, independent bug: permissions/page.tsx's
// own top-level canRead gate blocked the ENTIRE page - including the
// separately-gated custom-role section - before canProposeCustomRole was
// ever even reached.

const navSource = read("src/components/app-shell/tenant-nav-groups.ts");
const permissionsPageSource = read(
  "src/app/(tenant)/[tenantSlug]/permissions/page.tsx",
);

// Settings' own page (settings/page.tsx) gates on a literal
// `roleTemplateSlug !== "school_administrator"` check, not permission
// codes - mirrored exactly (narrower than isAdmin), not widened, since an
// ict_administrator/platform_super_admin previously saw this nav entry
// (isAdmin included them) but the page always turned them away.
assert(
  /roleTemplateSlug === "school_administrator"\s*\n\s*\?\s*\[\s*\{\s*\n?\s*label:\s*"Settings"/.test(
    navSource,
  ),
  "Settings nav entry is gated on the literal school_administrator role slug, matching settings/page.tsx's own narrower gate - not the broader isAdmin set",
);

assert(
  /isAdmin\s*\|\|\s*\n?\s*permissionCodes\.some\(\s*\(code\)\s*=>\s*\n?\s*\[\s*"academic_structure\.read",\s*"academic_structure\.manage",?\s*\]\.includes\(\s*\n?\s*code,?\s*\n?\s*\),?\s*\n?\s*\)/.test(
    navSource,
  ),
  "Academic Structure nav entry is additionally shown for academic_structure.read/.manage, matching academic-structure/page.tsx's own gate",
);

assert(
  /isAdmin\s*\|\|\s*permissionCodes\.includes\(\s*"tenant_branding\.manage"\s*\)/.test(
    navSource,
  ),
  "Branding nav entry is additionally shown for tenant_branding.manage, matching branding/page.tsx's own gate",
);

assert(
  /isAdmin\s*\|\|\s*\n?\s*permissionCodes\.some\(\s*\(code\)\s*=>\s*\n?\s*\[\s*\n?\s*"role_template_permission\.read",\s*\n?\s*"role_template_permission\.manage",?\s*\n?\s*\]\.includes\(\s*\n?\s*code,?\s*\n?\s*\),?\s*\n?\s*\)\s*\|\|\s*\n?\s*\(activeModuleSlugs\.includes\(\s*"custom_role_templates"\s*\)\s*&&\s*\n?\s*permissionCodes\.includes\(\s*"custom_role\.manage"\s*\)\)/.test(
    navSource,
  ),
  "Permissions nav entry mirrors permissions/page.tsx's OWN two independent gates (role_template_permission.read/.manage OR custom_role_templates+custom_role.manage), not just isAdmin",
);

assert(
  /isAdmin\s*\|\|\s*permissionCodes\.includes\(\s*"audit\.read"\s*\)/.test(
    navSource,
  ),
  "Audits nav entry is additionally shown for audit.read, matching audits/page.tsx's own gate",
);

// The Configuration group must render whenever ANY of its (now
// individually-gated) items passed, not only when isAdmin is also true -
// otherwise a non-admin custom role with a real config permission would
// pass the item's own gate above but still never see the group at all.
assert(
  /if\s*\(configItems\.length > 0\)\s*\{\s*\n?\s*groups\.push\(\{\s*label:\s*"Configuration"/.test(
    navSource,
  ) && !/if\s*\(isAdmin\s*&&\s*configItems\.length > 0\)/.test(navSource),
  "the Configuration group is pushed whenever configItems is non-empty, not gated a second time on isAdmin",
);

// permissions/page.tsx: canRead and canProposeCustomRole are independent -
// only block the whole page when BOTH are false.
assert(
  /if\s*\(!canRead\s*&&\s*!canProposeCustomRole\)\s*\{\s*\n?\s*return\s*<TenantAccessUnavailable\s*\/>;/.test(
    permissionsPageSource,
  ),
  "permissions/page.tsx only returns TenantAccessUnavailable when NEITHER canRead NOR canProposeCustomRole passes",
);

assert(
  !/if\s*\(!canRead\)\s*\{\s*\n?\s*return\s*<TenantAccessUnavailable\s*\/>;/.test(
    permissionsPageSource,
  ),
  "the old, too-narrow `if (!canRead) return TenantAccessUnavailable` must not have been reintroduced",
);

assert(
  /const groups = canRead\s*\n?\s*\?\s*await getRoleTemplatePermissionMatrix\(tenantId\)\s*\n?\s*:\s*null/.test(
    permissionsPageSource,
  ) && /const standardRolesSection = groups \?/.test(permissionsPageSource),
  "the standard-role matrix is only computed/rendered when canRead actually passes, not unconditionally",
);

assert(
  /standardRolesSection && customRoleSection \?/.test(permissionsPageSource) &&
    /standardRolesSection \?\? customRoleSection/.test(permissionsPageSource),
  "the page renders whichever section(s) the viewer actually has access to - tabs when both, just one section when only one passes",
);

// Follow-up fix (2026-09-05): admissions.exam.manage alone was enough for
// hasModuleEntryPermission to show "Admissions" in the sidebar, but
// admissions/page.tsx's own canManageExams additionally requires the
// examinations module active (entrance exams are gated as an
// admissions-owned concept requiring BOTH modules, 000091) - a role with
// only that permission, in a tenant with examinations inactive, saw a
// working-looking nav entry the page's own gate would have rejected.
assert(
  /function hasModuleEntryPermission\(\s*\n?\s*moduleSlug: string,\s*\n?\s*permissionCodes: string\[\],\s*\n?\s*activeModuleSlugs: string\[\],?\s*\n?\s*\)/.test(
    navSource,
  ),
  "hasModuleEntryPermission now also takes activeModuleSlugs, so it can apply a per-code extra requirement",
);

const hasModuleEntryPermissionBody = navSource.slice(
  navSource.indexOf("function hasModuleEntryPermission"),
  navSource.indexOf("export function buildTenantNavGroups"),
);

assert(
  /if\s*\(code === "admissions\.exam\.manage"\)\s*\{\s*\n?\s*return activeModuleSlugs\.includes\(\s*"examinations"\s*\);/.test(
    hasModuleEntryPermissionBody,
  ),
  "admissions.exam.manage only counts toward the Admissions nav entry when the examinations module is also active, matching admissions/page.tsx's own canManageExams",
);

assert(
  /hasModuleEntryPermission\(\s*\n?\s*item\.moduleSlug,\s*\n?\s*permissionCodes,\s*\n?\s*activeModuleSlugs,?\s*\n?\s*\)/.test(
    navSource,
  ),
  "the moduleItems filter passes activeModuleSlugs through to hasModuleEntryPermission",
);

console.log("Nav/page permission gating parity verified.");
