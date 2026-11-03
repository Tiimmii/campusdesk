"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDownIcon } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn, getInitials } from "@/lib/utils";
import {
  formatRoleSlug,
  summarizeMembershipScope,
} from "@/lib/tenant/context-band-format";
import type {
  TenantNav,
  TenantNavItem,
} from "@/components/app-shell/tenant-nav-groups";
import type { TenantStatus } from "@/components/app-shell/tenant-context-band";

const STATUS_LABEL: Record<TenantStatus, string> = {
  active: "Active",
  suspended: "Suspended",
  setup: "Being set up",
  archived: "Archived",
};

function isActive(pathname: string, href: string, tenantSlug: string) {
  if (href === `/${tenantSlug}`) return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

// The school's mark and name open the school menu: who you are here, and
// the school's setup pages. Replaces the sidebar's logo block and the old
// context band.
function SchoolMenu({
  tenantSlug,
  tenantName,
  tenantStatus,
  roleSlug,
  scope,
  logoUrl,
  setup,
  accentTextHex,
}: {
  tenantSlug: string;
  tenantName: string;
  tenantStatus: TenantStatus;
  roleSlug: string | null;
  scope: Record<string, unknown>;
  logoUrl: string | null;
  setup: TenantNavItem[];
  accentTextHex: string | null;
}) {
  const [logoFailed, setLogoFailed] = useState(false);
  const scopeSummary = summarizeMembershipScope(scope);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="flex min-w-0 items-center gap-2.5 rounded-sm py-1 pr-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={accentTextHex ? { color: accentTextHex } : undefined}
      >
        {logoUrl && !logoFailed ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            alt=""
            className="h-7 w-auto max-w-[5rem] object-contain"
            key={logoUrl}
            onError={() => setLogoFailed(true)}
            src={logoUrl}
          />
        ) : (
          <span className="flex size-7 shrink-0 items-center justify-center rounded-sm bg-field text-xs font-bold text-field-ink">
            {getInitials(tenantName)}
          </span>
        )}
        <span className="truncate font-display text-base font-extrabold">
          {tenantName}
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className="size-4 shrink-0 opacity-60"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="flex flex-col gap-0.5">
          <span className="truncate font-semibold">{tenantName}</span>
          {roleSlug ? (
            <span className="text-xs font-normal text-muted-foreground">
              Signed in as {formatRoleSlug(roleSlug)}
            </span>
          ) : null}
          <span className="text-xs font-normal text-muted-foreground">
            Workspace{" "}
            {(STATUS_LABEL[tenantStatus] ?? "Being set up").toLowerCase()}
          </span>
          {scopeSummary !== "Unrestricted" ? (
            <span className="text-xs font-normal text-muted-foreground">
              Scope: {scopeSummary}
            </span>
          ) : null}
        </DropdownMenuLabel>
        {setup.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            {setup.map((item) => (
              <DropdownMenuItem asChild key={item.href}>
                <Link href={item.href}>
                  <item.icon aria-hidden="true" />
                  {item.label}
                </Link>
              </DropdownMenuItem>
            ))}
          </>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={`/${tenantSlug}`}>Back to Today</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SectionLink({
  item,
  active,
  accentTextHex,
}: {
  item: TenantNavItem;
  active: boolean;
  accentTextHex: string | null;
}) {
  return (
    <Link
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex h-14 items-center px-3 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        "after:absolute after:inset-x-3 after:bottom-0 after:h-[3px] after:origin-left after:scale-x-0 after:bg-primary after:transition-transform after:duration-200",
        active
          ? "after:scale-x-100"
          : accentTextHex
            ? "opacity-75 hover:opacity-100"
            : "text-muted-foreground hover:text-foreground",
      )}
      href={item.href}
      style={accentTextHex ? { color: accentTextHex } : undefined}
    >
      {item.label}
    </Link>
  );
}

export function TenantTopNav({
  tenantSlug,
  tenantName,
  tenantStatus,
  roleSlug,
  scope,
  logoUrl,
  nav,
  accentTextHex,
}: {
  tenantSlug: string;
  tenantName: string;
  tenantStatus: TenantStatus;
  roleSlug: string | null;
  scope: Record<string, unknown>;
  logoUrl: string | null;
  nav: TenantNav;
  accentTextHex: string | null;
}) {
  const pathname = usePathname();
  const moreActive = nav.more.some((item) =>
    isActive(pathname, item.href, tenantSlug),
  );

  return (
    <div className="flex min-w-0 flex-1 items-center gap-6">
      <SchoolMenu
        accentTextHex={accentTextHex}
        logoUrl={logoUrl}
        roleSlug={roleSlug}
        scope={scope}
        setup={nav.setup}
        tenantName={tenantName}
        tenantSlug={tenantSlug}
        tenantStatus={tenantStatus}
      />
      <nav aria-label="School sections" className="hidden items-center lg:flex">
        {nav.primary.map((item) => (
          <SectionLink
            accentTextHex={accentTextHex}
            active={isActive(pathname, item.href, tenantSlug)}
            item={item}
            key={item.href}
          />
        ))}
        {nav.more.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              className={cn(
                "flex h-14 items-center gap-1 px-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                moreActive || accentTextHex
                  ? ""
                  : "text-muted-foreground hover:text-foreground",
              )}
              style={accentTextHex ? { color: accentTextHex } : undefined}
            >
              More
              <ChevronDownIcon
                aria-hidden="true"
                className="size-4 opacity-60"
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {nav.more.map((item) => (
                <DropdownMenuItem asChild key={item.href}>
                  <Link href={item.href}>
                    <item.icon aria-hidden="true" />
                    {item.label}
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </nav>
    </div>
  );
}
