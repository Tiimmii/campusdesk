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

test("the school menu (tenant-top-nav.tsx) imports formatRoleSlug/summarizeMembershipScope from the shared module and shows scope only when it is not Unrestricted", () => {
  const content = read("src/components/app-shell/tenant-top-nav.tsx");
  assert.match(
    content,
    /import \{\s*formatRoleSlug,\s*summarizeMembershipScope,?\s*\} from "@\/lib\/tenant\/context-band-format"/,
  );
  assert.doesNotMatch(content, /function formatRoleSlug\(/);
  assert.match(content, /scope: Record<string, unknown>/);
  assert.match(content, /scopeSummary !== "Unrestricted"/);
});

test("TenantShell threads a required scope prop through to the school menu (no default that could mask a forgotten call site)", () => {
  const content = read("src/components/app-shell/tenant-shell.tsx");
  assert.match(content, /scope: Record<string, unknown>;/);
  assert.doesNotMatch(content, /scope: Record<string, unknown> = \{\}/);
  assert.match(content, /<TenantTopNav[\s\S]*?scope=\{scope\}/);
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
    /contextSlot=\{\s*<PlatformContextBand platformRoleSlug=\{platformRoleSlug\} \/>\s*\}/,
  );
});

test("platformRoleSlug is a required prop on PlatformShellProps (no `?:`, no `= null` default) - every PlatformShell call site must choose explicitly", () => {
  const content = read("src/components/app-shell/platform-shell.tsx");
  assert.match(content, /^  platformRoleSlug: string \| null;$/m);
  assert.doesNotMatch(content, /platformRoleSlug\?: string \| null/);
  assert.doesNotMatch(content, /platformRoleSlug = null,/);
});

test("the Platform layout resolves the actor's matched platform membership (not just a boolean), threads its roleTemplateSlug to PlatformShell, and passes platformRoleSlug explicitly at every call site (including the 2 non-happy-path branches)", () => {
  const content = read("src/app/(platform)/platform/layout.tsx");
  assert.match(content, /actor\.memberships\.find\(isPlatformMembership\)/);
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

// Rework phase 1: the tenant shell dropped its sidebar for a top bar; only
// the Platform shell keeps the md icon-rail / lg full sidebar.
test("the Platform shell's <aside> keeps the tablet icon-rail breakpoint; the tenant shell has no sidebar", () => {
  const platform = read("src/components/app-shell/platform-shell.tsx");
  assert.match(
    platform,
    /hidden md:flex md:flex-col md:w-\[68px\] lg:w-\[264px\] md:shrink-0/,
  );
  const tenant = read("src/components/app-shell/tenant-shell.tsx");
  assert.doesNotMatch(tenant, /<aside/);
  assert.match(tenant, /leadingSlot=\{\s*<TenantTopNav/);
});

test("the Platform sidebar hides item labels below lg and keeps title + aria-label for the icon-only rail", () => {
  const content = read("src/components/app-shell/platform-sidebar-nav.tsx");
  assert.match(
    content,
    /<span className="hidden lg:inline">\{item\.label\}<\/span>/,
  );
  assert.match(content, /title=\{item\.label\}/);
  assert.match(content, /aria-label=\{item\.label\}/);
});

test("the drawer button shows below md for Platform (rail from md) and below lg for a school (section links from lg)", () => {
  const content = read("src/components/app-shell/shell-top-bar.tsx");
  assert.match(content, /drawerBelow === "lg" \? "lg:hidden" : "md:hidden"/);
  assert.match(content, /drawerBelow = "md"/);
  assert.match(
    read("src/components/app-shell/tenant-shell.tsx"),
    /drawerBelow="lg"/,
  );
});

test("no Tooltip dependency was added for the Platform rail's labels (Resolved Decision 6) - native title attribute only", () => {
  const packageJson = read("package.json");
  assert.doesNotMatch(packageJson, /@radix-ui\/react-tooltip/);
});

// Rework phase 1: the page-jump dialog became a command palette (cmdk). Pages
// still come only from the permitted nav groups; people come from one
// server action that runs as the viewer.
test("CommandPalette lists pages from the already-computed nav groups and finds people only through searchPeople", () => {
  const content = read("src/components/app-shell/command-palette.tsx");
  assert.match(content, /groups\.flatMap\(/);
  assert.match(content, /searchPeople\(tenantSlug, query\)/);
  assert.doesNotMatch(content, /\.from\(/);
  assert.doesNotMatch(content, /\.rpc\(/);
  assert.doesNotMatch(content, /fetch\(/);
});

test("CommandPalette navigates once per selection (router.push in onSelect, no competing Link click)", () => {
  const content = read("src/components/app-shell/command-palette.tsx");
  assert.match(content, /onSelect=\{\(\) => go\(item\.href\)\}/);
  assert.doesNotMatch(content, /<Link/);
});

test("CommandPalette's Cmd/Ctrl+K listener ignores held-key repeats and keystrokes in other text fields, and drops stale people results", () => {
  const content = read("src/components/app-shell/command-palette.tsx");
  assert.match(content, /if \(event\.repeat\) return;/);
  assert.match(content, /target\.isContentEditable/);
  assert.match(content, /if \(!cancelled\) setPeople\(hits\)/);
});

test("CommandPalette dedupes nav items by href before rendering", () => {
  const content = read("src/components/app-shell/command-palette.tsx");
  assert.match(content, /seen\.has\(item\.href\)/);
});

test("ShellTopBar wires the palette to the existing mobileNavGroups prop and keeps the support mailto link", () => {
  const content = read("src/components/app-shell/shell-top-bar.tsx");
  assert.match(content, /<CommandPalette\s+groups=\{mobileNavGroups\}/);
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

test("app-wide gate: cmdk is the only palette dependency and no tooltip library was added", () => {
  const packageJson = JSON.parse(read("package.json"));
  const allDeps = {
    ...(packageJson.dependencies ?? {}),
    ...(packageJson.devDependencies ?? {}),
  };
  assert.ok("cmdk" in allDeps, "the command palette is built on cmdk");
  assert.ok(!("@radix-ui/react-tooltip" in allDeps));
  assert.ok(!("kbar" in allDeps));
});
