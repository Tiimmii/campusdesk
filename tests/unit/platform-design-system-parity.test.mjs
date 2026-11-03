import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// Story 8.6 (s12-6): Platform's own eyebrow labels used the same hardcoded
// #D97706 (amber) hex color s12-3 already found and fixed on the tenant
// side - never swept there because s12-3's scope was the 5 tenant-facing
// modules, not Platform. text-primary resolves to the default CampusDesk teal
// on every Platform page (PlatformShell never overrides --primary - that override
// is TenantShell-only), which is "Platform's own platform identity" per this
// story's AC1, not a tenant leak.

const FIXED_EYEBROW_FILES = [
  "src/app/(platform)/platform/access-requests/page.tsx",
  "src/features/access-requests/platform-access-request-detail.tsx",
  "src/features/tenants/platform-tenant-detail.tsx",
  "src/features/access-requests/provisioning-form.tsx",
  "src/components/app/loading-states.tsx",
];

test("no in-scope Platform file references the old hardcoded #D97706 eyebrow color anymore", () => {
  for (const file of FIXED_EYEBROW_FILES) {
    const content = read(file);
    assert.doesNotMatch(
      content,
      /\[#D97706\]/,
      `${file} still references the hardcoded #D97706 - should be text-primary`,
    );
  }
});

test("every fixed file now uses text-primary for its eyebrow label", () => {
  for (const file of FIXED_EYEBROW_FILES) {
    const content = read(file);
    assert.match(
      content,
      /text-primary/,
      `${file} should reference text-primary for its eyebrow label`,
    );
  }
});

test("provisioning-form.tsx's #0F766E branding-accent-color default value is untouched - it is form data (a new tenant's initial branding color), not page styling", () => {
  const content = read("src/features/access-requests/provisioning-form.tsx");
  assert.match(
    content,
    /defaultValue="#0F766E"/,
    "provisioning-form.tsx should still default brandingAccentColor to #0F766E",
  );
});

test("public, unauthenticated request-access-form.tsx is untouched - out of scope, not an Platform platform-dashboard surface", () => {
  const content = read("src/features/access-requests/request-access-form.tsx");
  assert.match(
    content,
    /#15803D/,
    "request-access-form.tsx should keep its own public-page success colors",
  );
});

test("PlatformAccessRequestTable imports the exact same shared table primitives as a tenant-side table (not a forked implementation)", () => {
  const platformTable = read(
    "src/features/access-requests/platform-access-request-table.tsx",
  );
  const tenantTable = read(
    "src/features/records/components/student-records-table.tsx",
  );
  const sharedImportSources = [
    '"@/components/admin/admin-table"',
    '"@/components/admin/admin-table-empty-state"',
    '"@/components/admin/admin-table-pagination"',
    '"@/components/admin/admin-table-toolbar"',
    '"@/components/ui/table"',
  ];
  for (const source of sharedImportSources) {
    assert.ok(
      platformTable.includes(source),
      `PlatformAccessRequestTable should import from ${source}`,
    );
    assert.ok(
      tenantTable.includes(source),
      `student-records-table.tsx should import from ${source}`,
    );
  }
});

test("ShellTopBar renders ThemeToggle unconditionally, so both TenantShell and PlatformShell get theme switching (AC2)", () => {
  const content = read("src/components/app-shell/shell-top-bar.tsx");
  assert.match(content, /<ThemeToggle \/>/);
});

test("PlatformShell and its sidebar/logo use no hardcoded hex colors", () => {
  for (const file of [
    "src/components/app-shell/platform-shell.tsx",
    "src/components/app-shell/platform-sidebar-nav.tsx",
  ]) {
    const content = read(file);
    assert.doesNotMatch(
      content,
      /#[0-9A-Fa-f]{6}/,
      `${file} should not reference any hardcoded hex color`,
    );
  }
});
