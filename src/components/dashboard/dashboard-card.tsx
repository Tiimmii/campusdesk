import * as React from "react";
import Link from "next/link";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

// Story 9.3: mirrors AdminRowAction's exact field names/semantics
// (src/components/admin/admin-row-actions.tsx) - a card has exactly one
// action, not a list, so this isn't the same type, but reuses the same
// hide-vs-explain mechanism: available === false means "not rendered at
// all," a truthy disabledReason means "rendered, disabled, with an
// explanation." A developer who already knows AdminRowActions needs zero
// new mental model.
export type DashboardCardAction = {
  label: string;
  href: string;
  available?: boolean;
  disabledReason?: string;
};

export type DashboardCardProps = {
  // The metric - the only required slot. title is the label ("Active
  // students"), value is the number/formatted string itself.
  title: React.ReactNode;
  value: React.ReactNode;
  // Deliberately ReactNode, not a rigid string/enum - Story 9.4/9.5's
  // actual scope/freshness needs aren't known yet (a scope might be "This
  // tenant," "Your assigned levels," or a tenant name; freshness might be a
  // relative timestamp via formatRelativeFreshness, a Badge, or omitted).
  scope?: React.ReactNode;
  freshness?: React.ReactNode;
  action?: DashboardCardAction;
  // Rendered only when the consuming page explicitly passes it - this
  // component has zero knowledge of which roles count as "authorized
  // configuration users" (today, the tenant nav builder's own admin-role
  // allowlist). That decision belongs to whichever page composes the
  // actual dashboard, keeping this primitive reusable across
  // Platform/staff/parent/student dashboards, none of which share a role
  // taxonomy.
  moduleStateNotice?: React.ReactNode;
  // AC3: reuses AdminTableLoadingOverlay's exact established shape
  // (absolute overlay over a relatively-positioned, fixed-min-height
  // container) so a card never reflows during an in-place refresh.
  isLoading?: boolean;
  className?: string;
};

function DashboardCardActionSlot({ action }: { action: DashboardCardAction }) {
  const reasonId = React.useId();

  if (action.available === false) {
    return null;
  }

  if (action.disabledReason) {
    // Review fix: AdminRowActions' own disabled state uses a real
    // interactive DropdownMenuItem (disabled + aria-disabled), not a bare
    // span - a span carries no interactive semantics for assistive tech.
    // A disabled native <button> is properly announced by every screen
    // reader, matching what "mirrors AdminRowAction's exact semantics"
    // actually requires.
    return (
      <div>
        <button
          aria-describedby={reasonId}
          className="text-sm font-medium text-muted-foreground"
          disabled
          type="button"
        >
          {action.label}
        </button>
        <p
          className="disabled-reason mt-1 text-xs leading-5 text-muted-foreground"
          id={reasonId}
        >
          {action.disabledReason}
        </p>
      </div>
    );
  }

  return (
    <Link
      className="text-sm font-medium text-primary hover:underline"
      href={action.href}
    >
      {action.label}
    </Link>
  );
}

export function DashboardCard({
  title,
  value,
  scope,
  freshness,
  action,
  moduleStateNotice,
  isLoading = false,
  className,
}: DashboardCardProps) {
  return (
    // Review fix: an earlier version also clipped overflow here, which cut
    // off the action link's focus-visible ring near the card's bottom edge
    // - dropped in favor of `relative` alone (the loading overlay below
    // still covers the content correctly; only the card's own
    // square-vs-rounded corner pixels are very marginally less precise
    // while loading, an acceptable trade for not clipping keyboard focus
    // indicators).
    <Card
      className={cn(
        "relative gap-3 rounded-none border-0 border-t-2 border-foreground bg-transparent py-4",
        className,
      )}
    >
      <CardHeader>
        <CardTitle className="text-base font-semibold">{title}</CardTitle>
      </CardHeader>
      {/* Review fix: inert while loading, so the action link underneath the
          overlay can't be focused/activated by keyboard or announced by
          assistive tech while its data may be stale/mid-refresh. */}
      <CardContent className="min-h-[104px] space-y-2" inert={isLoading}>
        <p className="font-display text-5xl font-extrabold leading-none tracking-[-0.03em] tabular-nums motion-reduce:transition-none">
          {value}
        </p>
        {/* Review fix: scope/freshness/moduleStateNotice use != null, not a
            truthy check - a valid ReactNode value of 0 or "" would
            otherwise silently fail to render. */}
        {scope != null ? (
          <p className="text-xs text-muted-foreground">{scope}</p>
        ) : null}
        {freshness != null ? (
          <div className="text-xs text-muted-foreground">{freshness}</div>
        ) : null}
        {action ? <DashboardCardActionSlot action={action} /> : null}
        {moduleStateNotice != null ? (
          <div className="mt-2 rounded-sm border border-dashed bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            {moduleStateNotice}
          </div>
        ) : null}
      </CardContent>
      {isLoading ? (
        <div
          aria-live="polite"
          className="absolute inset-0 z-10 flex items-center justify-center bg-background/70 text-sm font-medium text-muted-foreground backdrop-blur-[1px]"
          role="status"
        >
          <span className="inline-flex items-center gap-2 rounded-md border bg-card px-3 py-2 shadow-sm">
            <Spinner label="Loading updated dashboard data" />
            Loading updated dashboard data
          </span>
        </div>
      ) : null}
    </Card>
  );
}
