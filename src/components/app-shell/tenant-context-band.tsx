import { cn } from "@/lib/utils";
import {
  formatRoleSlug,
  summarizeMembershipScope,
} from "@/lib/tenant/context-band-format";

export type TenantStatus = "active" | "suspended" | "setup" | "archived";

type TenantContextBandProps = {
  tenantName: string;
  tenantStatus: TenantStatus;
  roleSlug: string | null;
  // Story 9.2 (AC1): membership.scope was already resolved server-side but
  // never reached this band. Only rendered when it's actually restrictive
  // (summarizeMembershipScope returns "Unrestricted" for the common
  // admin/accountant case) - showing "· Unrestricted" on every single page
  // for every unrestricted user would be pure chrome noise.
  scope: Record<string, unknown>;
};

const STATUS_CONFIG: Record<
  TenantStatus,
  { label: string; className: string }
> = {
  active: {
    label: "Active",
    // Story 8.1: token-driven (bg-success/10 text-success) instead of the
    // old hand-paired light/dark Tailwind palette literals - --success
    // already resolves differently under .dark, so one className now
    // covers both themes.
    className: "bg-success/10 text-success",
  },
  suspended: {
    label: "Suspended",
    className: "bg-warning/10 text-warning",
  },
  setup: { label: "Setup", className: "bg-muted text-muted-foreground" },
  archived: { label: "Archived", className: "bg-muted text-muted-foreground" },
};

export function TenantContextBand({
  tenantName,
  tenantStatus,
  roleSlug,
  scope,
}: TenantContextBandProps) {
  const config = STATUS_CONFIG[tenantStatus] ?? STATUS_CONFIG.setup;
  const scopeSummary = summarizeMembershipScope(scope);
  const showScope = scopeSummary !== "Unrestricted";

  return (
    <div className="flex items-center gap-2 min-w-0">
      <span className="text-sm font-semibold truncate">{tenantName}</span>
      <span
        className={cn(
          "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium",
          config.className,
        )}
      >
        {config.label}
      </span>
      {roleSlug ? (
        <>
          <span className="text-muted-foreground text-xs">·</span>
          <span className="text-xs text-muted-foreground truncate">
            {formatRoleSlug(roleSlug)}
          </span>
        </>
      ) : null}
      {showScope ? (
        <>
          <span className="text-muted-foreground text-xs">·</span>
          <span className="text-xs text-muted-foreground truncate">
            {scopeSummary}
          </span>
        </>
      ) : null}
    </div>
  );
}
