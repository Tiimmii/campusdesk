import * as React from "react";

import { TableCell, TableRow } from "@/components/ui/table";

function AdminTableEmptyState({
  colSpan,
  title,
  description,
  action,
}: {
  colSpan: number;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <TableRow>
      <TableCell className="px-4 py-10 text-center" colSpan={colSpan}>
        <div className="mx-auto max-w-md space-y-3">
          <p className="text-sm font-medium text-foreground">{title}</p>
          {description ? (
            <p className="text-sm text-muted-foreground">{description}</p>
          ) : null}
          {action ? <div className="flex justify-center">{action}</div> : null}
        </div>
      </TableCell>
    </TableRow>
  );
}

export { AdminTableEmptyState };
