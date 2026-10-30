"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";

import { useState } from "react";

import { cn, getInitials } from "@/lib/utils";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { READABLE_WHITE } from "@/lib/theme/hex-to-hsl.ts";

export type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
};

export type NavGroup = {
  label?: string;
  items: NavItem[];
};

type MobileNavSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: NavGroup[];
  title: string;
  // s12-3: mirrors TenantSidebarNav's own accentTextHex prop, so the mobile
  // drawer matches the desktop sidebar's tenant-accent fill instead of
  // staying plain white on small screens. Undefined for Platform (this
  // component is shared - Platform never passes these).
  accentColorHex?: string | null;
  accentTextHex?: string | null;
  // s12-3: the mobile drawer's header previously showed only bare text
  // (no logo/badge at all, unlike the desktop sidebar's TenantLogo) - a
  // real, reported gap ("school is not visible on mobile"). Mirrors
  // TenantLogo's own logo-image-or-initials-badge fallback.
  logoUrl?: string | null;
  // Code review fix: this component is shared with PlatformShell, and the
  // logo/initials badge above was being rendered unconditionally -
  // PlatformShell never passes logoUrl, so getInitials("Platform")
  // silently added a new "AP" badge to Platform's own mobile drawer, which
  // Resolved Decision 10 explicitly requires stay untouched. Explicit
  // opt-in (defaults false) rather than inferring intent from logoUrl
  // alone, since null legitimately means both "Platform, no badge wanted" and
  // "tenant with no logo yet, show the initials fallback".
  showBadge?: boolean;
};

function isNavItemActive(pathname: string, href: string): boolean {
  // Single-segment hrefs (e.g. "/platform", "/{tenantSlug}") require exact matching
  // to prevent the dashboard from matching all sub-routes via startsWith.
  if (href.split("/").filter(Boolean).length === 1) {
    return pathname === href;
  }
  return pathname === href || pathname.startsWith(href + "/");
}

export function MobileNavSheet({
  open,
  onOpenChange,
  groups,
  title,
  accentColorHex = null,
  accentTextHex = null,
  logoUrl = null,
  showBadge = false,
}: MobileNavSheetProps) {
  const pathname = usePathname();
  // Code review fix: a broken/expired signed logoUrl (these are Supabase
  // Storage signed URLs with a TTL) previously rendered a permanently
  // broken-image icon instead of falling back to the initials badge that
  // already exists in this same component for the "no logo" case.
  const [logoFailed, setLogoFailed] = useState(false);

  function handleNavClick() {
    onOpenChange(false);
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        className="w-[280px] p-0 flex flex-col"
        style={accentColorHex ? { backgroundColor: accentColorHex } : undefined}
      >
        <div className="flex h-14 items-center gap-2.5 border-b px-4">
          {showBadge ? (
            logoUrl && !logoFailed ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                alt=""
                className="h-7 w-auto object-contain"
                key={logoUrl}
                onError={() => setLogoFailed(true)}
                src={logoUrl}
              />
            ) : (
              <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground shadow-sm">
                {getInitials(title)}
              </span>
            )
          ) : null}
          <SheetTitle
            className="text-sm font-semibold truncate"
            style={accentTextHex ? { color: accentTextHex } : undefined}
          >
            {title}
          </SheetTitle>
        </div>
        <nav
          aria-label={`${title} navigation`}
          className="flex-1 overflow-y-auto py-3 px-2"
        >
          {groups.map((group, gi) => (
            <div key={gi} className="mb-4">
              {group.label ? (
                <p
                  className={
                    accentTextHex
                      ? "mb-1 px-2 text-xs font-semibold uppercase tracking-wider"
                      : "mb-1 px-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                  }
                  style={
                    accentTextHex
                      ? { color: accentTextHex, opacity: 0.65 }
                      : undefined
                  }
                >
                  {group.label}
                </p>
              ) : null}
              {group.items.map((item) => {
                const active = isNavItemActive(pathname, item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={handleNavClick}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                      active
                        ? "bg-primary text-primary-foreground"
                        : accentTextHex === READABLE_WHITE
                          ? "hover:bg-white/10"
                          : accentTextHex
                            ? "hover:bg-black/5"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                    style={
                      !active && accentTextHex
                        ? { color: accentTextHex }
                        : undefined
                    }
                  >
                    <item.icon className="size-4 shrink-0" />
                    {item.label}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
      </SheetContent>
    </Sheet>
  );
}
