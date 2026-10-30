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

// Bug fix: a staff member with zero permissions for a given module (e.g. a
// Teacher with no Finance grant) could still see that module's tab in the
// sidebar - only module-activation was checked, not the viewer's own
// permissions. Clicking through landed on that page's own
// <TenantAccessUnavailable /> dead end. Fixed by mirroring each module
// landing page's own "holds any relevant permission" gate in the nav layer.

const navGroups = read("src/components/app-shell/tenant-nav-groups.ts");
const tenantShell = read("src/components/app-shell/tenant-shell.tsx");
const tenantSidebarNav = read(
  "src/components/app-shell/tenant-sidebar-nav.tsx",
);
const layout = read("src/app/(tenant)/[tenantSlug]/layout.tsx");

assert(
  navGroups.includes("function hasModuleEntryPermission") &&
    navGroups.includes("MODULE_ENTRY_PERMISSIONS"),
  "tenant-nav-groups.ts should define a per-module entry-permission gate",
);

assert(
  /activeModuleSlugs\.includes\(item\.moduleSlug\)\s*&&\s*\n\s*hasModuleEntryPermission\(\s*\n\s*item\.moduleSlug,\s*\n\s*permissionCodes,\s*\n\s*activeModuleSlugs,?\s*\n\s*\)/.test(
    navGroups,
  ),
  "Module nav items must be filtered by both module-activation and the viewer's own permissions (hasModuleEntryPermission now also takes activeModuleSlugs, for the admissions.exam.manage+examinations-module edge case)",
);

assert(
  /export function buildTenantNavGroups\([\s\S]*?permissionCodes: string\[\]/.test(
    navGroups,
  ),
  "buildTenantNavGroups should accept permissionCodes as a parameter",
);

// Each module's nav entry-permission list must mirror what that module's
// own landing page already checks (finance/page.tsx's deriveFinanceAccess,
// records/admissions/examinations' own page-level "any read permission"
// derivations) - not a new, independently-invented permission set.
const financeAccess = read("src/features/finance/finance-access.ts");
for (const code of [
  "finance.fees.read",
  "finance.fees.manage",
  "finance.balances.read",
  "finance.reports.read",
]) {
  assert(
    navGroups.includes(`"${code}"`),
    `Finance nav entry permissions should include ${code}`,
  );
  assert(
    financeAccess.includes(`"${code}"`),
    `Sanity check: ${code} should still be a real Finance permission code`,
  );
}

for (const code of [
  "records.student.read",
  "records.guardian.read",
  "records.staff.read",
  "membership.read",
  "records.prospect.read",
]) {
  assert(
    navGroups.includes(`"${code}"`),
    `Records nav entry permissions should include ${code}`,
  );
}

for (const code of [
  "admissions.requirements.read",
  "admissions.periods.read",
  "admissions.exam.manage",
]) {
  assert(
    navGroups.includes(`"${code}"`),
    `Admissions nav entry permissions should include ${code}`,
  );
}

for (const code of [
  "examinations.question_bank.read",
  "examinations.assessment.read",
]) {
  assert(
    navGroups.includes(`"${code}"`),
    `Examinations nav entry permissions should include ${code}`,
  );
}

// permissionCodes must actually be threaded through every layer, not just
// accepted by buildTenantNavGroups with nothing supplying it.
assert(
  tenantShell.includes("permissionCodes: string[];") &&
    tenantShell.includes(
      "buildTenantNavGroups(\n    tenantSlug,\n    activeModuleSlugs,\n    roleTemplateSlug,\n    permissionCodes,\n  );",
    ) &&
    tenantShell.includes("permissionCodes={permissionCodes}"),
  "TenantShell should accept permissionCodes and pass it to both buildTenantNavGroups and TenantSidebarNav",
);

assert(
  tenantSidebarNav.includes("permissionCodes: string[];") &&
    tenantSidebarNav.includes(
      "buildTenantNavGroups(\n    tenantSlug,\n    activeModuleSlugs,\n    roleTemplateSlug,\n    permissionCodes,\n  );",
    ),
  "TenantSidebarNav should accept permissionCodes and pass it to buildTenantNavGroups",
);

assert(
  (layout.match(/permissionCodes=\{membership\.permissionCodes\}/g) ?? [])
    .length === 3 && layout.includes("permissionCodes={[]}"),
  "All 4 TenantShell render call sites in the tenant layout should pass permissionCodes (3 from a resolved membership, 1 empty for the no-context case)",
);

// User-requested: a student sidebar item linking to the already-built
// self-service results page. A student holds no examinations.* permission
// (Story 9.5's Resolved Decision 1), so this can't be gated the same way
// as the staff-shaped MODULE_ENTRY_PERMISSIONS items above - it's a
// role-conditional core item instead, still respecting module activation.
assert(
  navGroups.includes('roleTemplateSlug === "student" &&') &&
    navGroups.includes('activeModuleSlugs.includes("examinations")') &&
    navGroups.includes("href: `/${tenantSlug}/examinations/results`,"),
  "coreItems should include a student-only 'My Results' link to the existing self-service results page, gated on the examinations module being active",
);

console.log("Tenant sidebar module-tab permission scoping verified.");
