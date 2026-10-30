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

// Live feedback: "Tenant branding and HQ branding spilling over each other
// (Logged in as tenant then platform and it seems their branding have lapsed
// over one another. Also spills over to home pages)". TenantShell/
// PlatformShell each rendered a conditional <style>{`:root {...}`}</style> tag
// and trusted React to remove it from the DOM the instant the component
// unmounts - the same "trust passive render timing" assumption
// themed-top-loader.tsx already needed 3 rounds of fixes to move away from
// for the exact same --primary staleness problem (see that file's own
// comment history). Fix: an effect that sets the override as an inline
// style directly on <html> (always wins the cascade, even over a lingering
// stale <style> tag) and clears it in a guaranteed cleanup on unmount.

const tenantShell = read("src/components/app-shell/tenant-shell.tsx");
const platformShell = read("src/components/app-shell/platform-shell.tsx");

for (const [label, source] of [
  ["tenant-shell.tsx", tenantShell],
  ["platform-shell.tsx", platformShell],
]) {
  assert(
    source.includes("useEffect(") && source.includes('from "react"'),
    `${label} must use a useEffect to manage the --primary override imperatively`,
  );
  assert(
    source.includes('root.style.setProperty(\n        "--primary"'),
    `${label} must set --primary as an inline style on document.documentElement, not only via the declarative <style> tag - inline style wins the cascade even if a stale <style> tag from a previous route is still in the DOM`,
  );
  assert(
    source.includes('root.style.removeProperty("--primary")') &&
      source.includes('root.style.removeProperty("--font-sans")'),
    `${label}'s effect must clear both overridden properties on unmount - React guarantees this cleanup runs regardless of what caused the unmount, unlike the declarative <style> tag's removal timing`,
  );
  assert(
    source.includes("useTheme(") && source.includes('from "next-themes"'),
    `${label} must read resolvedTheme so the inline override picks the same light/dark-adjusted value the declarative <style> tag's :root/.dark rules would have picked`,
  );
  // Still keep the SSR-rendered <style> tag for first paint (no JS = no
  // flash of default color before hydration) - this is additive hardening,
  // not a replacement.
  assert(
    source.includes("<style>{`"),
    `${label} must still render the declarative <style> tag for correct first paint before hydration`,
  );
}

// --- Chart colors: dark-mode-adjusted, shared helper, not 3 raw copies ----

// Live feedback: "Review PIE and Bar chart colours with tenant branding.
// Some seems to be darkened." A tenant's raw accentColor/primaryColor hex
// was used as a literal chart fill with zero adjustment - a color chosen to
// be legible as a sidebar fill (validated against a light background at
// configuration time) is not automatically legible as a small pie/bar slice
// on a near-black dark-mode card. resolveChartColor (src/lib/theme/
// hex-to-hsl.ts) replaces the three duplicated, unadjusted chartColor()
// helpers with one shared, theme-aware version that runs a tenant's hex
// through the same deriveDarkModeHsl lightness-boost already used for
// --primary, instead of using it raw.

const hexToHsl = read("src/lib/theme/hex-to-hsl.ts");
const financeDashboard = read(
  "src/features/finance/components/finance-dashboard.tsx",
);
const examinationsDashboard = read(
  "src/features/examinations/components/examinations-dashboard.tsx",
);
const tenantAnalyticsView = read(
  "src/features/analytics/components/tenant-analytics-view.tsx",
);

assert(
  hexToHsl.includes("export function resolveChartColor(") &&
    hexToHsl.includes('resolvedTheme === "dark"') &&
    hexToHsl.includes("deriveDarkModeHsl(brandingColor)") &&
    hexToHsl.includes("isValidHex(brandingColor)"),
  "resolveChartColor must exist, validate the hex, and dark-mode-adjust it via deriveDarkModeHsl - matching the exact treatment --primary already gets",
);

for (const [label, source] of [
  ["finance-dashboard.tsx", financeDashboard],
  ["examinations-dashboard.tsx", examinationsDashboard],
  ["tenant-analytics-view.tsx", tenantAnalyticsView],
]) {
  assert(
    !/function chartColor\(/.test(source),
    `${label} must not keep its own local, unadjusted chartColor() helper - use the shared resolveChartColor instead`,
  );
  assert(
    source.includes(
      'import { resolveChartColor } from "@/lib/theme/hex-to-hsl.ts";',
    ) ||
      source.includes(
        'import { resolveChartColor } from "@/lib/theme/hex-to-hsl.ts"',
      ),
    `${label} must import the shared resolveChartColor helper`,
  );
  assert(
    source.includes("resolveChartColor(") && source.includes("resolvedTheme"),
    `${label} must call resolveChartColor with the current resolvedTheme, not just a branding color and fallback var`,
  );
}

console.log(
  "Tenant branding bleed fix and chart-color dark-mode fix verified.",
);
