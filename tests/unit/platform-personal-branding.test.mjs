import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// Story 8.6 follow-on (user-requested mid-review, 2026-08-10): Platform has no
// tenant to brand (Story 8.6's own AC1 explicitly excludes tenant branding
// from Platform), so its dashboard chrome always looked flatter than a branded
// tenant's - reported live as "the dashboard is just white all over for the
// platform guys". Fix: a PERSONAL (per-user, not per-tenant) color preference,
// mirroring TenantShell's exact primary/accent mechanism but sourced from
// the caller's own user_profiles row (000098_platform_personal_branding.sql).

test("000098 migration adds platform_primary_color_hex/platform_accent_color_hex to user_profiles with format CHECK constraints, no new RLS (existing self-scoped policies are row-level)", () => {
  const content = read(
    "supabase/migrations/000098_platform_personal_branding.sql",
  );
  assert.match(content, /add column platform_primary_color_hex text/);
  assert.match(content, /add column platform_accent_color_hex text/);
  assert.match(
    content,
    /platform_primary_color_hex ~ '\^#\[0-9A-Fa-f\]\{6\}\$'/,
  );
  assert.match(
    content,
    /platform_accent_color_hex ~ '\^#\[0-9A-Fa-f\]\{6\}\$'/,
  );
  assert.doesNotMatch(content, /create policy/);
});

test("current-profile.ts selects and resolves platformPrimaryColorHex/platformAccentColorHex for both disabled-profile and resolved profile shapes", () => {
  const content = read("src/lib/auth/current-profile.ts");
  assert.match(
    content,
    /platform_primary_color_hex, platform_accent_color_hex/,
  );
  assert.match(
    content,
    /platformPrimaryColorHex: profile\.platform_primary_color_hex as string \| null/,
  );
  assert.match(
    content,
    /platformAccentColorHex: profile\.platform_accent_color_hex as string \| null/,
  );
});

test("platform layout.tsx threads personalPrimaryColorHex/personalAccentColorHex from the resolved actor's profile into PlatformShell at both call sites", () => {
  const content = read("src/app/(platform)/platform/layout.tsx");
  const primaryMatches = content.match(
    /personalPrimaryColorHex=\{\s*actor\.profile\?\.platformPrimaryColorHex \?\? null\s*\}/g,
  );
  const accentMatches = content.match(
    /personalAccentColorHex=\{actor\.profile\?\.platformAccentColorHex \?\? null\}/g,
  );
  assert.equal(primaryMatches?.length, 2);
  assert.equal(accentMatches?.length, 2);
});

test("platform-shell.tsx mirrors tenant-shell.tsx's --primary override (:root/.dark) and accent sidebar-rail fill, scoped to the personal props instead of tenant branding", () => {
  const content = read("src/components/app-shell/platform-shell.tsx");
  assert.match(content, /personalPrimaryColorHex\?:\s*string \| null/);
  assert.match(content, /personalAccentColorHex\?:\s*string \| null/);
  assert.match(content, /:root \{ --primary: \$\{hexToHsl\(primaryHex\)\}/);
  assert.match(
    content,
    /\.dark \{ --primary: \$\{deriveDarkModeHsl\(primaryHex\)\}/,
  );
  assert.match(
    content,
    /accentHex\s*\?\s*\{ backgroundColor: accentHex, borderColor: "transparent" \}\s*:\s*undefined/,
  );
  assert.match(content, /mobileNavAccentColorHex=\{accentHex\}/);
  assert.match(content, /mobileNavAccentTextHex=\{accentTextHex\}/);
  // Invalid/malformed hex must degrade to null (default tokens), not
  // corrupt --primary - same guard TenantShell already has.
  assert.match(content, /isValidHex\(personalPrimaryColorHex\)/);
  assert.match(content, /isValidHex\(personalAccentColorHex\)/);
});

test("updateOwnProfile only touches the Platform color columns when the hidden inputs are actually present in the submission (formData.has), so a tenant-side save can never silently clear an Platform user's color preference", () => {
  const content = read("src/features/account/actions.ts");
  assert.match(content, /formData\.has\("platformPrimaryColorHex"\)/);
  assert.match(content, /formData\.has\("platformAccentColorHex"\)/);
  assert.doesNotMatch(
    content,
    /platform_primary_color_hex:\s*profileFields\.platformPrimaryColorHex,\s*\n\s*platform_accent_color_hex/,
  );
});

test("updateOwnProfileSchema validates platformPrimaryColorHex/platformAccentColorHex as optional #RRGGBB hex, same shape as branding's own hexColor schema", () => {
  const content = read("src/features/account/schemas.ts");
  assert.match(content, /platformPrimaryColorHex: optionalHexColor/);
  assert.match(content, /platformAccentColorHex: optionalHexColor/);
  assert.match(content, /\^#\[0-9A-Fa-f\]\{6\}\$/);
});

test("account-settings-form.tsx only renders the personal-branding hidden inputs and picker when showPersonalBranding is true, defaulting to false", () => {
  const content = read(
    "src/features/account/components/account-settings-form.tsx",
  );
  assert.match(content, /showPersonalBranding = false/);
  assert.match(content, /showPersonalBranding \?/);
  assert.match(content, /name="platformPrimaryColorHex"/);
  assert.match(content, /name="platformAccentColorHex"/);
});

test("only /platform/account passes showPersonalBranding - the tenant-side account page does not", () => {
  const platformPage = read("src/app/(platform)/platform/account/page.tsx");
  const tenantPage = read("src/app/(tenant)/[tenantSlug]/account/page.tsx");
  assert.match(platformPage, /showPersonalBranding/);
  assert.doesNotMatch(tenantPage, /showPersonalBranding/);
});

test("PlatformLogo and PlatformSidebarNav both apply accentTextHex to their text, mirroring TenantLogo/TenantSidebarNav - live-caught bug: the sidebar accent fill was applied without a matching contrast-safe text color, leaving nav items/logo text illegible against a custom dark background", () => {
  const shellContent = read("src/components/app-shell/platform-shell.tsx");
  assert.match(
    shellContent,
    /function PlatformLogo\(\{ accentTextHex \}: \{ accentTextHex: string \| null \}\)/,
  );
  assert.match(shellContent, /<PlatformLogo accentTextHex=\{accentTextHex\}/);
  assert.match(
    shellContent,
    /<PlatformSidebarNav accentTextHex=\{accentTextHex\}/,
  );

  const sidebarNavContent = read(
    "src/components/app-shell/platform-sidebar-nav.tsx",
  );
  assert.match(sidebarNavContent, /accentTextHex\?:\s*string \| null/);
  assert.match(sidebarNavContent, /accentTextHex === READABLE_WHITE/);
  assert.match(
    sidebarNavContent,
    /style=\{\s*!active && accentTextHex \? \{ color: accentTextHex \} : undefined\s*\}/,
  );
});

test("getOwnProfileDetails and updateOwnProfile both select/return platformPrimaryColorHex/platformAccentColorHex", () => {
  const queries = read("src/features/account/queries.ts");
  const actions = read("src/features/account/actions.ts");
  assert.match(
    queries,
    /platform_primary_color_hex, platform_accent_color_hex/,
  );
  assert.match(
    queries,
    /platformPrimaryColorHex: data\.platform_primary_color_hex/,
  );
  assert.match(
    actions,
    /platformPrimaryColorHex: updated\.platform_primary_color_hex as string \| null/,
  );
});

// ---------------------------------------------------------------------------
// Full theme parity (user-requested follow-on, 2026-08-10): the initial
// 2-color picker didn't match how tenant branding actually works - user
// wants the exact same experience (multiple coordinated colors auto-set by
// a preset, a live preview, plus a fully custom combination on top).
// Widened to the same 4-color + font model tenant branding uses, reusing
// SCHOOL_THEMES/ColorSlot/ThemeCard/BrandingPreview - extracted out of
// branding-form.tsx into a shared module - rather than a smaller,
// inconsistent reimplementation.
// ---------------------------------------------------------------------------

test("theme-presets.tsx exists and exports the shared SCHOOL_THEMES/ThemeCard/ColorSlot/BrandingPreview building blocks branding-form.tsx used to define locally", () => {
  const content = read("src/features/branding/theme-presets.tsx");
  for (const token of [
    "export const SCHOOL_THEMES",
    "export function ThemeCard",
    "export function ColorSlot",
    "export function BrandingPreview",
    "export function isColorAccessible",
  ]) {
    assert.match(
      content,
      new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
  }
});

test("branding-form.tsx imports from theme-presets.tsx instead of redefining SCHOOL_THEMES/ThemeCard/ColorSlot/BrandingPreview - no duplication", () => {
  const content = read("src/features/branding/components/branding-form.tsx");
  assert.match(content, /from "@\/features\/branding\/theme-presets"/);
  assert.doesNotMatch(content, /const SCHOOL_THEMES/);
  assert.doesNotMatch(content, /^function ThemeCard/m);
  assert.doesNotMatch(content, /^function BrandingPreview/m);
});

test("000100 migration adds the 3 remaining theme fields (highlight/notification color + font) to user_profiles, with matching CHECK constraints and a widened grant", () => {
  const content = read(
    "supabase/migrations/000100_platform_personal_branding_full_theme.sql",
  );
  assert.match(content, /add column platform_highlight_color_hex text/);
  assert.match(content, /add column platform_notification_color_hex text/);
  assert.match(content, /add column platform_font_family text/);
  assert.match(
    content,
    /platform_highlight_color_hex ~ '\^#\[0-9A-Fa-f\]\{6\}\$'/,
  );
  assert.match(
    content,
    /platform_notification_color_hex ~ '\^#\[0-9A-Fa-f\]\{6\}\$'/,
  );
  assert.match(content, /platform_font_family in \(/);
  assert.match(content, /grant update \(/);
  assert.match(content, /platform_highlight_color_hex,/);
  assert.match(content, /platform_notification_color_hex,/);
  assert.match(content, /platform_font_family,/);
});

test("updateOwnProfileSchema validates platformHighlightColorHex/platformNotificationColorHex as optional hex and platformFontFamily against ALLOWED_FONTS", () => {
  const content = read("src/features/account/schemas.ts");
  assert.match(content, /platformHighlightColorHex: optionalHexColor/);
  assert.match(content, /platformNotificationColorHex: optionalHexColor/);
  assert.match(content, /platformFontFamily: z/);
  assert.match(
    content,
    /ALLOWED_FONTS as ReadonlyArray<string>\)\.includes\(value\)/,
  );
});

test("current-profile.ts resolves platformFontFamily (highlight/notification are stored but not applied live, matching TenantShell's own identical real behavior for those two branding fields)", () => {
  const content = read("src/lib/auth/current-profile.ts");
  assert.match(content, /platform_font_family/);
  assert.match(
    content,
    /platformFontFamily: profile\.platform_font_family as string \| null/,
  );
});

test("platform layout.tsx threads personalFontFamily into PlatformShell at both call sites and conditionally loads GOOGLE_FONTS_HREF, mirroring the tenant layout's brandingFontLink pattern exactly", () => {
  const content = read("src/app/(platform)/platform/layout.tsx");
  const fontMatches = content.match(
    /personalFontFamily=\{actor\.profile\?\.platformFontFamily \?\? null\}/g,
  );
  assert.equal(fontMatches?.length, 2);
  assert.match(content, /GOOGLE_FONTS_HREF/);
  assert.match(
    content,
    /const brandingFontLink = actor\.profile\?\.platformFontFamily \? \(/,
  );
});

test("platform-shell.tsx applies personalFontFamily via resolveFontStack and a --font-sans override, mirroring tenant-shell.tsx exactly", () => {
  const content = read("src/components/app-shell/platform-shell.tsx");
  assert.match(content, /personalFontFamily\?:\s*string \| null/);
  assert.match(content, /resolveFontStack\(personalFontFamily\)/);
  assert.match(content, /--font-sans: \$\{fontStack\}/);
});

test("account-settings-form.tsx's personal branding section uses Tabs/ThemeCard/SCHOOL_THEMES/ColorSlot/BrandingPreview - the full tenant-branding-matching picker, not a smaller custom preset row", () => {
  const content = read(
    "src/features/account/components/account-settings-form.tsx",
  );
  assert.match(content, /from "@\/features\/branding\/theme-presets"/);
  assert.match(content, /SCHOOL_THEMES\.map/);
  assert.match(content, /<ThemeCard/);
  assert.match(content, /<ColorSlot/);
  assert.match(content, /<BrandingPreview/);
  assert.doesNotMatch(content, /PERSONAL_COLOR_PRESETS/);
  assert.match(content, /name="platformHighlightColorHex"/);
  assert.match(content, /name="platformNotificationColorHex"/);
  assert.match(content, /name="platformFontFamily"/);
  assert.match(content, /function applyTheme\(theme: SchoolTheme\)/);
});
