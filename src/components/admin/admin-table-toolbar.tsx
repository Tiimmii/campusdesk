import * as React from "react";

import { cn } from "@/lib/utils";

function AdminTableToolbar({
  search,
  filters,
  actions,
  bulkActions,
  className,
}: {
  search?: React.ReactNode;
  filters?: React.ReactNode;
  actions?: React.ReactNode;
  bulkActions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-lg border bg-card p-4 shadow-sm", className)}>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
          {search}
          {filters ? (
            <div className="flex flex-wrap items-end gap-3">{filters}</div>
          ) : null}
        </div>
        {actions ? <div className="flex items-end gap-2">{actions}</div> : null}
      </div>
      {bulkActions ? <div className="mt-3">{bulkActions}</div> : null}
    </div>
  );
}

export { AdminTableToolbar };
