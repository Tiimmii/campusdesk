import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// Story 8.3 (s12-3): every authenticated, tenant-scoped staff page used a
// hardcoded per-module hex color (teal for Records/School Configuration,
// amber for Admissions/Finance, purple for Examinations) for its heading
// eyebrow label - completely bypassing both the design-token system
// (Story 8.1) and tenant branding (Story 8.2). Confirmed directly with the
// user: this module color-coding is replaced by text-primary everywhere,
// so a tenant's chosen brand color reaches page content, not just shell
// chrome. --chart-1..5 stays reserved for literal chart/graph
// visualizations and is deliberately untouched by this migration.

const IN_SCOPE_FILES = [
  "src/app/(tenant)/[tenantSlug]/records/page.tsx",
  "src/app/(tenant)/[tenantSlug]/records/students/page.tsx",
  "src/app/(tenant)/[tenantSlug]/records/prospects/page.tsx",
  "src/app/(tenant)/[tenantSlug]/records/guardians/page.tsx",
  "src/app/(tenant)/[tenantSlug]/records/staff/page.tsx",
  "src/app/(tenant)/[tenantSlug]/branding/page.tsx",
  "src/app/(tenant)/[tenantSlug]/academic-structure/page.tsx",
  "src/app/(tenant)/[tenantSlug]/permissions/page.tsx",
  "src/features/branding/components/branding-form.tsx",
  "src/features/tenants/institution-profile-form.tsx",
  "src/features/tenants/account-expectations-form.tsx",
  "src/features/tenants/school-tenant-settings.tsx",
  "src/app/(tenant)/[tenantSlug]/admissions/requirements/page.tsx",
  "src/app/(tenant)/[tenantSlug]/admissions/exam-packages/page.tsx",
  "src/app/(tenant)/[tenantSlug]/admissions/exam-packages/[packageId]/results/page.tsx",
  "src/app/(tenant)/[tenantSlug]/admissions/applications/page.tsx",
  "src/app/(tenant)/[tenantSlug]/admissions/exams/page.tsx",
  "src/app/(tenant)/[tenantSlug]/admissions/exams/[examId]/grading/page.tsx",
  "src/app/(tenant)/[tenantSlug]/admissions/exams/[examId]/grading/[sessionId]/page.tsx",
  "src/features/admissions/components/admission-periods-workspace.tsx",
  "src/features/admissions/components/admissions-exam-entry-form.tsx",
  "src/app/(tenant)/[tenantSlug]/finance/page.tsx",
  "src/features/finance/components/balances-workspace.tsx",
  "src/features/finance/components/finance-workspace.tsx",
  "src/app/(tenant)/[tenantSlug]/examinations/page.tsx",
  "src/app/(tenant)/[tenantSlug]/examinations/assessments/page.tsx",
  "src/app/(tenant)/[tenantSlug]/examinations/assessments/[assessmentId]/grading/page.tsx",
  "src/app/(tenant)/[tenantSlug]/examinations/assessments/[assessmentId]/grading/[sessionId]/page.tsx",
  "src/app/(tenant)/[tenantSlug]/examinations/assessments/[assessmentId]/questions/page.tsx",
  "src/app/(tenant)/[tenantSlug]/examinations/results/page.tsx",
  "src/app/(tenant)/[tenantSlug]/examinations/results/[assessmentId]/page.tsx",
  "src/app/(tenant)/[tenantSlug]/examinations/question-banks/page.tsx",
  "src/app/(tenant)/[tenantSlug]/examinations/performance/page.tsx",
  "src/features/examinations/components/assessment-entry-form.tsx",
];

const MIGRATED_HEX_VALUES = ["#0F766E", "#B45309", "#6D28D9"];

test("none of the 34 in-scope module pages/forms reference the old hardcoded module-eyebrow hex values (#0F766E teal, #B45309 amber, #6D28D9 purple) anymore", () => {
  for (const file of IN_SCOPE_FILES) {
    const content = read(file);
    for (const hex of MIGRATED_HEX_VALUES) {
      // Code review fix: hex.replace("#", "#") was a no-op leftover -
      // none of MIGRATED_HEX_VALUES' characters (#, digits, A-F) are regex
      // metacharacters, so no escaping was ever needed here.
      assert.doesNotMatch(
        content,
        new RegExp(`\\[${hex}\\]`),
        `${file} still references the hardcoded ${hex} - should be text-primary`,
      );
    }
  }
});

test("every in-scope file that previously had an eyebrow label now uses text-primary for it", () => {
  let filesWithTextPrimary = 0;
  for (const file of IN_SCOPE_FILES) {
    const content = read(file);
    if (/text-primary/.test(content)) {
      filesWithTextPrimary += 1;
    }
  }
  // All 34 in-scope files had the eyebrow pattern (confirmed via the audit
  // that produced this file list) - every one should now reference
  // text-primary at least once.
  assert.equal(filesWithTextPrimary, IN_SCOPE_FILES.length);
});

test("--chart-1..5 domain-color tokens are not referenced by any in-scope file - they stay reserved for literal chart/graph visualizations, not page headings (Resolved Decision 1)", () => {
  for (const file of IN_SCOPE_FILES) {
    const content = read(file);
    assert.doesNotMatch(
      content,
      /chart-[1-5]/,
      `${file} should not reference --chart-N tokens`,
    );
  }
});

// s12-6 (Story 8.6) later fixed the Platform-side instances of this exact same
// bug class (platform-access-request-detail.tsx, platform-tenant-detail.tsx,
// provisioning-form.tsx, plus src/app/(platform)/platform/access-requests/page.tsx
// and the shared src/components/app/loading-states.tsx, none of which were
// in s12-3's tenant-scoped audit) - text-primary there resolves to the
// default CampusDesk teal since PlatformShell never overrides --primary, which
// is "Platform's own platform identity" per that story's AC1, not a tenant
// leak. Only the genuinely pre-auth, unauthenticated auth-shell.tsx remains
// out of scope here.
const OUT_OF_SCOPE_FILES_KEEP_HEX = {
  "src/features/auth/components/auth-shell.tsx": "#D97706",
};

// The redesign moved auth-shell.tsx from its hardcoded amber to the
// CampusDesk identity tokens (paper/ink/field). What this guarded still
// holds: a pre-auth page never reads the tenant-overridable primary token.
test("pre-auth pages are explicitly untouched - no tenant context exists there (Resolved Decision 3)", () => {
  for (const file of Object.keys(OUT_OF_SCOPE_FILES_KEEP_HEX)) {
    const content = read(file);
    assert.doesNotMatch(
      content,
      /\b(text|bg|border|ring)-primary\b/,
      `${file} must not use the tenant-overridable primary token - no tenant context exists before sign-in`,
    );
  }
});

test("public-admissions-form.tsx is untouched - it already has its own separately-established tenant-branding mechanism from earlier work this session (Resolved Decision 3)", () => {
  const content = read(
    "src/features/admissions/components/public-admissions-form.tsx",
  );
  assert.doesNotMatch(content, /text-primary/);
});
