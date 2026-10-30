import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// Story 8.1: establishes the CampusDesk design-token system (dark/light
// theme switching + a real teal/amber/semantic-status token system,
// replacing the stock shadcn grayscale defaults and half a dozen ad hoc
// hardcoded hex literals scattered across shared shell/UI components).
// Static-guardrail pattern, matching this codebase's established
// convention for every prior sprint's tests.

const globalsCss = read("src/app/globals.css");
const tailwindConfig = read("tailwind.config.ts");

test("globals.css defines --primary as CampusDesk teal (not the stock shadcn near-black grayscale) in both :root and .dark", () => {
  assert.match(globalsCss, /--primary:\s*175 77% 26%;/);
  assert.match(globalsCss, /--primary:\s*171 77% 64%;/);
  assert.doesNotMatch(globalsCss, /--primary:\s*0 0% 9%;/);
  assert.doesNotMatch(globalsCss, /--primary:\s*0 0% 98%;/);
});

test("globals.css's light-mode --primary-foreground matches Resolved Decision 2's literal spec value (code review fix)", () => {
  assert.match(globalsCss, /--primary-foreground:\s*0 0% 100%;/);
});

test("src/lib/theme/tokens.ts (code review fix) records PRIMARY_TEAL_DARK and ACCESS_AMBER_TEXT as named constants instead of leaving them as magic hex only in CSS comments", () => {
  const tokens = read("src/lib/theme/tokens.ts");
  assert.match(tokens, /PRIMARY_TEAL_DARK:\s*"#5EEAD4"/);
  assert.match(tokens, /ACCESS_AMBER_TEXT:\s*"#B45309"/);
});

test("globals.css defines new --success/--warning/--info semantic tokens (with foreground pairs) in both :root and .dark", () => {
  for (const token of [
    "--success",
    "--success-foreground",
    "--warning",
    "--warning-foreground",
    "--info",
    "--info-foreground",
  ]) {
    const occurrences = globalsCss.split(`${token}:`).length - 1;
    assert.equal(
      occurrences,
      2,
      `${token} must be defined exactly twice (once in :root, once in .dark)`,
    );
  }
});

test("globals.css documents the domain-color-to-module mapping above the chart palette", () => {
  assert.match(
    globalsCss,
    /chart-1: Records, chart-2: Admissions, chart-3: Finance/,
  );
  assert.match(globalsCss, /chart-4: Examinations, chart-5: Permissions/);
});

test("tailwind.config.ts wires success/warning/info into theme.extend.colors matching the existing destructive {DEFAULT, foreground} shape", () => {
  for (const token of ["success", "warning", "info"]) {
    assert.match(
      tailwindConfig,
      new RegExp(
        `${token}: \\{\\s*DEFAULT: "hsl\\(var\\(--${token}\\)\\)",\\s*foreground: "hsl\\(var\\(--${token}-foreground\\)\\)",\\s*\\},`,
      ),
      `tailwind.config.ts must map ${token} the same shape as destructive`,
    );
  }
  // The whole point of Story 8.1's Resolved Decision 13 (tenant branding
  // override in Story 8.2): primary must stay a CSS-variable indirection,
  // never a literal resolved color, so a per-tenant inline style override
  // on --primary cascades to every bg-primary consumer automatically.
  assert.match(
    tailwindConfig,
    /primary: \{\s*DEFAULT: "hsl\(var\(--primary\)\)"/,
  );
  assert.doesNotMatch(tailwindConfig, /primary:\s*"#/);
});

test("theme-provider.tsx exists as a client component wrapping next-themes with the required props", () => {
  const provider = read("src/components/theme-provider.tsx");
  assert.match(provider, /^"use client";/);
  assert.match(provider, /from "next-themes"/);
  assert.match(provider, /attribute="class"/);
  assert.match(provider, /defaultTheme="system"/);
  assert.match(provider, /enableSystem/);
  assert.match(provider, /disableTransitionOnChange/);
});

test("theme-provider.tsx (code review fix) spreads {...props} BEFORE its fixed props, so a future caller can never silently override attribute/defaultTheme/enableSystem/disableTransitionOnChange", () => {
  const provider = read("src/components/theme-provider.tsx");
  // Search only within the JSX (from the opening tag onward) - comments
  // elsewhere in the file legitimately contain these same substrings while
  // explaining the fix, which would otherwise produce false matches.
  const jsxStart = provider.indexOf("<NextThemesProvider");
  const jsx = provider.slice(jsxStart);
  const propsSpreadIndex = jsx.indexOf("{...props}");
  const attributeIndex = jsx.indexOf('attribute="class"');
  assert.notEqual(jsxStart, -1);
  assert.notEqual(propsSpreadIndex, -1);
  assert.notEqual(attributeIndex, -1);
  assert(
    propsSpreadIndex < attributeIndex,
    "{...props} must appear before the fixed props in JSX so it can never override them",
  );
});

test("theme-toggle.tsx exists as a client component using next-themes' useTheme, offering light/dark/system", () => {
  const toggle = read("src/components/theme-toggle.tsx");
  assert.match(toggle, /^"use client";/);
  assert.match(toggle, /useTheme/);
  assert.match(toggle, /from "next-themes"/);
  for (const value of ['"light"', '"dark"', '"system"']) {
    assert.match(toggle, new RegExp(`value: ${value}`));
  }
});

test("theme-toggle.tsx (code review fix) shows a checkmark and aria-current on whichever theme option is currently selected", () => {
  const toggle = read("src/components/theme-toggle.tsx");
  assert.match(toggle, /import \{ CheckIcon,/);
  assert.match(toggle, /aria-current=\{option\.value === current\.value/);
  assert.match(toggle, /option\.value === current\.value \? \(\s*<CheckIcon/);
});

test("layout.tsx wires ThemeProvider around children+Toaster, has suppressHydrationWarning on <html>, and renders the theme-aware ThemedTopLoader instead of a static-color NextTopLoader", () => {
  const layout = read("src/app/layout.tsx");
  assert.match(
    layout,
    /import \{ ThemeProvider \} from "@\/components\/theme-provider";/,
  );
  assert.match(layout, /<html lang="en" suppressHydrationWarning>/);
  assert.match(layout, /<ThemeProvider>/);
  const providerStart = layout.indexOf("<ThemeProvider>");
  const providerEnd = layout.indexOf("</ThemeProvider>");
  const providerBody = layout.slice(providerStart, providerEnd);
  assert.match(providerBody, /\{children\}/);
  assert.match(providerBody, /<Toaster /);
  // Code review fix: NextTopLoader's color prop is a static hex that can't
  // respond to theme changes on its own - layout.tsx now delegates to a
  // dedicated theme-aware wrapper instead of passing a literal color here.
  assert.match(
    layout,
    /import \{ ThemedTopLoader \} from "@\/components\/themed-top-loader";/,
  );
  assert.match(providerBody, /<ThemedTopLoader \/>/);
  assert.doesNotMatch(layout, /color="#115E59"/);
  assert.doesNotMatch(layout, /NextTopLoader color=/);
});

test("themed-top-loader.tsx (code review fix) picks NextTopLoader's color from resolvedTheme instead of a static hex", () => {
  const themedLoader = read("src/components/themed-top-loader.tsx");
  assert.match(themedLoader, /^"use client";/);
  assert.match(themedLoader, /from "next-themes"/);
  assert.match(themedLoader, /resolvedTheme/);
  assert.match(themedLoader, /CAMPUSDESK_TOKENS\.PRIMARY_TEAL_DARK/);
  assert.match(themedLoader, /CAMPUSDESK_TOKENS\.PRIMARY_TEAL\b/);
  assert.match(themedLoader, /from "nextjs-toploader"/);
});

test("shell-top-bar.tsx (shared by both the tenant shell and the Platform shell) renders ThemeToggle", () => {
  const topBar = read("src/components/app-shell/shell-top-bar.tsx");
  assert.match(
    topBar,
    /import \{ ThemeToggle \} from "@\/components\/theme-toggle";/,
  );
  assert.match(topBar, /<ThemeToggle \/>/);
});

test("tenant-shell.tsx and platform-shell.tsx both import shell-top-bar.tsx's ShellTopBar, confirming one toggle wiring covers both surfaces (Resolved Decision 9)", () => {
  const tenantShell = read("src/components/app-shell/tenant-shell.tsx");
  const platformShell = read("src/components/app-shell/platform-shell.tsx");
  assert.match(
    tenantShell,
    /import \{ ShellTopBar \} from "@\/components\/app-shell\/shell-top-bar";/,
  );
  assert.match(
    platformShell,
    /import \{ ShellTopBar \} from "@\/components\/app-shell\/shell-top-bar";/,
  );
});

test("the five originally-scoped shared shell-chrome files no longer hardcode #115E59, and use bg-primary/text-primary-foreground instead", () => {
  const files = [
    "src/components/app-shell/tenant-shell.tsx",
    "src/components/app-shell/platform-shell.tsx",
    "src/components/app-shell/tenant-sidebar-nav.tsx",
    "src/components/app-shell/platform-sidebar-nav.tsx",
    "src/components/app-shell/mobile-nav-sheet.tsx",
  ];
  for (const file of files) {
    const content = read(file);
    assert.doesNotMatch(
      content,
      /#115E59/,
      `${file} must no longer hardcode the teal hex literal`,
    );
    assert.match(content, /bg-primary\b/, `${file} must use bg-primary`);
    assert.match(
      content,
      /text-primary-foreground\b/,
      `${file} must use text-primary-foreground`,
    );
  }
});

test("badge.tsx's default and success variants are token-driven, not hardcoded per-theme hex pairs", () => {
  const badge = read("src/components/ui/badge.tsx");
  assert.match(
    badge,
    /default: "border-primary\/25 bg-primary\/10 text-primary"/,
  );
  assert.match(
    badge,
    /success: "border-success\/25 bg-success\/10 text-success"/,
  );
  assert.doesNotMatch(
    badge,
    /#0F766E|#CCFBF1|#115E59|#FBBF24|#451A03|#FDE68A|#047857|#ECFDF5|#6EE7B7/,
  );
});

test("tenant-context-band.tsx's STATUS_CONFIG uses success/warning tokens instead of hand-paired green/amber Tailwind literals", () => {
  const band = read("src/components/app-shell/tenant-context-band.tsx");
  assert.match(band, /className: "bg-success\/10 text-success"/);
  assert.match(band, /className: "bg-warning\/10 text-warning"/);
  assert.doesNotMatch(
    band,
    /green-100|green-800|green-900|amber-100|amber-800|amber-900/,
  );
});

test("feedback-message.tsx and toast.tsx (shared components/ui/* primitives found during a full-tree audit, not in the story's original 6-file list) are also token-driven", () => {
  const feedback = read("src/components/ui/feedback-message.tsx");
  assert.match(
    feedback,
    /border-success\/25 bg-success\/10 font-medium text-success/,
  );
  assert.match(feedback, /border-warning\/40 bg-warning\/10 text-warning/);
  assert.doesNotMatch(
    feedback,
    /#047857|#ECFDF5|#6EE7B7|#F59E0B|#FFFBEB|#92400E|#451A03|#FDE68A/,
  );

  const toast = read("src/components/ui/toast.tsx");
  assert.match(toast, /border-success\/25 text-success/);
  assert.doesNotMatch(toast, /#047857/);
});

test("theme-presets.tsx's literal hex usage is untouched (Resolved Decision 11) - it's a color-picker default/preview value, not a design-token duplication (s12-6 follow-on: moved out of branding-form.tsx into a shared module, still not touched by the design-token migration)", () => {
  const themePresets = read("src/features/branding/theme-presets.tsx");
  assert.match(themePresets, /#0F766E/);
});
