import {
  contrastRatio,
  hexToRgb,
  isValidHex,
  meetsWcagAA,
} from "./contrast.ts";

// Story 8.2: tenant branding stores exactly one hex per tenant, but the
// design system (Story 8.1) needs an "H S% L%" triple to assign to a CSS
// custom property (matching every existing value in globals.css). No
// hex->HSL conversion existed anywhere in this codebase before this file.

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) {
    return [0, 0, l * 100];
  }

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    default:
      h = (rn - gn) / d + 4;
      break;
  }
  h /= 6;

  return [h * 360, s * 100, l * 100];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const sn = s / 100;
  const ln = l / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const hp = h / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let [r, g, b] = [0, 0, 0];
  if (hp >= 0 && hp < 1) [r, g, b] = [c, x, 0];
  else if (hp >= 1 && hp < 2) [r, g, b] = [x, c, 0];
  else if (hp >= 2 && hp < 3) [r, g, b] = [0, c, x];
  else if (hp >= 3 && hp < 4) [r, g, b] = [0, x, c];
  else if (hp >= 4 && hp < 5) [r, g, b] = [x, 0, c];
  else if (hp >= 5 && hp < 6) [r, g, b] = [c, 0, x];
  const m = ln - c / 2;
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

function hslToHex(h: number, s: number, l: number): string {
  const [r, g, b] = hslToRgb(h, s, l);
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function formatHsl(h: number, s: number, l: number): string {
  return `${Math.round(h)} ${Math.round(s)}% ${Math.round(l)}%`;
}

// Direct conversion - use for the light-mode --primary override. The
// tenant's hex is already contrast-validated against a light/white
// background at configuration time (branding-form.tsx's live check), so
// no adjustment is made here.
export function hexToHsl(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const [h, s, l] = rgbToHsl(r, g, b);
  return formatHsl(h, s, l);
}

// globals.css's .dark { --background: 0 0% 3.9%; } - the reference
// background dark-mode --primary must stay legible against.
const DARK_MODE_BACKGROUND_HEX = "#0A0A0A";
const LIGHTNESS_STEP = 5;
const MAX_LIGHTNESS = 85;

// Derives a dark-mode-safe variant of a tenant's single stored hex for the
// dashboard's dark-mode --primary override. The tenant's hex was only ever
// validated for contrast against a light background (branding-form.tsx
// predates dark mode) - applying it unchanged in dark mode risks an
// illegible primary color for any tenant whose color is on the darker end,
// the same problem Story 8.1 solved for CampusDesk's own brand color by
// using a different, lighter hex for its own dark-mode --primary. Keeps
// hue/saturation, boosts lightness in fixed steps until the result passes
// WCAG AA against the dark-mode background, capped at MAX_LIGHTNESS so a
// color already legible isn't needlessly washed out toward white.
export function deriveDarkModeHsl(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const [h, s, initialL] = rgbToHsl(r, g, b);

  let l = initialL;
  while (
    l < MAX_LIGHTNESS &&
    !meetsWcagAA(hslToHex(h, s, l), DARK_MODE_BACKGROUND_HEX)
  ) {
    l = Math.min(MAX_LIGHTNESS, l + LIGHTNESS_STEP);
  }

  return formatHsl(h, s, l);
}

// Exported (not just a private constant) so consumers that need to branch on
// *which* of the two colors was picked (e.g. tenant-sidebar-nav.tsx/
// mobile-nav-sheet.tsx choosing a hover-overlay direction) compare against
// this shared value instead of duplicating the literal "#FFFFFF" - code
// review fix, closing a fragile-coupling gap between those two files.
export const READABLE_WHITE = "#FFFFFF";
const READABLE_NEAR_BLACK = "#111827";

// s12-3: whichever of white or near-black has the higher contrast ratio
// against an arbitrary tenant-chosen background color (accentColor, used to
// fill the sidebar/top bar - see tenant-shell.tsx). Picking "higher
// contrast" rather than "first one that passes AA" matters here: unlike
// --primary-foreground (a fixed pairing validated once at config time
// against a known light/dark background), this bg color can be genuinely
// any tenant-chosen hex, including ones near the middle of the lightness
// range where neither white nor near-black cleanly passes 4.5:1 - in that
// case we still want the better of the two options, not an arbitrary
// tie-break.
export function pickAccessibleTextColor(bgHex: string): string {
  const whiteContrast = contrastRatio(READABLE_WHITE, bgHex);
  const blackContrast = contrastRatio(READABLE_NEAR_BLACK, bgHex);
  return whiteContrast >= blackContrast ? READABLE_WHITE : READABLE_NEAR_BLACK;
}

// Live feedback: "Review PIE and Bar chart colours with tenant branding.
// Some seems to be darkened." Every dashboard chart (finance-dashboard.tsx,
// examinations-dashboard.tsx, tenant-analytics-view.tsx) had its own
// identical, un-exported chartColor(brandingColor, fallbackVar) helper that
// used a tenant's raw branding hex as a literal chart fill completely
// unadjusted - unlike --primary (TenantShell/PlatformShell), which always runs
// a tenant's hex through deriveDarkModeHsl in dark mode first. A hex chosen
// to be legible as a SIDEBAR fill (accentColor - validated against a
// light/white background at configuration time, branding-form.tsx) is not
// automatically legible as a small chart slice/bar sitting on a near-black
// dark-mode card - a tenant with a deliberately dark accent color for their
// sidebar got an almost-invisible pie ring on this same dashboard in dark
// mode. Reuses the exact same lightness-boosting logic already proven for
// --primary instead of inventing a second adjustment strategy. Also treats
// an invalid/malformed hex as "not configured" (falls back to the theme
// token), matching TenantShell's isValidHex guard - the three duplicated
// chartColor() helpers this replaces never validated the shape at all.
export function resolveChartColor(
  brandingColor: string | null,
  fallbackVar: string,
  resolvedTheme: string | undefined,
): string {
  if (!brandingColor || !isValidHex(brandingColor)) {
    return `hsl(var(${fallbackVar}))`;
  }
  return resolvedTheme === "dark"
    ? `hsl(${deriveDarkModeHsl(brandingColor)})`
    : brandingColor;
}
