import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = process.cwd();

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// Story 8.4 (s12-4): "Polish and brand the participant-facing exam
// experience." These routes render entirely outside TenantShell's DOM
// subtree (public, unauthenticated pages), so the inline
// style={{ color/borderColor: branding.primaryColor }} mechanism is the
// real, working way tenant branding reaches them - text-primary's
// :root-cascaded override never does (confirmed and investigated in
// s12-3's own Review Findings). This story is a visual-polish pass
// (elevation/card treatment, min-h-dvh, confirmation-screen icons) layered
// on top of that existing, correct mechanism - not a rebuild of it.

const PARTICIPANT_FILES = [
  "src/app/(public)/exam/[tenantSlug]/page.tsx",
  "src/app/(public)/exam/[tenantSlug]/[assessmentId]/page.tsx",
  "src/app/(public)/admissions-exam/[tenantSlug]/[examId]/page.tsx",
  "src/features/examinations/components/assessment-entry-form.tsx",
  "src/features/examinations/components/assessment-session-runtime.tsx",
  "src/features/admissions/components/admissions-exam-entry-form.tsx",
  "src/features/admissions/components/admissions-exam-session-runtime.tsx",
];

test("every participant-facing exam file uses min-h-dvh, not the old min-h-screen - these are exactly the pages a student might load on a phone mid-exam, where 100vh's mobile-browser-chrome jank is most likely to be noticed", () => {
  for (const file of PARTICIPANT_FILES) {
    const content = read(file);
    assert(
      !content.includes("min-h-screen"),
      `${file} should no longer use min-h-screen`,
    );
    assert(
      content.includes("min-h-dvh"),
      `${file} should use min-h-dvh in place of the old min-h-screen`,
    );
  }
});

test("the tenant-branding mechanism (inline style reads of branding.primaryColor, resolveFontStack) is untouched - this story is a visual-polish pass layered on top of it, not a rebuild", () => {
  const brandingConsumers = [
    "src/app/(public)/exam/[tenantSlug]/page.tsx",
    "src/features/examinations/components/assessment-entry-form.tsx",
    "src/features/examinations/components/assessment-session-runtime.tsx",
    "src/features/admissions/components/admissions-exam-entry-form.tsx",
    "src/features/admissions/components/admissions-exam-session-runtime.tsx",
  ];
  for (const file of brandingConsumers) {
    const content = read(file);
    assert(
      content.includes("branding.primaryColor"),
      `${file} must still read branding.primaryColor`,
    );
    assert(
      content.includes("resolveFontStack"),
      `${file} must still call resolveFontStack - the tenant font mechanism is unchanged`,
    );
  }
});

test("exam/[tenantSlug]/page.tsx's eyebrow label is migrated to text-primary, closing a gap s12-3's Task 1 sweep missed (that story was scoped to staff-facing pages only, so this public participant-facing file was correctly out of scope then)", () => {
  const content = read("src/app/(public)/exam/[tenantSlug]/page.tsx");
  assert(
    !content.includes("text-[#6D28D9]"),
    "should no longer hardcode the old Examinations module-purple hex",
  );
  const eyebrowCount = (
    content.match(
      // The redesign dropped uppercase labels (sentence case only); the
      // label still takes the tenant's primary color.
      /text-sm font-semibold tracking-normal text-primary/g,
    ) ?? []
  ).length;
  assert.equal(
    eyebrowCount,
    2,
    "both the unauthenticated and authenticated landing views' eyebrow labels should use text-primary, matching every sibling entry form",
  );
});

test("primary panels across the entry/landing/runtime surfaces get the same bg-card/shadow-sm elevation treatment already established by auth-shell.tsx's polished pre-auth card pattern", () => {
  const expectations = [
    {
      file: "src/app/(public)/exam/[tenantSlug]/page.tsx",
      minOccurrences: 3,
    },
    {
      file: "src/features/examinations/components/assessment-entry-form.tsx",
      minOccurrences: 2,
    },
    {
      file: "src/features/admissions/components/admissions-exam-entry-form.tsx",
      minOccurrences: 1,
    },
    {
      file: "src/features/examinations/components/assessment-session-runtime.tsx",
      minOccurrences: 3,
    },
    {
      file: "src/features/admissions/components/admissions-exam-session-runtime.tsx",
      minOccurrences: 3,
    },
  ];
  for (const { file, minOccurrences } of expectations) {
    const content = read(file);
    const shadowCount = (content.match(/shadow-sm/g) ?? []).length;
    assert(
      shadowCount >= minOccurrences,
      `${file} should apply shadow-sm to at least ${minOccurrences} panel(s) - found ${shadowCount}`,
    );
  }
});

test("the submitted and expired terminal screens (AC2) get a visual success/neutral affordance (CheckCircle2 / Clock), not just plain text, in both the Examinations and Admissions runtime", () => {
  for (const file of [
    "src/features/examinations/components/assessment-session-runtime.tsx",
    "src/features/admissions/components/admissions-exam-session-runtime.tsx",
  ]) {
    const content = read(file);
    assert(
      content.includes("CheckCircle2") && content.includes("Clock"),
      `${file} should import CheckCircle2 and Clock from lucide-react`,
    );
    assert(
      content.includes("<CheckCircle2"),
      `${file}'s submitted state should render a CheckCircle2 icon`,
    );
    assert(
      content.includes("<Clock"),
      `${file}'s expired state should render a Clock icon`,
    );
  }
});

test("the exam-taking state machine (autosave/resync/heartbeat/auto-submit) is untouched - every one of these was a previously-shipped bug fix, and this story is styling-only (Resolved Decision 3)", () => {
  for (const file of [
    "src/features/examinations/components/assessment-session-runtime.tsx",
    "src/features/admissions/components/admissions-exam-session-runtime.tsx",
  ]) {
    const content = read(file);
    for (const token of [
      "RESYNC_INTERVAL_MS",
      "HEARTBEAT_INTERVAL_MS",
      "AUTOSAVE_DEBOUNCE_MS",
      "hasAutoSubmittedRef",
      "flushPendingSave",
      "resyncFailureNotifiedRef",
    ]) {
      assert(content.includes(token), `${file} must still contain ${token}`);
    }
  }
});

test("the one-generic-404 pattern on both public entry routes is preserved - this story does not add more granular error states", () => {
  for (const file of [
    "src/app/(public)/exam/[tenantSlug]/[assessmentId]/page.tsx",
    "src/app/(public)/admissions-exam/[tenantSlug]/[examId]/page.tsx",
  ]) {
    const content = read(file);
    assert(content.includes("notFound()"), `${file} must call notFound()`);
  }
});

// Follow-up (same story session): user asked for an explicit light/dark
// mode switcher on these public pages, and separately reported the
// Admissions public portal (a different, older page family, not covered
// by the ACs above) wasn't reflecting tenant branding at all.

test("a ThemeToggle is rendered on every participant-facing exam entry/landing surface and on the exam-taking runtime's own header", () => {
  const filesExpectingImport = [
    "src/app/(public)/exam/[tenantSlug]/page.tsx",
    "src/features/examinations/components/assessment-entry-form.tsx",
    "src/features/examinations/components/assessment-session-runtime.tsx",
    "src/features/admissions/components/admissions-exam-entry-form.tsx",
    "src/features/admissions/components/admissions-exam-session-runtime.tsx",
  ];
  for (const file of filesExpectingImport) {
    const content = read(file);
    assert(
      content.includes('from "@/components/theme-toggle"'),
      `${file} should import ThemeToggle`,
    );
    assert(
      content.includes("<ThemeToggle"),
      `${file} should render <ThemeToggle />`,
    );
  }
});

test("the exam-taking runtime's SessionShell only floats its own toggle when the caller has no header of its own (showFloatingToggle=false on the main in-progress view, which places ThemeToggle inline in its header instead)", () => {
  for (const file of [
    "src/features/examinations/components/assessment-session-runtime.tsx",
    "src/features/admissions/components/admissions-exam-session-runtime.tsx",
  ]) {
    const content = read(file);
    assert(
      content.includes("showFloatingToggle={false}"),
      `${file}'s main runtime view should opt out of SessionShell's floating toggle`,
    );
    assert(
      content.includes("showFloatingToggle = true"),
      `${file}'s SessionShell should default showFloatingToggle to true for the header-less terminal states`,
    );
  }
});

test("the Admissions public portal pages (a different, older page family from the exam entry pages above) now actually apply tenant branding: primaryColor on the eyebrow label, the tenant logo, and a ThemeToggle", () => {
  for (const file of [
    "src/app/(public)/admissions/[tenantSlug]/page.tsx",
    "src/app/(public)/admissions/[tenantSlug]/[periodSlug]/page.tsx",
  ]) {
    const content = read(file);
    assert(
      !content.includes("text-[#B45309]"),
      `${file}'s eyebrow label should no longer hardcode the old Admissions module-amber hex with no primaryColor override`,
    );
    assert(
      content.includes("text-primary") &&
        content.includes(
          "style={primaryColor ? { color: primaryColor } : undefined}",
        ),
      `${file}'s eyebrow label should read tenant primaryColor, matching every exam entry page's established pattern`,
    );
    assert(
      content.includes("tenant.branding.logoUrl"),
      `${file} should render the tenant's logo - it never did before this fix`,
    );
    assert(
      content.includes('from "@/components/theme-toggle"') &&
        content.includes("<ThemeToggle"),
      `${file} should render a ThemeToggle`,
    );
  }
});

test("public-portal-queries.ts resolves a signed logoUrl for the Admissions portal, matching the Examinations/Admissions-exam public entry queries' identical, already-working pattern - the raw logoPath was never actually renderable (the storage bucket has no anon RLS policy)", () => {
  const content = read("src/features/admissions/public-portal-queries.ts");
  assert(
    !content.includes("logoPath: string | null"),
    "PublicAdmissionsBranding should no longer expose the unusable raw logoPath",
  );
  assert(
    content.includes("logoUrl: string | null"),
    "PublicAdmissionsBranding should expose a resolved logoUrl instead",
  );
  assert(
    content.includes("createSignedUrl") && content.includes("school-branding"),
    "the branding resolver should sign the logo from the school-branding bucket",
  );
  assert(
    content.includes("await resolveBranding(supabase"),
    "both public portal resolvers should await the async branding resolver",
  );
});

test("code review fix: resolveBranding isolates its own createSignedUrl call in a try/catch, so a Storage exception degrades to a missing logo (logoUrl: null) instead of escalating through resolvePublicAdmissionsPortal/resolvePublicAdmissionPeriodPortal's outer try/catch and failing the ENTIRE portal page over a logo that simply couldn't be signed", () => {
  const content = read("src/features/admissions/public-portal-queries.ts");
  const start = content.indexOf("async function resolveBranding(");
  assert(start !== -1, "resolveBranding must exist");
  const end = content.indexOf(
    "export async function getPublicAdmissionPeriodRequirements",
    start,
  );
  assert(end !== -1);
  const body = content.slice(start, end);

  assert(
    body.includes("try {") && body.includes("} catch (error) {"),
    "resolveBranding's logo-signing call must be wrapped in its own try/catch, not left to the caller's broad wrapper",
  );
  assert(
    body.includes("logoUrl = null;"),
    "the catch branch must degrade to logoUrl: null, not rethrow or leave logoUrl unset",
  );
  assert(
    body.includes("console.error"),
    "a signing failure (returned error or thrown exception) should be logged, not silently swallowed",
  );
});
