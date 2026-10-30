"use client";

import { useState } from "react";

import {
  AdminTableLoadingOverlay,
  AdminTableScrollArea,
  AdminTableShell,
} from "@/components/admin/admin-table";
import { AdminTableEmptyState } from "@/components/admin/admin-table-empty-state";
import { AdminTablePagination } from "@/components/admin/admin-table-pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AUDIT_OUTCOME_VALUES,
  type AuditLogListParams,
} from "@/features/audit/filters";
import type {
  AuditFilterOption,
  AuditLogEntry,
  AuditLogListResult,
  AuditLogScope,
} from "@/features/audit/audit-log-query";
import { useAuditLogList } from "@/features/audit/use-audit-log-list";

const inputClassName =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function outcomeLabel(outcome: string) {
  return `${outcome.charAt(0).toUpperCase()}${outcome.slice(1)}`;
}

function OutcomeBadge({ outcome }: { outcome: string }) {
  const variant =
    outcome === "success"
      ? "success"
      : outcome === "failure" || outcome === "denied"
        ? "destructive"
        : "outline";
  return (
    <Badge className="capitalize" variant={variant}>
      {outcomeLabel(outcome)}
    </Badge>
  );
}

// Code review fix (live-caught, 2026-08-11): a per-row inline disclosure
// couldn't give previous/new-values jsonb enough room to be readable
// (fixed-height table row, narrow column) - a Dialog gives the diff its
// own full-size, scrollable surface instead.
function ChangesDialog({ entry }: { entry: AuditLogEntry }) {
  const [open, setOpen] = useState(false);
  const hasChanges = Boolean(entry.previousValues || entry.newValues);

  if (!hasChanges) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <Button
        className="h-7 px-2 text-xs"
        onClick={() => setOpen(true)}
        size="sm"
        type="button"
        variant="ghost"
      >
        View changes
      </Button>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Changes</DialogTitle>
          <DialogDescription>
            <code>{entry.action}</code> · {formatDateTime(entry.occurredAt)}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Previous
            </p>
            <pre className="max-h-[60vh] overflow-auto rounded-md border bg-muted/40 p-3 text-xs whitespace-pre-wrap break-words">
              {entry.previousValues
                ? JSON.stringify(entry.previousValues, null, 2)
                : "—"}
            </pre>
          </div>
          <div>
            <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              New
            </p>
            <pre className="max-h-[60vh] overflow-auto rounded-md border bg-muted/40 p-3 text-xs whitespace-pre-wrap break-words">
              {entry.newValues ? JSON.stringify(entry.newValues, null, 2) : "—"}
            </pre>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function AuditLogTable({
  basePath,
  scope,
  initialParams,
  initialList,
  filterOptions,
}: {
  basePath: string;
  scope: AuditLogScope;
  initialParams: AuditLogListParams;
  initialList: AuditLogListResult;
  filterOptions: {
    actions: string[];
    modules: AuditFilterOption[];
    entityTypes: string[];
    tenants: AuditFilterOption[];
  };
}) {
  const {
    params,
    searchInput,
    list,
    isLoading,
    setSearch,
    setFilter,
    setPage,
    setPageSize,
    reset,
  } = useAuditLogList({ basePath, scope, initialParams, initialList });

  const showTenantColumn = scope.kind === "platform";

  return (
    <section className="space-y-5" aria-labelledby="audit-log-heading">
      {/* Code review fix (live-caught, 2026-08-11): AdminTableToolbar's
          built-in search/filters 2-column grid was designed for one search
          box plus a single compact filter (its only other usage,
          platform-access-request-table.tsx) - cramming 7 filter controls into
          its "auto" second column produced overlapping, unreadable text.
          Built as a plain responsive grid instead, not via that shared
          primitive's slot system - the shared card chrome (rounded-lg
          border bg-card p-4 shadow-sm) is copied so it still looks
          consistent with every other admin table's toolbar. */}
      <div className="space-y-3 rounded-lg border bg-card p-4 shadow-sm">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="grid gap-1 text-sm font-medium sm:col-span-2">
            Actor
            <input
              aria-label="Search by actor name or email"
              className={inputClassName}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name or email"
              type="search"
              value={searchInput}
            />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Action
            <select
              aria-label="Filter by action"
              className={inputClassName}
              onChange={(event) => setFilter("action", event.target.value)}
              value={params.action}
            >
              <option value="all">All actions</option>
              {filterOptions.actions.map((action) => (
                <option key={action} value={action}>
                  {action}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Module
            <select
              aria-label="Filter by module"
              className={inputClassName}
              onChange={(event) => setFilter("moduleId", event.target.value)}
              value={params.moduleId}
            >
              <option value="all">All modules</option>
              {filterOptions.modules.map((module) => (
                <option key={module.value} value={module.value}>
                  {module.label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Entity
            <select
              aria-label="Filter by entity type"
              className={inputClassName}
              onChange={(event) => setFilter("entityType", event.target.value)}
              value={params.entityType}
            >
              <option value="all">All entities</option>
              {filterOptions.entityTypes.map((entityType) => (
                <option key={entityType} value={entityType}>
                  {entityType}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Entity ID
            <input
              aria-label="Filter by exact entity ID"
              className={inputClassName}
              onChange={(event) => setFilter("entityId", event.target.value)}
              placeholder="Exact record ID"
              type="text"
              value={params.entityId}
            />
          </label>
          {showTenantColumn ? (
            <label className="grid gap-1 text-sm font-medium">
              School
              <select
                aria-label="Filter by school"
                className={inputClassName}
                onChange={(event) => setFilter("tenantId", event.target.value)}
                value={params.tenantId}
              >
                <option value="all">All schools</option>
                {filterOptions.tenants.map((tenant) => (
                  <option key={tenant.value} value={tenant.value}>
                    {tenant.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="grid gap-1 text-sm font-medium">
            Outcome
            <select
              aria-label="Filter by outcome"
              className={inputClassName}
              onChange={(event) =>
                setFilter(
                  "outcome",
                  event.target.value as AuditLogListParams["outcome"],
                )
              }
              value={params.outcome}
            >
              <option value="all">All outcomes</option>
              {AUDIT_OUTCOME_VALUES.map((outcome) => (
                <option key={outcome} value={outcome}>
                  {outcomeLabel(outcome)}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-medium">
            From
            <input
              aria-label="Filter from date"
              className={inputClassName}
              onChange={(event) => setFilter("dateFrom", event.target.value)}
              type="date"
              value={params.dateFrom}
            />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            To
            <input
              aria-label="Filter to date"
              className={inputClassName}
              onChange={(event) => setFilter("dateTo", event.target.value)}
              type="date"
              value={params.dateTo}
            />
          </label>
        </div>
        <div className="flex justify-end">
          <Button onClick={reset} type="button" variant="outline">
            Reset
          </Button>
        </div>
      </div>

      <AdminTableShell aria-busy={isLoading} className="relative">
        {isLoading ? (
          <AdminTableLoadingOverlay label="Loading updated audit events" />
        ) : null}
        <AdminTableScrollArea>
          <Table aria-label="Audit log" className="border-collapse">
            <TableHeader>
              <TableRow className="border-t-0">
                <TableHead>Actor</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Entity</TableHead>
                <TableHead>Module</TableHead>
                {showTenantColumn ? <TableHead>School</TableHead> : null}
                <TableHead aria-sort="descending">Occurred</TableHead>
                <TableHead>Outcome</TableHead>
                <TableHead>Changes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.entries.length === 0 ? (
                <AdminTableEmptyState
                  colSpan={showTenantColumn ? 8 : 7}
                  description="Adjust the search or filters and try again."
                  title="No audit events found"
                />
              ) : (
                list.entries.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="font-medium">
                      {entry.actorDisplayName ?? entry.actorEmail ?? "System"}
                      {entry.actorDisplayName && entry.actorEmail ? (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {entry.actorEmail}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <code className="text-xs">{entry.action}</code>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {entry.entityType}
                      {entry.entityId ? (
                        <span className="block text-[10px]">
                          {entry.entityId}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {entry.moduleDisplayName ?? "Platform"}
                    </TableCell>
                    {showTenantColumn ? (
                      <TableCell className="text-muted-foreground">
                        {entry.tenantDisplayName ?? "Platform"}
                      </TableCell>
                    ) : null}
                    <TableCell className="text-muted-foreground">
                      {formatDateTime(entry.occurredAt)}
                    </TableCell>
                    <TableCell>
                      <OutcomeBadge outcome={entry.outcome} />
                    </TableCell>
                    <TableCell>
                      <ChangesDialog entry={entry} />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </AdminTableScrollArea>
      </AdminTableShell>

      <AdminTablePagination
        itemLabel="events"
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        page={params.page}
        pageSize={params.pageSize}
        pageSizeOptions={[25, 50, 100]}
        totalCount={list.totalCount}
        totalPages={list.totalPages}
      />
    </section>
  );
}
