import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// Story 9.2 (s13-2): build authenticated app shell and tenant orientation.
// A dedicated research pass found most of AC1-AC3 already true after Epic 8
// (s12-1..s12-6) - TenantContextBand, module-availability-driven nav, the
// profile menu, and the loading/denied/suspended/archived states all
// already existed and worked. This story is scoped to exactly 5 real gaps:
// scope display, an Platform context band, a tablet collapsed-nav breakpoint,
// and top-bar search/support affordances - see the tests below.

test("summarizeMembershipScope and formatRoleSlug live in one shared module, not duplicated per consumer", () => {
  const content = read("src/lib/tenant/context-band-format.ts");
  assert.match(content, /export function summarizeMembershipScope/);
  assert.match(content, /export function formatRoleSlug/);
  assert.match(content, /"Unrestricted"/);
});

test("staff-records-table.tsx imports summarizeMembershipScope from the shared module instead of a private scopeSummary copy", () => {
  const content = read(
    "src/features/records/components/staff-records-table.tsx",
  );
  assert.match(
    content,
    /import \{ summarizeMembershipScope \} from "@\/lib\/tenant\/context-band-format"/,
  );
  assert.doesNotMatch(content, /function scopeSummary\(/);
  assert.match(content, /summarizeMembershipScope\(row\.scope\)/);
});

test("tenant-context-band.tsx imports formatRoleSlug from the shared module instead of a private copy, and renders scope conditionally (not when Unrestricted)", () => {
  const content = read("src/components/app-shell/tenant-context-band.tsx");
  assert.match(
    content,
    /import \{\s*formatRoleSlug,\s*summarizeMembershipScope,?\s*\} from "@\/lib\/tenant\/context-band-format"/,
  );
  assert.doesNotMatch(content, /function formatRoleSlug\(/);
  assert.match(content, /scope: Record<string, unknown>/);
  assert.match(content, /scopeSummary !== "Unrestricted"/);
});

test("TenantShell threads a required scope prop through to TenantContextBand (no default that could mask a forgotten call site)", () => {
  const content = read("src/components/app-shell/tenant-shell.tsx");
  assert.match(content, /scope: Record<string, unknown>;/);
  assert.doesNotMatch(content, /scope: Record<string, unknown> = \{\}/);
  assert.match(content, /<TenantContextBand[\s\S]*?scope=\{scope\}/);
});

test("every TenantShell call site in the tenant layout passes scope explicitly (denied branch gets {}, real-membership branches get membership.scope)", () => {
  const content = read("src/app/(tenant)/[tenantSlug]/layout.tsx");
  const callSites = content.match(/<TenantShell\s/g) ?? [];
  const scopeProps =
    content.match(/scope=\{(?:\{\}|membership\.scope)\}/g) ?? [];
  assert.equal(
    callSites.length,
    scopeProps.length,
    "every <TenantShell> call site must pass an explicit scope prop",
  );
  assert.match(content, /scope=\{\{\}\}/);
  assert.match(content, /scope=\{membership\.scope\}/);
});

test("PlatformShell gets a real PlatformContextBand fed by a resolved platformRoleSlug, not a hardcoded static string", () => {
  const content = read("src/components/app-shell/platform-shell.tsx");
  assert.match(content, /function PlatformContextBand/);
  assert.match(content, /platformRoleSlug: string \| null/);
  assert.doesNotMatch(
    content,
    /contextSlot=\{\s*<p[^>]*>\s*Platform\s*<\/p>\s*\}/,
  );
  assert.match(
    content,
    /contextSlot=\{<PlatformContextBand platformRoleSlug=\{platformRoleSlug\} \/>\}/,
  );
});

// Review fix: platformRoleSlug was declared `platformRoleSlug?: string | null`
// on PlatformShellProps and defaulted to `= null` on destructure - the exact
// "defaulted prop masks a forgotten call site" anti-pattern this story's own
// Dev Notes explicitly warn against for this prop (mirroring TenantShell's
// required `scope`). The prior version of this test never actually caught
// it, because it matched PlatformContextBand's own (always-required) inner
// prop type by coincidence, not PlatformShellProps itself.
test("platformRoleSlug is a required prop on PlatformShellProps (no `?:`, no `= null` default) - every PlatformShell call site must choose explicitly", () => {
  const content = read("src/components/app-shell/platform-shell.tsx");
  assert.match(content, /^  platformRoleSlug: string \| null;$/m);
  assert.doesNotMatch(content, /platformRoleSlug\?: string \| null/);
  assert.doesNotMatch(content, /platformRoleSlug = null,/);
});

test("the Platform layout resolves the actor's matched platform membership (not just a boolean), threads its roleTemplateSlug to PlatformShell, and passes platformRoleSlug explicitly at every call site (including the 2 non-happy-path branches)", () => {
  const content = read("src/app/(platform)/platform/layout.tsx");
  assert.match(
    content,
    /actor\.memberships\.find\(isPlatformMembership\)/,
  );
  assert.match(
    content,
    /platformRoleSlug=\{platformMembership\.roleTemplateSlug/,
  );
  const shellCallSites = content.match(/<PlatformShell[\s>]/g) ?? [];
  const platformRoleSlugProps = content.match(/platformRoleSlug=\{/g) ?? [];
  assert.equal(
    shellCallSites.length,
    platformRoleSlugProps.length,
    "every <PlatformShell> call site must pass platformRoleSlug explicitly",
  );
});

test("both shells' desktop <aside> use a tablet-collapsed icon-rail breakpoint (md: narrow, lg: full), not a binary hidden/lg:flex split", () => {
  for (const path of [
    "src/components/app-shell/tenant-shell.tsx",
    "src/components/app-shell/platform-shell.tsx",
  ]) {
    const content = read(path);
    assert.match(
      content,
      /hidden md:flex md:flex-col md:w-\[68px\] lg:w-\[280px\] md:shrink-0/,
      `${path} must use the md/lg tri-state sidebar width`,
    );
    assert.doesNotMatch(
      content,
      /hidden lg:flex lg:flex-col lg:w-\[280px\] lg:shrink-0/,
      `${path} must not still use the old binary lg-only sidebar class`,
    );
  }
});

test("both sidebar nav renderers hide item label text below lg (icon-only at the collapsed md width) and add a native title attribute for accessibility", () => {
  for (const path of [
    "src/components/app-shell/tenant-sidebar-nav.tsx",
    "src/components/app-shell/platform-sidebar-nav.tsx",
  ]) {
    const content = read(path);
    assert.match(
      content,
      /<span className="hidden lg:inline">\{item\.label\}<\/span>/,
      `${path} must wrap item.label in a hidden-below-lg span`,
    );
    assert.match(
      content,
      /title=\{item\.label\}/,
      `${path} must set a native title attribute for the collapsed rail`,
    );
    // Review fix: the visible label text is removed from the a11y tree
    // below lg (display:none via `hidden`) - a hover-only `title` isn't
    // reliably announced by screen readers, so an explicit aria-label
    // ensures the link always has a real accessible name.
    assert.match(
      content,
      /aria-label=\{item\.label\}/,
      `${path} must set aria-label so the collapsed rail's icon-only links keep an accessible name`,
    );
  }
});

test("the mobile hamburger only shows below md now (tablet gets the persistent collapsed rail instead of the sheet)", () => {
  const content = read("src/components/app-shell/shell-top-bar.tsx");
  assert.match(content, /className="md:hidden shrink-0"/);
  assert.doesNotMatch(content, /className="lg:hidden shrink-0"/);
});

test("no new Tooltip dependency was added for the collapsed rail's labels (Resolved Decision 6) - native title attribute only", () => {
  const packageJson = read("package.json");
  assert.doesNotMatch(packageJson, /@radix-ui\/react-tooltip/);
  assert.doesNotMatch(packageJson, /"cmdk"/);
});

test("NavSearchDialog filters the already-computed nav groups (mobileNavGroups), not a new data-fetching call - it's a nav-jump palette, not a data search", () => {
  const content = read("src/components/app-shell/nav-search-dialog.tsx");
  assert.match(content, /groups\.flatMap\(\(group\) => group\.items\)/);
  assert.doesNotMatch(content, /\.from\(/);
  assert.doesNotMatch(content, /\.rpc\(/);
  assert.doesNotMatch(content, /fetch\(/);
});

// Review fix (confirmed independently by Blind Hunter x2 and Edge Case
// Hunter): each result was a <Link href={item.href}> whose onClick ALSO
// called router.push(item.href) - Link's own navigation and the manual push
// both fired for the same href on every click.
test("NavSearchDialog result links only close the dialog on click - they no longer also call router.push (double-navigation bug)", () => {
  const content = read("src/components/app-shell/nav-search-dialog.tsx");
  assert.doesNotMatch(content, /onClick=\{\(\) => goTo\(item\.href\)\}/);
  assert.match(content, /onClick=\{close\}/);
});

test("NavSearchDialog's Cmd/Ctrl+K listener ignores keystrokes while focus is in another text field, ignores held-key repeats, and Enter selects the top result", () => {
  const content = read("src/components/app-shell/nav-search-dialog.tsx");
  assert.match(content, /if \(event\.repeat\) return;/);
  assert.match(content, /target\.isContentEditable/);
  assert.match(content, /onInputKeyDown/);
  assert.match(content, /event\.key === "Enter" && results\[0\]/);
});

test("NavSearchDialog dedupes nav items by href before rendering, so a href appearing in two groups can't produce a duplicate React key/row", () => {
  const content = read("src/components/app-shell/nav-search-dialog.tsx");
  assert.match(content, /seen\.has\(item\.href\)/);
});

test("ShellTopBar wires the search dialog to the existing mobileNavGroups prop (no new nav-item data source) and adds a support mailto link", () => {
  const content = read("src/components/app-shell/shell-top-bar.tsx");
  assert.match(content, /<NavSearchDialog groups=\{mobileNavGroups\} \/>/);
  assert.match(content, /mailto:hello@campusdesk\.example/);
  assert.doesNotMatch(content, /mailto:(?!hello@campusdesk\.example)/);
});

test("both shells' <main> (and their loading-skeleton placeholders) have min-h-0 alongside flex-1 overflow-y-auto - live-caught bug: without it, a tall page's content grows <main> past the h-dvh row's height, and the outer document scrolls past the shell instead of just <main>'s own overflow", () => {
  for (const path of [
    "src/components/app-shell/tenant-shell.tsx",
    "src/components/app-shell/platform-shell.tsx",
    "src/app/(tenant)/[tenantSlug]/layout.tsx",
    "src/app/(platform)/platform/layout.tsx",
  ]) {
    const content = read(path);
    assert.match(
      content,
      /<main className="flex-1 min-h-0 overflow-y-auto"/,
      `${path} must have min-h-0 on its <main>`,
    );
  }
});

test("app-wide gate: package.json gained no new dependencies from this story", () => {
  const packageJson = JSON.parse(read("package.json"));
  const allDeps = {
    ...(packageJson.dependencies ?? {}),
    ...(packageJson.devDependencies ?? {}),
  };
  assert(
    !("cmdk" in allDeps) && !("@radix-ui/react-tooltip" in allDeps),
    "this story must not introduce a command-palette or tooltip library",
  );
});
