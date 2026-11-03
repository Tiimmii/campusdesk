import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// Story 9.3 (s13-3): build role-based dashboard framework. Explicitly a
// FRAMEWORK story, not a content story - the next two stories (9.4, 9.5)
// implement real dashboard content using whatever this story builds. A
// research pass found no existing dashboard content anywhere, but two
// independent bespoke "dashboards" (Finance, Examinations) already use the
// same metric-card idiom without a scope/freshness/action slot - this
// story extracts that idiom into a shared, reusable primitive without
// touching either existing feature or any real page.

test("DashboardCard exists with the 4 AC1 slots (title/value required, scope/freshness/action optional) plus moduleStateNotice and isLoading", () => {
  const content = read("src/components/dashboard/dashboard-card.tsx");
  assert.match(content, /export function DashboardCard/);
  assert.match(content, /title: React\.ReactNode;/);
  assert.match(content, /value: React\.ReactNode;/);
  assert.match(content, /scope\?: React\.ReactNode;/);
  assert.match(content, /freshness\?: React\.ReactNode;/);
  assert.match(content, /action\?: DashboardCardAction;/);
  assert.match(content, /moduleStateNotice\?: React\.ReactNode;/);
  assert.match(content, /isLoading\?: boolean;/);
});

test("DashboardCardAction mirrors AdminRowAction's field names (label, href, available, disabledReason) - same hide-vs-explain mechanism, not a new one", () => {
  const content = read("src/components/dashboard/dashboard-card.tsx");
  assert.match(content, /export type DashboardCardAction = \{/);
  assert.match(content, /label: string;/);
  assert.match(content, /href: string;/);
  assert.match(content, /available\?: boolean;/);
  assert.match(content, /disabledReason\?: string;/);
});

test("DashboardCardActionSlot hides the action entirely when available is false, and renders it disabled-with-reason when disabledReason is set, using a real disabled <button> (not a bare span - a span carries no interactive semantics for assistive tech)", () => {
  const content = read("src/components/dashboard/dashboard-card.tsx");
  assert.match(content, /if \(action\.available === false\) \{\s*return null;/);
  assert.match(content, /if \(action\.disabledReason\) \{/);
  assert.match(content, /aria-describedby=\{reasonId\}/);
  assert.match(content, /<button[\s\S]*?disabled/);
  assert.doesNotMatch(content, /<span[\s\S]*?aria-disabled="true"/);
});

test("scope/freshness/moduleStateNotice render on a != null check, not a truthy check - a valid ReactNode value of 0 or empty string must still render", () => {
  const content = read("src/components/dashboard/dashboard-card.tsx");
  assert.match(content, /\{scope != null \?/);
  assert.match(content, /\{freshness != null \?/);
  assert.match(content, /\{moduleStateNotice != null \?/);
});

test("DashboardCard's underlying content is inert while isLoading, so the action link can't be focused/activated through the overlay", () => {
  const content = read("src/components/dashboard/dashboard-card.tsx");
  assert.match(content, /inert=\{isLoading\}/);
});

test('DashboardCard has no unnecessary "use client" directive - nothing in it needs client-side interactivity, and marking it client-only would bloat the bundle for every consumer', () => {
  const content = read("src/components/dashboard/dashboard-card.tsx");
  assert.doesNotMatch(content, /^"use client";/);
});

test("the Card wrapper does not use overflow-hidden - it was clipping the action link's keyboard focus ring near the card's bottom edge", () => {
  const content = read("src/components/dashboard/dashboard-card.tsx");
  assert.doesNotMatch(content, /overflow-hidden/);
});

test("moduleStateNotice is a plain optional prop with zero internal role/module logic - the framework never references ADMIN_ROLE_SLUGS, activeModuleSlugs, or any role slug itself", () => {
  const content = read("src/components/dashboard/dashboard-card.tsx");
  assert.doesNotMatch(content, /ADMIN_ROLE_SLUGS/);
  assert.doesNotMatch(content, /activeModuleSlugs/);
  assert.doesNotMatch(
    content,
    /school_administrator|ict_administrator|platform_super_admin/,
  );
});

test("DashboardCard's isLoading overlay reuses AdminTableLoadingOverlay's exact established shape (absolute inset-0, bg-background/70, backdrop-blur, Spinner) over a relative, fixed-min-height container", () => {
  const content = read("src/components/dashboard/dashboard-card.tsx");
  // The redesign restyled the card (top rule, no box) but it stays a
  // relative container so the overlay can cover it.
  assert.match(
    content,
    /className=\{cn\(\s*"relative[^"]*",\s*className,?\s*\)\}/,
  );
  assert.match(content, /min-h-\[104px\]/);
  assert.match(
    content,
    /absolute inset-0 z-10 flex items-center justify-center bg-background\/70 text-sm font-medium text-muted-foreground backdrop-blur-\[1px\]/,
  );
  assert.match(content, /<Spinner label="Loading updated dashboard data" \/>/);
});

test("DashboardCard's metric value has a motion-reduce guard, matching Skeleton's established per-component reduced-motion Tailwind-variant convention", () => {
  const content = read("src/components/dashboard/dashboard-card.tsx");
  assert.match(content, /motion-reduce:transition-none/);
});

test("DashboardCardGrid is a thin grid wrapper matching the established sm:grid-cols-2 lg:grid-cols-3 convention, not a new layout system", () => {
  const content = read("src/components/dashboard/dashboard-card-grid.tsx");
  assert.match(content, /export function DashboardCardGrid/);
  assert.match(content, /grid gap-4 sm:grid-cols-2 lg:grid-cols-3/);
});

test("formatRelativeFreshness uses Intl.RelativeTimeFormat (native), not a new date library dependency", () => {
  const content = read("src/components/dashboard/dashboard-freshness.ts");
  assert.match(content, /export function formatRelativeFreshness/);
  assert.match(content, /new Intl\.RelativeTimeFormat/);

  const packageJson = JSON.parse(read("package.json"));
  const allDeps = {
    ...(packageJson.dependencies ?? {}),
    ...(packageJson.devDependencies ?? {}),
  };
  assert(!("date-fns" in allDeps), "must not add a date-formatting library");
});

// Review fix (confirmed independently by 2 review layers): an unparseable
// date used to produce NaN, which fell through every threshold check and
// crashed (or rendered "NaN seconds ago") at formatter.format(NaN, ...).
test("formatRelativeFreshness guards against an invalid/unparseable date instead of letting NaN reach Intl.RelativeTimeFormat.format, and accepts a number (epoch ms) alongside Date/string", () => {
  const content = read("src/components/dashboard/dashboard-freshness.ts");
  assert.match(content, /Number\.isNaN\(target\.getTime\(\)\)/);
  assert.match(content, /date: Date \| string \| number/);
});

// This test used to enforce Story 9.3's Resolved Decision 1 (that story
// shipped no real dashboard content, leaving both root routes untouched).
// That was true and verified at the time - Story 9.4 is exactly the story
// that was always meant to touch these files (it's the first real
// consumer of this framework), so the assertion is now obsolete by design
// rather than a regression. Removed rather than weakened - a point-in-time
// historical check, not a living guardrail, once its target story shipped.

test("FinanceDashboard and ExaminationsDashboard were not refactored onto DashboardCard (Resolved Decision 9 - real regression risk, not requested by any AC)", () => {
  const finance = read("src/features/finance/components/finance-dashboard.tsx");
  const examinations = read(
    "src/features/examinations/components/examinations-dashboard.tsx",
  );
  assert.doesNotMatch(
    finance,
    /from "@\/components\/dashboard\/dashboard-card"/,
  );
  assert.doesNotMatch(
    examinations,
    /from "@\/components\/dashboard\/dashboard-card"/,
  );
});
