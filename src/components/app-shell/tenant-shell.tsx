"use client";

import { useEffect } from "react";
import type { ReactNode } from "react";
import { useTheme } from "next-themes";

import {
  buildTenantNav,
  buildTenantNavGroups,
} from "@/components/app-shell/tenant-nav-groups";
import type { TenantStatus } from "@/components/app-shell/tenant-context-band";
import { TenantTopNav } from "@/components/app-shell/tenant-top-nav";
import { ShellTopBar } from "@/components/app-shell/shell-top-bar";
import { NotificationBell } from "@/features/notifications/components/notification-bell";
import AssistantButton from "@/features/chat/components/assistant-button";
import SchoolAssistant from "@/features/chat/components/school-assistant";
import {
  deriveDarkModeHsl,
  hexToHsl,
  pickAccessibleTextColor,
} from "@/lib/theme/hex-to-hsl.ts";
import { isValidHex } from "@/lib/theme/contrast";
import { resolveFontStack } from "@/features/branding/font-stacks";
import type { SwitchableTenant } from "@/lib/auth/switchable-tenants";

type TenantShellProps = {
  tenantSlug: string;
  // s14-4: null on the layout's access-denied branch (no resolved tenant to
  // key notifications to) - the bell simply doesn't render there, same
  // "degrade gracefully when there's nothing to show" posture as every
  // other optional prop on this component.
  tenantId?: string | null;
  // The school assistant shows only when a layout confirms it is on for this
  // school; every other branch (denied, suspended, archived) leaves it off.
  assistantEnabled?: boolean;
  tenantName: string;
  tenantStatus: TenantStatus;
  roleTemplateSlug: string | null;
  // Story 9.2 (AC1): shown in the school menu (TenantTopNav). Not
  // defaulted to {} here - every call site must make an explicit choice, so
  // a forgotten call site is a tsc error, not a silent "no scope shown" bug.
  scope: Record<string, unknown>;
  activeModuleSlugs: string[];
  // Bug fix: module nav items used to show for anyone on a tenant with that
  // module active, regardless of the viewer's own permissions - see
  // tenant-nav-groups.ts's hasModuleEntryPermission. Not defaulted, same
  // reasoning as scope above - a forgotten call site should fail to compile.
  permissionCodes: string[];
  actorName: string | null;
  actorEmail?: string | null;
  actorAvatarUrl?: string | null;
  // User feedback: lets a person with active memberships at more than one
  // tenant switch between them from the account menu. Empty/single-entry
  // list is fine - ShellTopBar only renders the switcher section when there
  // is somewhere else to go.
  switchableTenants?: SwitchableTenant[];
  // Story 8.2: raw values from CurrentTenantBranding - TenantShell owns
  // converting them to CSS-ready values (hex->HSL, font stack), matching
  // where Story 8.1 put its own token-conversion logic. null means "not
  // configured" and must fall back cleanly to the default CampusDesk tokens
  // (AC4) - never a broken/empty visual state.
  logoUrl: string | null;
  primaryColorHex: string | null;
  // s12-3: fills the sidebar's background - the tenant's own BrandingPreview
  // widget (branding-form.tsx) has always used accentColor for this exact
  // purpose ("Nav background" in its own confirm-dialog label), not
  // primaryColor. primaryColor keeps driving the shared primary token
  // (buttons/active states, s12-2); accentColor is applied as a plain
  // inline background-color paint, kept separate from Story 8.1's neutral
  // UI-chrome accent token on purpose (see s12-2 Resolved Decisions 1/2 -
  // still a real, distinct naming collision to avoid).
  accentColorHex: string | null;
  fontFamily: string | null;
  children: ReactNode;
};

export function TenantShell({
  tenantSlug,
  tenantId = null,
  assistantEnabled = false,
  tenantName,
  tenantStatus,
  roleTemplateSlug,
  scope,
  activeModuleSlugs,
  permissionCodes,
  actorName,
  actorEmail = null,
  actorAvatarUrl = null,
  switchableTenants = [],
  logoUrl,
  primaryColorHex,
  accentColorHex,
  fontFamily,
  children,
}: TenantShellProps) {
  const nav = buildTenantNav(
    tenantSlug,
    activeModuleSlugs,
    roleTemplateSlug,
    permissionCodes,
  );
  const mobileNavGroups = buildTenantNavGroups(
    tenantSlug,
    activeModuleSlugs,
    roleTemplateSlug,
    permissionCodes,
  );

  // Code-review fix: raw DB values are validated at write time
  // (branding-form.tsx's Zod hexColor schema) but that's no guarantee against
  // a legacy/malformed row - hexToHsl/deriveDarkModeHsl/pickAccessibleTextColor
  // all assume a valid 6-digit hex and silently produce "NaN NaN% NaN%" (or
  // NaN contrast ratios) otherwise. Treating an invalid value as "not
  // configured" (same as null) is the correct degrade - it falls through to
  // AC4's default-token behavior instead of corrupting --primary sitewide.
  const primaryHex =
    primaryColorHex && isValidHex(primaryColorHex) ? primaryColorHex : null;
  const accentHex =
    accentColorHex && isValidHex(accentColorHex) ? accentColorHex : null;
  const fontStack = resolveFontStack(fontFamily);
  const accentTextHex = accentHex ? pickAccessibleTextColor(accentHex) : null;
  const { resolvedTheme } = useTheme();

  // Live feedback: tenant branding was reported "spilling over" into Platform
  // and the unbranded landing/sign-in pages after navigating away from a
  // branded tenant - the exact same category of bug themed-top-loader.tsx
  // already went through 3 rounds of fixes for (see its own comment
  // history), caused by trusting that the <style> tag below gets removed
  // from the DOM the instant this component unmounts. It normally does, but
  // this component sits behind this route's own async Server Component +
  // Suspense boundary (re-fetching branding on every navigation), and that
  // combination is exactly what made the loader's naive read stale too.
  // Setting the override as an inline style directly on <html> - not just a
  // stylesheet-level :root rule - and clearing it in this effect's cleanup
  // makes correctness independent of whether the <style> tag below is ever
  // actually removed: inline style always wins the cascade over any
  // lingering stylesheet rule, and React guarantees this cleanup runs the
  // moment this component itself unmounts, regardless of what upstream
  // Suspense/streaming behavior caused that unmount.
  useEffect(() => {
    const root = document.documentElement;
    if (primaryHex) {
      root.style.setProperty(
        "--primary",
        resolvedTheme === "dark"
          ? deriveDarkModeHsl(primaryHex)
          : hexToHsl(primaryHex),
      );
    }
    if (fontStack) {
      root.style.setProperty("--font-sans", fontStack);
    }
    return () => {
      root.style.removeProperty("--primary");
      root.style.removeProperty("--font-sans");
    };
  }, [primaryHex, fontStack, resolvedTheme]);

  return (
    <div className="flex h-dvh bg-background">
      {/* Story 8.2 (AC2, Resolved Decision 6 - corrected post-ship): overrides
          --primary document-wide (:root/.dark, the same selectors
          globals.css itself uses - :root IS <html>, and next-themes toggles
          .dark on <html> too) whenever the tenant has a configured color, so
          every bg-primary/text-primary consumer picks up the tenant's brand
          color through normal CSS cascade. Originally scoped to a
          .tenant-shell-root class instead of :root, which only covered this
          div's own DOM subtree - anything that portals outside it (Radix
          dropdown/toast content, and the NextTopLoader progress bar, all of
          which render at/near <body> root, not inside this div) never saw
          the override. :root/.dark is the correct scope: this component
          only ever mounts on tenant-scoped routes (Platform has its own
          platform-shell.tsx and never renders this component), so there's no
          risk of a tenant's color leaking into an unbranded surface. No
          useTheme() read gates the whole shell's first paint - two rules,
          not one, because light/dark mode need different lightness (same
          contrast reason as Story 8.1's own --primary split), and the .dark
          selector picks the right one automatically. Renders nothing, and
          --primary falls straight through to the default CampusDesk tokens
          from globals.css, when the tenant has no primaryColorHex (AC4).

          Code-review fix: fontFamily used to apply only via inline style on
          this div, so it never reached anything portalled to <body> (Radix
          dialogs/dropdowns, toasts) - the same class of bug already fixed
          for --primary above, now fixed the same way. globals.css's own
          `body { font-family: var(--font-sans) }` rule already exists, so
          overriding --font-sans at :root reaches body (and everything
          portalled into it) through the same mechanism as --primary. */}
      {primaryHex || fontStack ? (
        <style>{`
          ${
            primaryHex
              ? `:root { --primary: ${hexToHsl(primaryHex)}; }
          .dark { --primary: ${deriveDarkModeHsl(primaryHex)}; }`
              : ""
          }
          ${fontStack ? `:root { --font-sans: ${fontStack}; }` : ""}
        `}</style>
      ) : null}
      {/* Rework phase 1: no sidebar. The school menu and the section nav
          live in the top bar; the tenant's accent color (once the sidebar
          fill) now fills that bar, with the contrast-picked text color. */}
      <div className="flex flex-1 flex-col min-w-0">
        <ShellTopBar
          accountHref={`/${tenantSlug}/account`}
          actorAvatarUrl={actorAvatarUrl}
          actorEmail={actorEmail}
          actorName={actorName}
          currentTenantSlug={tenantSlug}
          switchableTenants={switchableTenants}
          assistantSlot={
            tenantId && assistantEnabled ? <AssistantButton /> : null
          }
          notificationBellSlot={
            tenantId ? <NotificationBell tenantId={tenantId} /> : null
          }
          mobileNavGroups={mobileNavGroups}
          mobileNavTitle={tenantName}
          mobileNavAccentColorHex={accentHex}
          mobileNavAccentTextHex={accentTextHex}
          mobileNavLogoUrl={logoUrl}
          mobileNavShowBadge
          drawerBelow="lg"
          searchTenantSlug={tenantSlug}
          personalLinks={nav.personal.map(({ label, href }) => ({
            label,
            href,
          }))}
          barStyle={
            accentHex
              ? {
                  backgroundColor: accentHex,
                  borderColor: "transparent",
                  color: accentTextHex ?? undefined,
                }
              : undefined
          }
          leadingSlot={
            <TenantTopNav
              accentTextHex={accentTextHex}
              logoUrl={logoUrl}
              nav={nav}
              roleSlug={roleTemplateSlug}
              scope={scope}
              tenantName={tenantName}
              tenantSlug={tenantSlug}
              tenantStatus={tenantStatus}
            />
          }
        />
        {/* Live-caught fix: a flex-1 child in a column flex container
            defaults to min-height:auto (content-based), not 0 - without
            min-h-0, a tall page (e.g. the audits table) grows this <main>
            past the h-dvh row's actual height instead of clipping to it,
            so scrolling this element's own overflow-y-auto content also
            scrolls the outer document past the shell's real height. */}
        <main className="flex-1 min-h-0 overflow-y-auto">{children}</main>
      </div>
      {tenantId && assistantEnabled ? (
        <SchoolAssistant tenantSlug={tenantSlug} />
      ) : null}
    </div>
  );
}
