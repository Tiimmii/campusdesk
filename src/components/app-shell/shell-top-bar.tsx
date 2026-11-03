"use client";

import * as React from "react";
import Link from "next/link";
import {
  Building2Icon,
  LifeBuoyIcon,
  LogOutIcon,
  MenuIcon,
  SettingsIcon,
} from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn, getInitials } from "@/lib/utils";
import {
  MobileNavSheet,
  type NavGroup,
} from "@/components/app-shell/mobile-nav-sheet";
import { CommandPalette } from "@/components/app-shell/command-palette";
import type { SwitchableTenant } from "@/lib/auth/switchable-tenants";

// Story 9.2 (AC1, Resolved Decision 8): no support-ticketing system or
// per-tenant support contact config exists anywhere in this codebase today.
// Reuses the one existing contact channel precedent (the marketing landing
// page's mailto, src/app/page.tsx) rather than inventing a second, untested
// one. campusdesk.example is a placeholder domain (RFC 2606) - swapping it
// for a real address is a business decision, not something this story
// should decide unilaterally.
const SUPPORT_MAILTO = "mailto:hello@campusdesk.example";

type ShellTopBarProps = {
  actorName: string | null;
  // Story 8.5 - the profile affordance's dropdown label (email) and account
  // settings link. actorEmail/accountHref are optional so any future
  // caller that genuinely has neither (there is none today - both
  // TenantShell and PlatformShell always have an authenticated actor with a
  // known settings route) still degrades to a name-only trigger instead of
  // a broken link.
  actorEmail?: string | null;
  actorAvatarUrl?: string | null;
  accountHref?: string | null;
  // User feedback: a person can have active memberships at more than one
  // tenant under one shared login, with no way to reach the others without
  // knowing their URL. Only rendered when there's actually somewhere else
  // to switch to (otherThanCurrent below) - a single-tenant actor's menu
  // stays exactly as it was before this.
  switchableTenants?: SwitchableTenant[];
  currentTenantSlug?: string | null;
  contextSlot?: React.ReactNode;
  // s14-4: TenantShell-only (see its own comment) - every notification this
  // engine creates is tenant-scoped, so PlatformShell never passes this.
  notificationBellSlot?: React.ReactNode;
  mobileNavGroups: NavGroup[];
  mobileNavTitle: string;
  // s12-3: forwarded straight through to MobileNavSheet so the mobile
  // drawer matches the desktop sidebar's tenant-accent fill and shows the
  // school's own logo/initials instead of bare text. Shared with
  // PlatformShell, which never passes these (stays undefined/plain).
  mobileNavAccentColorHex?: string | null;
  mobileNavAccentTextHex?: string | null;
  mobileNavLogoUrl?: string | null;
  // Code review fix: MobileNavSheet's logo/initials badge is opt-in
  // (defaults false) specifically so PlatformShell - which never sets this -
  // keeps its original no-badge mobile drawer, matching Resolved Decision
  // 10 ("nothing in this story touches any Platform file"). Only TenantShell
  // passes this.
  mobileNavShowBadge?: boolean;
  // Rework phase 1: the tenant shell has no sidebar. Its section nav sits in
  // this bar (leadingSlot), the phone drawer covers everything below lg, the
  // palette also searches people in that school, and the account menu
  // carries the viewer's personal pages. Platform passes none of these and
  // keeps its sidebar layout.
  leadingSlot?: React.ReactNode;
  // The school assistant button; absent on the Platform console.
  assistantSlot?: React.ReactNode;
  searchTenantSlug?: string | null;
  drawerBelow?: "md" | "lg";
  personalLinks?: { label: string; href: string }[];
  barStyle?: React.CSSProperties;
};

// Story 8.5: the profile affordance AC2 refers to as "the dashboard's
// existing top-bar profile affordance" - it didn't actually exist before
// this story (confirmed by reading this exact file: only a plain actorName
// text span + a bare "Sign out" link). Replaces both with a single
// DropdownMenu, avatar-triggered, shared by TenantShell and PlatformShell
// (this component is the one place both shells render their top bar).
// User-requested: signing out used to be a single click with no chance to
// back out (a plain Link straight to the /sign-out route handler). A
// confirmation dialog is deliberately NOT another DropdownMenuItem/Link -
// Radix closes the dropdown on item select regardless, so the dialog is a
// sibling of the menu, opened from the item's onSelect instead.
function SignOutConfirmDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Sign out?</DialogTitle>
          <DialogDescription>
            You&apos;ll need to sign in again to access your account.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            onClick={() => onOpenChange(false)}
            type="button"
            variant="outline"
          >
            Cancel
          </Button>
          <Button asChild variant="destructive">
            <Link href="/sign-out">Sign out</Link>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function switchableTenantHref(tenant: SwitchableTenant) {
  return tenant.tenantType === "platform" ? "/platform" : `/${tenant.slug}`;
}

function ProfileMenu({
  actorName,
  actorEmail,
  actorAvatarUrl,
  accountHref,
  switchableTenants,
  currentTenantSlug,
  personalLinks,
}: {
  personalLinks: { label: string; href: string }[];
  actorName: string | null;
  actorEmail: string | null;
  actorAvatarUrl: string | null;
  accountHref: string | null;
  switchableTenants: SwitchableTenant[];
  currentTenantSlug: string | null;
}) {
  const initials = getInitials(actorName ?? actorEmail ?? "");
  const [signOutDialogOpen, setSignOutDialogOpen] = React.useState(false);
  const otherTenants = switchableTenants.filter(
    (tenant) => tenant.slug !== currentTenantSlug,
  );

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full"
            aria-label="Open account menu"
          >
            <Avatar>
              {actorAvatarUrl ? <AvatarImage src={actorAvatarUrl} /> : null}
              <AvatarFallback>{initials || "?"}</AvatarFallback>
            </Avatar>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {actorName || actorEmail ? (
            <>
              <DropdownMenuLabel className="flex flex-col gap-0.5">
                {actorName ? (
                  <span className="truncate text-sm font-medium">
                    {actorName}
                  </span>
                ) : null}
                {actorEmail ? (
                  <span className="truncate text-xs font-normal text-muted-foreground">
                    {actorEmail}
                  </span>
                ) : null}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
            </>
          ) : null}
          {otherTenants.length > 0 ? (
            <>
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                Switch workspace
              </DropdownMenuLabel>
              {otherTenants.map((tenant) => (
                <DropdownMenuItem asChild key={tenant.tenantId}>
                  <Link href={switchableTenantHref(tenant)}>
                    <Building2Icon aria-hidden="true" />
                    {tenant.displayName}
                  </Link>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
            </>
          ) : null}
          {personalLinks.map((link) => (
            <DropdownMenuItem asChild key={link.href}>
              <Link href={link.href}>{link.label}</Link>
            </DropdownMenuItem>
          ))}
          {accountHref ? (
            <DropdownMenuItem asChild>
              <Link href={accountHref}>
                <SettingsIcon aria-hidden="true" />
                Account settings
              </Link>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            onSelect={() => setSignOutDialogOpen(true)}
            variant="destructive"
          >
            <LogOutIcon aria-hidden="true" />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <SignOutConfirmDialog
        onOpenChange={setSignOutDialogOpen}
        open={signOutDialogOpen}
      />
    </>
  );
}

export function ShellTopBar({
  actorName,
  actorEmail = null,
  actorAvatarUrl = null,
  accountHref = null,
  switchableTenants = [],
  currentTenantSlug = null,
  contextSlot,
  notificationBellSlot,
  mobileNavGroups,
  mobileNavTitle,
  mobileNavAccentColorHex = null,
  mobileNavAccentTextHex = null,
  mobileNavLogoUrl = null,
  mobileNavShowBadge = false,
  leadingSlot = null,
  assistantSlot = null,
  searchTenantSlug = null,
  drawerBelow = "md",
  personalLinks = [],
  barStyle,
}: ShellTopBarProps) {
  const [sheetOpen, setSheetOpen] = React.useState(false);

  return (
    <>
      <header
        className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-background px-4"
        style={barStyle}
      >
        {/* Mobile hamburger — hidden on md+ (tablet/desktop both show a
            persistent sidebar now: icon-only rail at md, full at lg) */}
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            "shrink-0",
            drawerBelow === "lg" ? "lg:hidden" : "md:hidden",
          )}
          aria-label="Open navigation"
          onClick={() => setSheetOpen(true)}
        >
          <MenuIcon className="size-5" />
        </Button>

        {leadingSlot}
        {/* Context slot (platform badge or tenant context band) */}
        {leadingSlot ? null : contextSlot ? (
          <div className="flex-1 min-w-0">{contextSlot}</div>
        ) : (
          <div className="flex-1" />
        )}

        {/* Search, support, theme toggle, profile affordance */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <CommandPalette
            groups={mobileNavGroups}
            tenantSlug={searchTenantSlug}
            assistantAvailable={Boolean(assistantSlot)}
          />
          {assistantSlot}
          {notificationBellSlot}
          <Button
            asChild
            size="icon"
            variant="ghost"
            className="hidden sm:inline-flex"
            aria-label="Contact support"
          >
            <a href={SUPPORT_MAILTO}>
              <LifeBuoyIcon className="size-4" />
            </a>
          </Button>
          <div className="hidden sm:block">
            <ThemeToggle />
          </div>
          <ProfileMenu
            accountHref={accountHref}
            actorAvatarUrl={actorAvatarUrl}
            actorEmail={actorEmail}
            actorName={actorName}
            currentTenantSlug={currentTenantSlug}
            personalLinks={personalLinks}
            switchableTenants={switchableTenants}
          />
        </div>
      </header>

      <MobileNavSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        groups={mobileNavGroups}
        title={mobileNavTitle}
        accentColorHex={mobileNavAccentColorHex}
        accentTextHex={mobileNavAccentTextHex}
        logoUrl={mobileNavLogoUrl}
        showBadge={mobileNavShowBadge}
      />
    </>
  );
}
