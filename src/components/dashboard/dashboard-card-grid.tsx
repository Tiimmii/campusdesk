import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

// Story 9.3: Finance's metric-card row uses sm:grid-cols-3
// (finance-dashboard.tsx) and Examinations' uses sm:grid-cols-2
// lg:grid-cols-4 (examinations-dashboard.tsx) - two independently-chosen,
// slightly different breakpoints for the same shape of content. This picks
// one deliberate middle ground (not a copy of either) so Story 9.4/9.5
// share a single agreed default instead of each guessing again.
export function DashboardCardGrid({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("grid gap-4 sm:grid-cols-2 lg:grid-cols-3", className)}>
      {children}
    </div>
  );
}
