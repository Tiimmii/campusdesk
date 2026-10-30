"use client";

import {
  AdminTableBulkActionsPlaceholder,
  AdminTableLoadingOverlay,
  AdminTableLoadingRows,
  AdminTableScrollArea,
  AdminTableShell,
} from "@/components/admin/admin-table";
import { AdminTableEmptyState } from "@/components/admin/admin-table-empty-state";
import { AdminTablePagination } from "@/components/admin/admin-table-pagination";
import { AdminRowActions } from "@/components/admin/admin-row-actions";
import { AdminTableToolbar } from "@/components/admin/admin-table-toolbar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ACCESS_REQUEST_STATUSES,
  statusLabel,
  type AccessRequestListParams,
} from "@/features/access-requests/platform-filters";
import type { PlatformAccessRequestListResult } from "@/features/access-requests/platform-queries";
import { usePlatformAccessRequestList } from "@/features/access-requests/use-platform-access-request-list";

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatStudentCount(value: number | null) {
  return typeof value === "number" ? value.toLocaleString() : "Not provided";
}

function ModulesSummary({ modules }: { modules: string[] }) {
  if (modules.length === 0) {
    return <span className="text-muted-foreground">None selected</span>;
  }

  return (
    <div className="flex max-w-md flex-wrap gap-1.5">
      {modules.map((module) => (
        <span
          className="rounded-md border bg-muted px-2 py-1 text-xs text-muted-foreground"
          key={module}
        >
          {module}
        </span>
      ))}
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  return <Badge className="capitalize">{statusLabel(status)}</Badge>;
}

export function PlatformAccessRequestTableLoading() {
  return (
    <AdminTableShell>
      <AdminTableScrollArea>
        <AdminTableLoadingRows columns={9} rows={5} />
      </AdminTableScrollArea>
    </AdminTableShell>
  );
}

export function PlatformAccessRequestTable({
  list: initialList,
  params: initialParams,
}: {
  list: PlatformAccessRequestListResult;
  params: AccessRequestListParams;
}) {
  const {
    params,
    searchInput,
    list,
    isLoading,
    setSearch,
    setStatus,
    setPage,
    setPageSize,
    reset,
  } = usePlatformAccessRequestList({ initialParams, initialList });

  return (
    <section className="space-y-5" aria-labelledby="access-requests-heading">
      <AdminTableToolbar
        bulkActions={
          <AdminTableBulkActionsPlaceholder>
            Bulk access-request actions are unavailable until a workflow defines
            them.
          </AdminTableBulkActionsPlaceholder>
        }
        search={
          <label className="grid gap-1 text-sm font-medium">
            Search
            <input
              aria-label="Search access requests"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="School, contact, or email"
              type="search"
              value={searchInput}
            />
          </label>
        }
        filters={
          <label className="grid gap-1 text-sm font-medium">
            Status
            <select
              aria-label="Filter by request status"
              className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(event) =>
                setStatus(
                  event.target.value as AccessRequestListParams["status"],
                )
              }
              value={params.status}
            >
              <option value="all">All statuses</option>
              {ACCESS_REQUEST_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {statusLabel(status)}
                </option>
              ))}
            </select>
          </label>
        }
        actions={
          <Button
            className="w-full md:w-auto"
            onClick={reset}
            type="button"
            variant="outline"
          >
            Reset
          </Button>
        }
      />

      <AdminTableShell aria-busy={isLoading} className="relative">
        {isLoading ? (
          <AdminTableLoadingOverlay label="Loading updated access requests" />
        ) : null}
        <AdminTableScrollArea>
          <Table
            aria-label="Platform access request review queue"
            className="border-collapse"
          >
            <TableHeader>
              <TableRow className="border-t-0">
                <TableHead aria-sort="none">School name</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>School type</TableHead>
                <TableHead>Students</TableHead>
                <TableHead>Modules</TableHead>
                <TableHead aria-sort="descending">Submitted</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.requests.length === 0 ? (
                <AdminTableEmptyState
                  colSpan={9}
                  description="Adjust the search or filter and try again."
                  title="No access requests found"
                />
              ) : (
                list.requests.map((request) => (
                  <TableRow key={request.id}>
                    <TableCell className="font-medium">
                      {request.schoolName}
                    </TableCell>
                    <TableCell>{request.contactName}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {request.contactEmail}
                    </TableCell>
                    <TableCell>
                      {request.schoolType ?? "Not provided"}
                    </TableCell>
                    <TableCell>
                      {formatStudentCount(request.estimatedStudentCount)}
                    </TableCell>
                    <TableCell>
                      <ModulesSummary modules={request.modulesOfInterest} />
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDate(request.createdAt)}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={request.status} />
                    </TableCell>
                    <TableCell>
                      <AdminRowActions
                        actions={[
                          {
                            label: "Open",
                            href: `/platform/access-requests/${request.id}`,
                          },
                        ]}
                        label={`${request.schoolName} actions`}
                      />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </AdminTableScrollArea>
      </AdminTableShell>

      <AdminTablePagination
        itemLabel="requests"
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        page={params.page}
        pageSize={params.pageSize}
        pageSizeOptions={[10, 50, 100]}
        totalCount={list.totalCount}
        totalPages={list.totalPages}
      />
    </section>
  );
}
