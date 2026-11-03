"use client";

import { useEffect } from "react";
import type { ReactNode } from "react";
import { useTheme } from "next-themes";

import {
  PlatformSidebarNav,
  getPlatformNavGroups,
} from "@/components/app-shell/platform-sidebar-nav";
import { ShellTopBar } from "@/components/app-shell/shell-top-bar";
import { WordmarkGlyph } from "@/components/landing/wordmark";
import {
  deriveDarkModeHsl,
  hexToHsl,
  pickAccessibleTextColor,
} from "@/lib/theme/hex-to-hsl.ts";
import { isValidHex } from "@/lib/theme/contrast";
import { resolveFontStack } from "@/features/branding/font-stacks";
import { formatRoleSlug } from "@/lib/tenant/context-band-format";
import type { SwitchableTenant } from "@/lib/auth/switchable-tenants";

type PlatformShellProps = {
  actorName: string | null;
  actorEmail?: string | null;
  actorAvatarUrl?: string | null;
  // Story 9.2 (AC1): the contextSlot used to be a hardcoded "Platform"
  // string with zero actor data - weaker than TenantShell's TenantContextBand,
  // which always shows the acting user's role. null (unresolved actor, the
  // access-denied branch) degrades to the same platform-only label as before.
  // Review fix: not defaulted, same reasoning as TenantShell's scope prop -
  // every call site must make an explicit choice, so a forgotten call site
  // is a tsc error, not a silently-defaulted null.
  platformRoleSlug: string | null;
  // s12-6 follow-on: Platform has no tenant to brand (Story 8.2/8.6's own AC1
  // explicitly excludes tenant branding from Platform), so a School
  // Administrator's dashboard always looked visually richer than an Platform
  // Super Admin's - reported live as the Platform dashboard looking "white all
  // over" next to a branded tenant. Fix: a PERSONAL (per-user, not
  // per-tenant) color preference, mirroring TenantShell's exact
  // primary-color / accent-color mechanism below, sourced from the
  // caller's own user_profiles row (000098_platform_personal_branding.sql)
  // instead of a tenant's branding config. null means "no preference set" -
  // falls back cleanly to the default CampusDesk tokens, same AC4-style
  // degrade tenant branding already guarantees.
  personalPrimaryColorHex?: string | null;
  personalAccentColorHex?: string | null;
  // s12-6 follow-on (full theme parity): mirrors TenantShell's --font-sans
  // override mechanism exactly - only applied when the picker's chosen
  // theme/custom font differs from the default.
  personalFontFamily?: string | null;
  // User feedback: lets an Platform platform actor who also holds a school
  // membership (or any actor with 2+ tenant memberships) switch between
  // them from the account menu - see TenantShell's identical prop.
  switchableTenants?: SwitchableTenant[];
  children: ReactNode;
};

// s12-6 follow-on: previously had no accentTextHex awareness at all (unlike
// TenantLogo, which this mirrors) - the "AS" badge already picked up a
// personal primary-color override for free (bg-primary/text-primary-foreground
// read the overridden --primary token automatically), but the "CampusDesk" /
// "HQ Platform" text stayed hardcoded dark/muted, illegible against a dark
// custom sidebar fill. Real bug, reported live.
function PlatformLogo({ accentTextHex }: { accentTextHex: string | null }) {
  return (
    // Story 9.2 (AC2): same md-lg collapsed icon-rail treatment as
    // TenantLogo - text hides below lg, icon centers itself.
    <div className="flex h-14 items-center border-b border-night-rule px-4 shrink-0 md:justify-center md:px-0 lg:justify-start lg:px-4">
      <div className="flex items-center gap-2.5">
        <WordmarkGlyph className="size-7 text-field" />
        <div className="hidden lg:block">
          <p
            className="font-display text-base font-extrabold leading-none"
            style={accentTextHex ? { color: accentTextHex } : undefined}
          >
            CampusDesk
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
            HQ Platform
          </p>
        </div>
      </div>
    </div>
  );
}

// Story 9.2 (AC1): mirrors TenantContextBand's "· role" segment, shown only
// when a platform role is actually resolved (the access-denied branch has
// none, and degrades to the plain "Platform" label).
function PlatformContextBand({
  platformRoleSlug,
}: {
  platformRoleSlug: string | null;
}) {
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground">
      <span>Platform</span>
      {platformRoleSlug ? (
        <>
          <span className="normal-case tracking-normal">·</span>
          <span className="normal-case tracking-normal">
            {formatRoleSlug(platformRoleSlug)}
          </span>
        </>
      ) : null}
    </p>
  );
}

export function PlatformShell({
  actorName,
  actorEmail = null,
  actorAvatarUrl = null,
  platformRoleSlug,
  personalPrimaryColorHex = null,
  personalAccentColorHex = null,
  personalFontFamily = null,
  switchableTenants = [],
  children,
}: PlatformShellProps) {
  const mobileNavGroups = getPlatformNavGroups();
  const fontStack = resolveFontStack(personalFontFamily);

  // Code-review-style guard, matching TenantShell's identical reasoning:
  // Zod already validates the hex shape at the Server Action boundary
  // (updateOwnProfile) and the DB CHECK constraint backs it up, but neither
  // guarantees a legacy/malformed row can't reach this component - treating
  // an invalid value as "not configured" is the correct degrade.
  const primaryHex =
    personalPrimaryColorHex && isValidHex(personalPrimaryColorHex)
      ? personalPrimaryColorHex
      : null;
  const accentHex =
    personalAccentColorHex && isValidHex(personalAccentColorHex)
      ? personalAccentColorHex
      : null;
  const accentTextHex = accentHex ? pickAccessibleTextColor(accentHex) : null;
  const { resolvedTheme } = useTheme();

  // Live feedback: mirrors TenantShell's identical fix - Platform's personal
  // color was reported bleeding into tenant pages and back, in the same
  // browser session, after switching between them. Same root cause: this
  // <style> tag below is trusted to be removed the instant this component
  // unmounts, but doesn't always land that way given this route's own
  // async Server Component + Suspense boundary re-fetching the profile on
  // every navigation - themed-top-loader.tsx already documents 3 rounds of
  // fixing the exact same category of staleness for its own read of
  // --primary. Setting the override as an inline style directly on <html>
  // (not just a stylesheet rule) and clearing it in this effect's
  // guaranteed cleanup makes correctness independent of whether the <style>
  // tag itself is ever actually removed.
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
      {/* Mirrors TenantShell's --primary override exactly (:root/.dark,
          document-wide so portalled UI - dropdowns, toasts, the top loader -
          also picks it up), scoped to this user's own personal preference
          instead of a tenant's branding. PlatformShell only ever renders on
          Platform routes for the signed-in actor themselves, so there's no risk
          of one user's color leaking into another's session - each request
          resolves its own actor's profile independently. */}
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
      {/* Desktop sidebar. accentHex fills the rail exactly like TenantShell's
          own accent color does - same transparent-border swap so a neutral
          gray seam doesn't cut across the user's chosen color. */}
      <aside
        data-surface="night"
        className="hidden md:flex md:flex-col md:w-[68px] lg:w-[264px] md:shrink-0 border-r bg-night text-night-ink"
        style={
          accentHex
            ? { backgroundColor: accentHex, borderColor: "transparent" }
            : undefined
        }
      >
        <PlatformLogo accentTextHex={accentTextHex} />
        <PlatformSidebarNav accentTextHex={accentTextHex} />
      </aside>

      {/* Content column */}
      <div className="flex flex-1 flex-col min-w-0">
        <ShellTopBar
          accountHref="/platform/account"
          actorAvatarUrl={actorAvatarUrl}
          actorEmail={actorEmail}
          actorName={actorName}
          currentTenantSlug="platform"
          switchableTenants={switchableTenants}
          mobileNavGroups={mobileNavGroups}
          mobileNavTitle="Platform"
          mobileNavAccentColorHex={accentHex}
          mobileNavAccentTextHex={accentTextHex}
          contextSlot={
            <PlatformContextBand platformRoleSlug={platformRoleSlug} />
          }
        />
        {/* Live-caught fix: mirrors TenantShell's identical min-h-0 fix -
            without it, a tall page (e.g. the Platform audits table) grows this
            <main> past the h-dvh row's actual height instead of clipping to
            it, so this element's own overflow-y-auto scroll also scrolls
            the outer document past the shell's real height. */}
        <main className="flex-1 min-h-0 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
