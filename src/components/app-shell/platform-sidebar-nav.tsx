"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  ClipboardList,
  Building2,
  ClipboardCheck,
  Coins,
  History,
  LineChart,
  MessageCircle,
  Users,
  Wallet,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { READABLE_WHITE } from "@/lib/theme/hex-to-hsl.ts";

type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
};

const PLATFORM_NAV_ITEMS: NavItem[] = [
  { label: "Dashboard", href: "/platform", icon: LayoutDashboard },
  {
    label: "Access Requests",
    href: "/platform/access-requests",
    icon: ClipboardList,
  },
  { label: "Schools", href: "/platform/tenants", icon: Building2 },
  // Live feedback: no in-app way to add a second Platform platform user other
  // than the dev/staging-only bootstrap CLI script. Visible to every Platform
  // platform actor per this sidebar's coarse-visibility convention - the
  // page/RPC layer enforces the real membership.manage permission check.
  { label: "Team", href: "/platform/team", icon: Users },
  // Story 9.1 - visible to every Platform platform actor per the sidebar's
  // existing coarse-visibility convention (the page itself enforces the
  // real audit.platform_read permission check, matching how the tenant
  // side's "Audits" item is visible to all admin roles while the page does
  // the fine-grained audit.read check).
  { label: "Audits", href: "/platform/audits", icon: ClipboardCheck },
  // Story 9.6 - same coarse-visibility convention as Audits above; the
  // page itself enforces isPlatformMembership.
  { label: "Analytics", href: "/platform/analytics", icon: LineChart },
  // s15-support (2026-09-03) - platform-wide commission/service-fee
  // revenue visibility. Same coarse-visibility convention; the page and
  // its RPCs both re-check isPlatformMembership/has_platform_role.
  { label: "Revenue", href: "/platform/revenue", icon: Wallet },
  // Story 11.7 - platform-wide broadcast credit pricing config. Same
  // coarse-visibility convention; the Server Action re-checks
  // broadcast_credits.grant before actually saving.
  {
    label: "Broadcast Credits",
    href: "/platform/broadcast-credits",
    icon: Coins,
  },
  // AI assistant usage, limits and switches. Visible to Platform staff like the
  // other items, but every read and write is checked in the database for the
  // super administrator role.
  { label: "Assistant", href: "/platform/assistant", icon: MessageCircle },
  // User-requested: previously only reachable from the account settings
  // page, moved to its own sidebar-linked route - matches the tenant
  // side's identical move.
  { label: "Login History", href: "/platform/login-history", icon: History },
];

function isActive(pathname: string, href: string): boolean {
  if (href === "/platform") {
    return pathname === "/platform";
  }
  return pathname === href || pathname.startsWith(href + "/");
}

// s12-6 follow-on: mirrors TenantSidebarNav's exact accentTextHex handling -
// previously missing here entirely, which is why PlatformShell's own sidebar
// accent fill left nav items an illegible default gray against a dark
// custom background (real bug, reported live: "this one color doesn't make
// sense at all"). null when no personal accent is configured - items keep
// their normal text-muted-foreground treatment against the default bg-card
// sidebar, same as before this fix.
export function PlatformSidebarNav({
  accentTextHex = null,
}: {
  accentTextHex?: string | null;
}) {
  const pathname = usePathname();

  return (
    <nav aria-label="Platform platform navigation" className="flex-1 py-3 px-2">
      {PLATFORM_NAV_ITEMS.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            title={item.label}
            aria-label={item.label}
            className={cn(
              "flex items-center gap-3 rounded-sm py-2 text-sm font-medium transition-colors duration-150 mb-0.5",
              "md:justify-center md:px-2 lg:justify-start lg:px-3",
              active
                ? accentTextHex
                  ? "bg-primary text-primary-foreground"
                  : "bg-field text-field-ink"
                : accentTextHex === READABLE_WHITE
                  ? "hover:bg-white/10"
                  : accentTextHex
                    ? "hover:bg-black/5"
                    : "text-night-muted hover:bg-night-2 hover:text-night-ink",
            )}
            style={
              !active && accentTextHex ? { color: accentTextHex } : undefined
            }
          >
            <item.icon className="size-4 shrink-0" />
            <span className="hidden lg:inline">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export function getPlatformNavGroups() {
  return [
    {
      items: PLATFORM_NAV_ITEMS,
    },
  ];
}
