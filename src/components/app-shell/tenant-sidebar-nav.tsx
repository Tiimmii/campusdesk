"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";
import { READABLE_WHITE } from "@/lib/theme/hex-to-hsl.ts";
import {
  buildTenantNavGroups,
  type TenantNavGroup,
} from "@/components/app-shell/tenant-nav-groups";

function isActive(pathname: string, href: string, tenantSlug: string): boolean {
  const dashboardHref = `/${tenantSlug}`;
  if (href === dashboardHref) {
    return pathname === dashboardHref;
  }
  return pathname === href || pathname.startsWith(href + "/");
}

type TenantSidebarNavProps = {
  tenantSlug: string;
  activeModuleSlugs: string[];
  roleTemplateSlug: string | null;
  // Bug fix: a module tab used to render for anyone on a tenant with that
  // module active, regardless of the viewer's own permissions - threaded
  // through so buildTenantNavGroups can gate each module item the same way
  // that module's own landing page already does.
  permissionCodes: string[];
  // s12-3: contrast-safe text color computed from the tenant's accentColor
  // sidebar fill (TenantShell). null when no accentColor is configured -
  // group labels/inactive items keep their normal text-muted-foreground
  // treatment against the default bg-card sidebar (AC4).
  accentTextHex?: string | null;
};

export function TenantSidebarNav({
  tenantSlug,
  activeModuleSlugs,
  roleTemplateSlug,
  permissionCodes,
  accentTextHex = null,
}: TenantSidebarNavProps) {
  const pathname = usePathname();
  const groups: TenantNavGroup[] = buildTenantNavGroups(
    tenantSlug,
    activeModuleSlugs,
    roleTemplateSlug,
    permissionCodes,
  );

  return (
    <nav
      aria-label="School workspace navigation"
      className="flex-1 overflow-y-auto py-3 px-2"
    >
      {groups.map((group, gi) => (
        <div key={gi} className="mb-4">
          {group.label ? (
            <p
              className={cn(
                "mb-1 px-2 text-sm hidden lg:block",
                !accentTextHex && "text-night-muted",
              )}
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
            const active = isActive(pathname, item.href, tenantSlug);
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
                  !active && accentTextHex
                    ? { color: accentTextHex }
                    : undefined
                }
              >
                <item.icon className="size-4 shrink-0" />
                <span className="hidden lg:inline">{item.label}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
