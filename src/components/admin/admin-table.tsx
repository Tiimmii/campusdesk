import * as React from "react";

import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

type AdminTableShellProps = React.HTMLAttributes<HTMLDivElement>;

function AdminTableShell({
  children,
  className,
  ...props
}: AdminTableShellProps) {
  return (
    <div
      {...props}
      className={cn(
        "overflow-hidden rounded-lg border bg-card shadow-sm",
        className,
      )}
    >
      {children}
    </div>
  );
}

function AdminTableScrollArea({
  children,
  minWidthClassName = "min-w-[980px]",
}: {
  children: React.ReactNode;
  minWidthClassName?: string;
}) {
  return (
    <div className="overflow-x-auto">
      <div className={minWidthClassName}>{children}</div>
    </div>
  );
}

function AdminTableLoadingRows({
  columns,
  rows = 5,
}: {
  columns: number;
  rows?: number;
}) {
  return (
    <Table aria-label="Loading admin table rows">
      <TableBody>
        {Array.from({ length: rows }).map((_, rowIndex) => (
          <TableRow aria-hidden="true" key={rowIndex}>
            {Array.from({ length: columns }).map((__, cellIndex) => (
              <TableCell key={cellIndex}>
                <Skeleton className="h-4 w-full max-w-32" />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function AdminTableBulkActionsPlaceholder({
  children = "Bulk actions are unavailable until a workflow defines them.",
}: {
  children?: React.ReactNode;
}) {
  return (
    <div
      aria-disabled="true"
      className="rounded-md border border-dashed bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
    >
      {children}
    </div>
  );
}

function AdminTableLoadingOverlay({
  label = "Loading updated table data",
}: {
  label?: string;
}) {
  return (
    <div
      aria-live="polite"
      className="absolute inset-0 z-10 flex items-center justify-center bg-background/70 text-sm font-medium text-muted-foreground backdrop-blur-[1px]"
      role="status"
    >
      <span className="inline-flex items-center gap-2 rounded-md border bg-card px-3 py-2 shadow-sm">
        <Spinner label={label} />
        {label}
      </span>
    </div>
  );
}

export {
  AdminTableBulkActionsPlaceholder,
  AdminTableLoadingRows,
  AdminTableLoadingOverlay,
  AdminTableScrollArea,
  AdminTableShell,
};
