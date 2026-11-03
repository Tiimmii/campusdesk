"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useTheme } from "next-themes";

import { TenantSidebarNav } from "@/components/app-shell/tenant-sidebar-nav";
import { buildTenantNavGroups } from "@/components/app-shell/tenant-nav-groups";
import {
  TenantContextBand,
  type TenantStatus,
} from "@/components/app-shell/tenant-context-band";
import { ShellTopBar } from "@/components/app-shell/shell-top-bar";
import { NotificationBell } from "@/features/notifications/components/notification-bell";
import {
  deriveDarkModeHsl,
  hexToHsl,
  pickAccessibleTextColor,
} from "@/lib/theme/hex-to-hsl.ts";
import { isValidHex } from "@/lib/theme/contrast";
import { resolveFontStack } from "@/features/branding/font-stacks";
import { getInitials } from "@/lib/utils";
import type { SwitchableTenant } from "@/lib/auth/switchable-tenants";

type TenantShellProps = {
  tenantSlug: string;
  // s14-4: null on the layout's access-denied branch (no resolved tenant to
  // key notifications to) - the bell simply doesn't render there, same
  // "degrade gracefully when there's nothing to show" posture as every
  // other optional prop on this component.
  tenantId?: string | null;
  tenantName: string;
  tenantStatus: TenantStatus;
  roleTemplateSlug: string | null;
  // Story 9.2 (AC1): threaded straight through to TenantContextBand. Not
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

function TenantLogo({
  tenantName,
  logoUrl,
  accentTextHex,
}: {
  tenantName: string;
  logoUrl: string | null;
  accentTextHex: string | null;
}) {
  // Code review fix: a broken/expired signed logoUrl previously rendered a
  // permanently broken-image icon instead of falling back to the initials
  // badge already used for the "no logo configured" case.
  const [logoFailed, setLogoFailed] = useState(false);

  return (
    // Story 9.2 (AC2): md-lg is the collapsed icon-rail tablet state - the
    // name/subtitle text block hides below lg (nowhere to put it at 68px
    // wide), and the icon/logo centers itself instead of left-aligning
    // against the (now absent) text.
    <div className="flex h-14 items-center border-b border-night-rule px-4 shrink-0 gap-2.5 md:justify-center md:px-0 lg:justify-start lg:px-4">
      {logoUrl && !logoFailed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          alt=""
          className="h-7 w-auto object-contain"
          key={logoUrl}
          onError={() => setLogoFailed(true)}
          src={logoUrl}
        />
      ) : (
        <span className="flex size-7 items-center justify-center rounded-sm bg-field text-xs font-bold text-field-ink">
          {getInitials(tenantName)}
        </span>
      )}
      <div className="min-w-0 hidden lg:block">
        <p
          className="font-display text-base font-extrabold leading-none truncate"
          style={accentTextHex ? { color: accentTextHex } : undefined}
        >
          {tenantName}
        </p>
        <p
          className={
            accentTextHex
              ? "text-[10px] leading-none mt-0.5"
              : "text-xs text-night-muted leading-none mt-1"
          }
          style={
            accentTextHex ? { color: accentTextHex, opacity: 0.7 } : undefined
          }
        >
          CampusDesk
        </p>
      </div>
    </div>
  );
}

export function TenantShell({
  tenantSlug,
  tenantId = null,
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
      {/* Desktop sidebar. accentColorHex fills the whole rail (s12-3) - the
          border is switched to transparent when a fill color is set so a
          neutral gray seam doesn't visibly cut across the tenant's own
          accent color; falls back to the normal bg-card + border-r pairing
          (matching every other unbranded surface) when no accentColor is
          configured. */}
      <aside
        data-surface="night"
        className="hidden md:flex md:flex-col md:w-[68px] lg:w-[264px] md:shrink-0 border-r bg-night text-night-ink"
        style={
          accentHex
            ? { backgroundColor: accentHex, borderColor: "transparent" }
            : undefined
        }
      >
        <TenantLogo
          tenantName={tenantName}
          logoUrl={logoUrl}
          accentTextHex={accentTextHex}
        />
        <TenantSidebarNav
          tenantSlug={tenantSlug}
          activeModuleSlugs={activeModuleSlugs}
          roleTemplateSlug={roleTemplateSlug}
          permissionCodes={permissionCodes}
          accentTextHex={accentTextHex}
        />
      </aside>

      {/* Content column */}
      <div className="flex flex-1 flex-col min-w-0">
        <ShellTopBar
          accountHref={`/${tenantSlug}/account`}
          actorAvatarUrl={actorAvatarUrl}
          actorEmail={actorEmail}
          actorName={actorName}
          currentTenantSlug={tenantSlug}
          switchableTenants={switchableTenants}
          notificationBellSlot={
            tenantId ? <NotificationBell tenantId={tenantId} /> : null
          }
          mobileNavGroups={mobileNavGroups}
          mobileNavTitle={tenantName}
          mobileNavAccentColorHex={accentHex}
          mobileNavAccentTextHex={accentTextHex}
          mobileNavLogoUrl={logoUrl}
          mobileNavShowBadge
          contextSlot={
            <TenantContextBand
              tenantName={tenantName}
              tenantStatus={tenantStatus}
              roleSlug={roleTemplateSlug}
              scope={scope}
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
    </div>
  );
}
