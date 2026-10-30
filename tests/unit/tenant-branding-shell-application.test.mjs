import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// Story 8.2: applies tenant branding (logo, primary color, font family)
// throughout the authenticated tenant dashboard shell, on top of Story
// 8.1's --primary CSS-variable cascade mechanism. highlightColor/
// notificationColor are deliberately out of scope (stay page-content
// concerns) - see Resolved Decisions 1/2. accentColor was originally
// scoped out too, but s12-3 revised that: branding-form.tsx's own
// long-standing BrandingPreview widget has always used accentColor as the
// sidebar/top-bar background fill ("Nav background" in its own
// confirm-dialog label) - primaryColor was never meant to carry that role
// alone. Applied via inline style, never through Story 8.1's neutral
// --accent CSS token, so the two still never collide.

// ---------------------------------------------------------------------------
// Task 1: hex<->HSL conversion - real executed unit tests, not just static
// guardrails, since this is pure deterministic logic worth actually running.
// ---------------------------------------------------------------------------

test("contrast.ts exports hexToRgb (previously private) for reuse by hex-to-hsl.ts", async () => {
  const { hexToRgb } = await import("../../src/lib/theme/contrast.ts");
  assert.deepEqual(hexToRgb("#0F766E"), [15, 118, 110]);
});

test("hexToHsl converts known hex values to the exact HSL triples already verified and used in globals.css (Story 8.1)", async () => {
  const { hexToHsl } = await import("../../src/lib/theme/hex-to-hsl.ts");
  // These three exact strings are already load-bearing values in
  // globals.css - if this conversion ever drifts, tenant branding and the
  // base design system would compute different HSL for the same hex.
  assert.equal(hexToHsl("#0F766E"), "175 77% 26%");
  assert.equal(hexToHsl("#D97706"), "32 95% 44%");
  assert.equal(hexToHsl("#5EEAD4"), "171 77% 64%");
});

test("deriveDarkModeHsl boosts lightness (keeping hue/saturation) for a hex that fails AA against the dark background, and leaves an already-light hex alone", async () => {
  const { deriveDarkModeHsl } =
    await import("../../src/lib/theme/hex-to-hsl.ts");
  const { meetsWcagAA } = await import("../../src/lib/theme/contrast.ts");

  // #0F766E only reaches ~3.6:1 against the dark-mode background (below
  // AA) - deriveDarkModeHsl must return something that actually passes.
  const darkOriginal = "175 77% 26%";
  const derived = deriveDarkModeHsl("#0F766E");
  assert.notEqual(
    derived,
    darkOriginal,
    "a hex that fails AA in dark mode must be adjusted, not passed through unchanged",
  );
  const [h, s] = derived.split(" ");
  assert.equal(h, "175", "hue must be preserved");
  assert.equal(s, "77%", "saturation must be preserved");
  const l = Number(derived.split(" ")[2].replace("%", ""));
  assert(l > 26, "lightness must increase from the original 26%");
  assert(l <= 85, "lightness must never exceed the 85% cap");

  // Reconstruct a hex from the derived HSL and confirm it actually passes
  // AA against the same dark background deriveDarkModeHsl targets - not
  // just "some lightness increase", but a verified-legible result.
  // (Uses the same hslToHex math as the implementation, duplicated here
  // deliberately so this test doesn't just re-run the implementation's
  // own internal check against itself.)
  function hslToHexForTest(hStr, sStr, lStr) {
    const hh = Number(hStr);
    const ss = Number(sStr.replace("%", "")) / 100;
    const ll = Number(lStr.replace("%", "")) / 100;
    const c = (1 - Math.abs(2 * ll - 1)) * ss;
    const hp = hh / 60;
    const x = c * (1 - Math.abs((hp % 2) - 1));
    let [r, g, b] = [0, 0, 0];
    if (hp >= 0 && hp < 1) [r, g, b] = [c, x, 0];
    else if (hp >= 1 && hp < 2) [r, g, b] = [x, c, 0];
    else if (hp >= 2 && hp < 3) [r, g, b] = [0, c, x];
    else if (hp >= 3 && hp < 4) [r, g, b] = [0, x, c];
    else if (hp >= 4 && hp < 5) [r, g, b] = [x, 0, c];
    else if (hp >= 5 && hp < 6) [r, g, b] = [c, 0, x];
    const m = ll - c / 2;
    const toHex = (v) =>
      Math.round((v + m) * 255)
        .toString(16)
        .padStart(2, "0");
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }
  const [dh, ds, dl] = derived.split(" ");
  const reconstructedHex = hslToHexForTest(dh, ds, dl);
  assert(
    meetsWcagAA(reconstructedHex, "#0A0A0A"),
    "the derived dark-mode color must actually pass WCAG AA against the dark background",
  );

  // #5EEAD4 (already CampusDesk's own dark-mode primary, 171 77% 64%)
  // already passes comfortably - must not be needlessly altered.
  assert.equal(deriveDarkModeHsl("#5EEAD4"), "171 77% 64%");
});

// ---------------------------------------------------------------------------
// Task 2: layout.tsx fetches branding and threads it into TenantShell -
// static guardrails (mirrors the pattern established by
// design-system-foundation.test.mjs for this codebase's shell files).
// ---------------------------------------------------------------------------

test("tenant layout.tsx fetches branding via getCurrentTenantBranding and passes logoUrl/primaryColorHex/fontFamily to every TenantShell render (including the not-ok/suspended/archived branches)", () => {
  const content = read("src/app/(tenant)/[tenantSlug]/layout.tsx");
  assert.match(
    content,
    /import\s*\{\s*getCurrentTenantBranding\s*\}\s*from\s*"@\/features\/branding\/queries"/,
  );
  assert.match(content, /getCurrentTenantBranding\(tenant\.id\)/);

  // Every <TenantShell ...> call site must pass all three props. The
  // not-ok branch has no tenant.id to fetch branding for, so it legitimately
  // passes the null literals instead of the fetched variables (Resolved
  // Decision 4) - the other 3 branches (suspended/archived/active) must all
  // use the fetched variables.
  const tenantShellCallCount = (content.match(/<TenantShell\b/g) ?? []).length;
  const logoUrlVarPropCount = (content.match(/logoUrl=\{logoUrl\}/g) ?? [])
    .length;
  const primaryColorVarPropCount = (
    content.match(/primaryColorHex=\{primaryColorHex\}/g) ?? []
  ).length;
  const fontFamilyVarPropCount = (
    content.match(/fontFamily=\{fontFamily\}/g) ?? []
  ).length;
  assert.equal(
    tenantShellCallCount,
    4,
    "expected 4 TenantShell render sites (not-ok, suspended, archived, active)",
  );
  assert.equal(
    logoUrlVarPropCount,
    3,
    "suspended/archived/active branches must pass the fetched logoUrl variable",
  );
  assert.equal(
    primaryColorVarPropCount,
    3,
    "suspended/archived/active branches must pass the fetched primaryColorHex variable",
  );
  assert.equal(
    fontFamilyVarPropCount,
    3,
    "suspended/archived/active branches must pass the fetched fontFamily variable",
  );
  assert.match(
    content,
    /logoUrl=\{null\}[\s\S]{0,80}primaryColorHex=\{null\}[\s\S]{0,80}fontFamily=\{null\}/,
    "the not-ok branch (no tenant.id available) must pass explicit null literals, not the fetched variables",
  );

  // A branding fetch failure must never block the dashboard from
  // rendering (Resolved Decision 4's "never block on a broken logo").
  assert.match(content, /catch\s*\(error\)\s*\{/);
});

// ---------------------------------------------------------------------------
// Task 3: tenant-shell.tsx applies branding (primary override, font, logo).
// ---------------------------------------------------------------------------

test("tenant-shell.tsx accepts logoUrl/primaryColorHex/fontFamily props and renders a conditional <style> override scoped to :root / .dark (document-wide, so portalled UI outside the shell's own DOM subtree - toasts, dropdowns, the top loader - also picks it up)", () => {
  const content = read("src/components/app-shell/tenant-shell.tsx");

  assert.match(content, /logoUrl:\s*string \| null/);
  assert.match(content, /primaryColorHex:\s*string \| null/);
  assert.match(content, /fontFamily:\s*string \| null/);

  assert.match(content, /from\s*"@\/lib\/theme\/hex-to-hsl\.ts"/);
  assert.match(content, /\bderiveDarkModeHsl\b/);
  assert.match(content, /\bhexToHsl\b/);
  assert.match(
    content,
    /import\s*\{\s*resolveFontStack\s*\}\s*from\s*"@\/features\/branding\/font-stacks"/,
  );

  // Code review fix: h-dvh, not h-screen (100vh) - dvh accounts for mobile
  // browser chrome hide/show without a layout jank, same sidebar-scroll bug
  // class as the earlier min-h-screen -> h-screen fix, taken one step
  // further.
  assert.match(content, /className="flex h-dvh bg-background"/);
  assert.match(
    content,
    /:root\s*\{\s*--primary:\s*\$\{hexToHsl\(primaryHex\)\}/,
  );
  assert.match(
    content,
    /\.dark\s*\{\s*--primary:\s*\$\{deriveDarkModeHsl\(primaryHex\)\}/,
  );

  // Must be conditional, not unconditionally rendered - AC4's
  // default-token fallback requires the style block to render nothing at
  // all when the tenant has no configured color/font.
  assert.match(content, /\{primaryHex \|\| fontStack \? \(/);

  // Code review fix: fontFamily now also reaches portalled UI (Radix
  // dialogs/dropdowns, toasts) via the same :root override mechanism as
  // --primary, instead of only an inline style on this component's own div
  // (which never reached anything portalled to <body>).
  assert.match(content, /:root\s*\{\s*--font-sans:\s*\$\{fontStack\}/);

  // Code review fix: primaryColorHex/accentColorHex are validated with
  // isValidHex before being fed to hexToHsl/deriveDarkModeHsl/
  // pickAccessibleTextColor - a malformed DB value must degrade to "not
  // configured" (AC4), not silently corrupt --primary sitewide.
  assert.match(
    content,
    /import\s*\{\s*isValidHex\s*\}\s*from\s*"@\/lib\/theme\/contrast"/,
  );
  assert.match(content, /primaryColorHex\s*&&\s*isValidHex\(primaryColorHex\)/);
  assert.match(content, /accentColorHex\s*&&\s*isValidHex\(accentColorHex\)/);
});

test("tenant-shell.tsx's TenantLogo renders the tenant's logo image when logoUrl is set, and falls back to a getInitials(tenantName) badge when it is null or the image fails to load (s12-3: replaced the hardcoded 'AS' placeholder so an unbranded school is still visually distinguishable from another; code review fix: broken/expired signed URLs degrade to the initials badge instead of a broken-image icon)", () => {
  const content = read("src/components/app-shell/tenant-shell.tsx");
  assert.match(content, /logoUrl && !logoFailed \? \(/);
  assert.match(content, /<img[\s\S]*?src=\{logoUrl\}/);
  assert.match(content, /onError=\{\(\) => setLogoFailed\(true\)\}/);
  assert.match(content, /\{getInitials\(tenantName\)\}/);
  assert.match(
    content,
    /import\s*\{\s*getInitials\s*\}\s*from\s*"@\/lib\/utils"/,
  );
});

test("tenant-shell.tsx never references --success/--warning/--info/--accent (the neutral Story 8.1 UI-chrome token) or the branding-record's highlightColor/notificationColor fields - accentColor is now in scope (s12-3: fills the sidebar background, applied via inline style, never through the --accent CSS token, so the two never collide)", () => {
  const content = read("src/components/app-shell/tenant-shell.tsx");
  assert.doesNotMatch(content, /--success/);
  assert.doesNotMatch(content, /--warning/);
  assert.doesNotMatch(content, /--info/);
  assert.doesNotMatch(content, /--accent\b/);
  assert.doesNotMatch(content, /highlightColor/);
  assert.doesNotMatch(content, /notificationColor/);
  assert.match(content, /accentColorHex/);
});

test("layout.tsx fetches and threads accentColorHex (s12-3) but still never references the out-of-scope highlightColor/notificationColor fields", () => {
  const content = read("src/app/(tenant)/[tenantSlug]/layout.tsx");
  assert.match(content, /accentColorHex/);
  assert.match(content, /branding\.accentColor/);
  assert.doesNotMatch(content, /highlightColor/);
  assert.doesNotMatch(content, /notificationColor/);
});

test("layout.tsx only requests the branding font stylesheet (GOOGLE_FONTS_HREF) when fontFamily is actually configured, not unconditionally", () => {
  const content = read("src/app/(tenant)/[tenantSlug]/layout.tsx");
  assert.match(content, /const brandingFontLink = fontFamily \? \(/);
  assert.match(
    content,
    /<link href=\{GOOGLE_FONTS_HREF\} rel="stylesheet" \/>/,
  );
});

test("platform-shell.tsx remains untouched by TENANT branding (Resolved Decision 10, still true) - s12-6 follow-on added a separate PERSONAL (per-user) color preference instead, sourced from the caller's own user_profiles row, not a tenant's branding config or query", () => {
  const content = read("src/components/app-shell/platform-shell.tsx");
  assert.doesNotMatch(content, /primaryColorHex/);
  assert.doesNotMatch(content, /logoUrl/);
  assert.doesNotMatch(content, /getCurrentTenantBranding/);
  assert.doesNotMatch(content, /\btenantSlug\b/);
});

// ---------------------------------------------------------------------------
// Post-ship correction: the --primary override must reach portalled UI
// (toasts, dropdowns, the top loader) that renders outside TenantShell's own
// DOM subtree - not just descendants of the shell's root div. Confirmed via
// live testing that a tenant's chosen color wasn't reaching the Next.js top
// loading bar; root cause was scoping the override to a .tenant-shell-root
// class instead of :root/.dark.
// ---------------------------------------------------------------------------

test("tenant-shell.tsx no longer applies a .tenant-shell-root scoping class or selector - the --primary override must be document-wide (:root/.dark), not subtree-scoped", () => {
  const content = read("src/components/app-shell/tenant-shell.tsx");
  assert.doesNotMatch(content, /className="tenant-shell-root/);
  assert.doesNotMatch(content, /\.tenant-shell-root\s*\{/);
  assert.doesNotMatch(content, /\.dark \.tenant-shell-root/);
});

test("themed-top-loader.tsx reads --primary's live computed value via getComputedStyle instead of only ever picking from the static CAMPUSDESK_TOKENS map, so it automatically reflects a tenant's --primary override with zero tenant-specific code in this file", () => {
  const content = read("src/components/themed-top-loader.tsx");
  assert.match(content, /getComputedStyle\(document\.documentElement\)/);
  assert.match(content, /getPropertyValue\("--primary"\)/);
  assert.match(content, /`hsl\(\$\{primaryHsl\}\)`/);
  // Still falls back to the static CampusDesk tokens if the computed value
  // is ever empty (defensive) - not deleted, just no longer the primary
  // source of truth.
  assert.match(content, /CAMPUSDESK_TOKENS\.PRIMARY_TEAL_DARK/);
  assert.match(content, /CAMPUSDESK_TOKENS\.PRIMARY_TEAL\b/);
});

test("themed-top-loader.tsx (s12-3 race-condition fix) uses a MutationObserver, not just a single mount-time read, so it catches TenantShell's tenant-color <style> tag landing after this component's own earlier mount (TenantShell streams in behind a Suspense boundary; ThemedTopLoader mounts immediately at the root layout)", () => {
  const content = read("src/components/themed-top-loader.tsx");
  assert.match(content, /new MutationObserver\(\(\) => \{/);
  assert.match(content, /childList:\s*true/);
  assert.match(content, /subtree:\s*true/);
});

test("themed-top-loader.tsx's MutationObserver never disconnects for value-change reasons - three prior 'fixes' each reintroduced a variant of the same race/staleness bug: attempt 1 disconnected on the first-ever DOM mutation (not reliably the tenant-color <style> tag landing), attempt 2 used a fixed timeout (too short under real async latency), and attempt 3 disconnected once the computed value changed once - which broke every SUBSEQUENT transition (e.g. navigating from a branded tenant back to the unbranded landing/sign-in page later in the same session), since ThemedTopLoader never unmounts across client-side navigation and can transition color more than once per session", () => {
  const content = read("src/components/themed-top-loader.tsx");
  // The observer callback must not disconnect on a value change - only
  // debounce and recompute, indefinitely, so it keeps catching every
  // future transition (tenant -> default, default -> a different tenant,
  // etc.), not just the first one.
  const observerCallbackBody = content.slice(
    content.indexOf("new MutationObserver"),
    content.indexOf("observer.observe"),
  );
  assert(
    !observerCallbackBody.includes("observer.disconnect()"),
    "the observer callback itself must never disconnect - only the effect's cleanup function (on unmount) may call observer.disconnect()",
  );
  assert.match(content, /RECOMPUTE_DEBOUNCE_MS/);
  assert.match(
    content,
    /setTimeout\(\s*\(\)\s*=>\s*\{\s*setColor\(computeColor\(\)\)/,
  );
  // Cleanup (only on this root-level component's own unmount, which in
  // practice means "end of session") still disconnects - this is not the
  // same bug as before, since it only ever fires once, on real unmount.
  const cleanupBody = content.slice(content.lastIndexOf("return () => {"));
  assert.match(cleanupBody, /observer\.disconnect\(\)/);
});

// ---------------------------------------------------------------------------
// s12-3: accentColor fills the sidebar/mobile-drawer background - the tenant
// branding config page's own long-standing BrandingPreview widget has
// always used accentColor for this purpose (its confirm dialog literally
// labels it "Nav background"), not primaryColor. Revises s12-2's original
// Resolved Decision 1 (which incorrectly scoped accentColor out entirely).
// ---------------------------------------------------------------------------

test("pickAccessibleTextColor (hex-to-hsl.ts) returns whichever of white or near-black has higher contrast against an arbitrary background hex", async () => {
  const { pickAccessibleTextColor } =
    await import("../../src/lib/theme/hex-to-hsl.ts");
  // Royal Blue (#1D4ED8, the exact hex used in this session's live bug
  // report) is dark enough that white text must win.
  assert.equal(pickAccessibleTextColor("#1D4ED8"), "#FFFFFF");
  // A light, near-white background must get the near-black text instead.
  assert.equal(pickAccessibleTextColor("#F5F5F4"), "#111827");
});

test("tenant-shell.tsx fills the sidebar with a validated accentHex and threads a computed accentTextHex into TenantLogo/TenantSidebarNav/ShellTopBar's mobile-nav props", () => {
  const content = read("src/components/app-shell/tenant-shell.tsx");
  assert.match(content, /accentColorHex:\s*string \| null/);
  assert.match(
    content,
    /accentHex\s*\?\s*\{ backgroundColor: accentHex, borderColor: "transparent" \}\s*:\s*undefined/,
  );
  assert.match(
    content,
    /accentTextHex = accentHex \? pickAccessibleTextColor\(accentHex\) : null/,
  );
  assert.match(content, /<TenantLogo[\s\S]*?accentTextHex=\{accentTextHex\}/);
  assert.match(
    content,
    /<TenantSidebarNav[\s\S]*?accentTextHex=\{accentTextHex\}/,
  );
  assert.match(content, /mobileNavAccentColorHex=\{accentHex\}/);
  assert.match(content, /mobileNavAccentTextHex=\{accentTextHex\}/);
  // Code review fix: showBadge is an explicit opt-in (see the
  // mobile-nav-sheet.tsx test below) - only TenantShell passes it, so
  // PlatformShell's mobile drawer doesn't unexpectedly grow a badge.
  assert.match(content, /mobileNavShowBadge\b/);
});

test("tenant-sidebar-nav.tsx and mobile-nav-sheet.tsx both accept an optional accentTextHex prop and fall back to text-muted-foreground styling when it is null (AC4 - unbranded tenants keep the plain default sidebar)", () => {
  const sidebarNav = read("src/components/app-shell/tenant-sidebar-nav.tsx");
  const mobileNav = read("src/components/app-shell/mobile-nav-sheet.tsx");
  for (const content of [sidebarNav, mobileNav]) {
    assert.match(content, /accentTextHex/);
    assert.match(content, /text-muted-foreground/);
  }
});

test("platform-shell.tsx never receives a TENANT-sourced accentColorHex prop (that exact prop name/shape is TenantShell-only) - s12-6 follow-on's personalAccentColorHex/mobileNavAccentColorHex are distinct, differently-cased prop names sourced from the caller's own profile, not tenant branding", () => {
  const content = read("src/components/app-shell/platform-shell.tsx");
  assert.doesNotMatch(content, /accentColorHex/);
});

// ---------------------------------------------------------------------------
// Code review fix: MobileNavSheet's logo/initials badge was rendered
// unconditionally, so PlatformShell (which is shared with TenantShell via
// ShellTopBar/MobileNavSheet, and never passed a logoUrl) silently grew a
// new "AP" (getInitials("Platform")) badge in its own mobile drawer -
// a real regression against Resolved Decision 10 ("nothing in this story
// touches any Platform file"). showBadge is an explicit, default-false opt-in
// specifically so Platform's mobile drawer is unaffected.
// ---------------------------------------------------------------------------

test("mobile-nav-sheet.tsx's logo/initials badge is gated behind an explicit showBadge prop (default false), not inferred from logoUrl alone", () => {
  const content = read("src/components/app-shell/mobile-nav-sheet.tsx");
  assert.match(content, /showBadge\?:\s*boolean/);
  assert.match(content, /showBadge = false/);
  assert.match(content, /\{showBadge \? \(/);
});

test("shell-top-bar.tsx's mobileNavShowBadge defaults to false and only TenantShell opts in - PlatformShell never sets it, so its mobile drawer keeps the pre-s12-3 no-badge look", () => {
  const shellTopBar = read("src/components/app-shell/shell-top-bar.tsx");
  assert.match(shellTopBar, /mobileNavShowBadge\?:\s*boolean/);
  assert.match(shellTopBar, /mobileNavShowBadge = false/);
  assert.match(shellTopBar, /showBadge=\{mobileNavShowBadge\}/);

  const tenantShell = read("src/components/app-shell/tenant-shell.tsx");
  assert.match(tenantShell, /mobileNavShowBadge\b/);

  const platformShell = read("src/components/app-shell/platform-shell.tsx");
  assert.doesNotMatch(platformShell, /mobileNavShowBadge/);
});

test("mobile-nav-sheet.tsx's and tenant-shell.tsx's logo <img> tags fall back to the initials badge on a load error (broken/expired signed URL), not a permanently broken-image icon", () => {
  const mobileNav = read("src/components/app-shell/mobile-nav-sheet.tsx");
  assert.match(mobileNav, /onError=\{\(\) => setLogoFailed\(true\)\}/);
  assert.match(mobileNav, /logoUrl && !logoFailed \? \(/);

  const brandingForm = read(
    "src/features/branding/components/branding-form.tsx",
  );
  assert.match(
    brandingForm,
    /onError=\{\(\) => setCurrentLogoFailed\(true\)\}/,
  );
});

test("getInitials (lib/utils.ts) is code-point aware (Array.from), not plain string/UTF-16 indexing, so a name starting with an emoji or other surrogate-pair character doesn't get split in half", () => {
  const content = read("src/lib/utils.ts");
  assert.match(content, /Array\.from\(word\)/);
  assert.match(content, /Array\.from\(words\[0\]\)/);
});
