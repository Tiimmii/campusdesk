"use client";

import {
  AdminTableLoadingOverlay,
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
  TENANT_STATUSES,
  tenantStatusLabel,
  type PlatformTenantListParams,
} from "@/features/tenants/platform-tenant-filters";
import type { PlatformTenantListResult } from "@/features/tenants/platform-tenant-list-query";
import { usePlatformTenantList } from "@/features/tenants/use-platform-tenant-list";

// Story 9.4: fixes the reported "Tenants page doesn't show all tenants" gap
// - mirrors PlatformAccessRequestTable's exact toolbar/table/pagination shape,
// the established convention for an Platform platform-level list page.

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function StatusBadge({ status }: { status: string }) {
  const variant =
    status === "active"
      ? "success"
      : status === "suspended"
        ? "destructive"
        : "outline";
  return (
    <Badge className="capitalize" variant={variant}>
      {tenantStatusLabel(status)}
    </Badge>
  );
}

export function PlatformTenantTable({
  list: initialList,
  params: initialParams,
}: {
  list: PlatformTenantListResult;
  params: PlatformTenantListParams;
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
  } = usePlatformTenantList({ initialParams, initialList });

  return (
    <section className="space-y-5" aria-labelledby="platform-tenants-heading">
      <AdminTableToolbar
        search={
          <label className="grid gap-1 text-sm font-medium">
            Search
            <input
              aria-label="Search schools"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="School name or slug"
              type="search"
              value={searchInput}
            />
          </label>
        }
        filters={
          <label className="grid gap-1 text-sm font-medium">
            Status
            <select
              aria-label="Filter by school status"
              className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(event) =>
                setStatus(event.target.value as PlatformTenantListParams["status"])
              }
              value={params.status}
            >
              <option value="all">All statuses</option>
              {TENANT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {tenantStatusLabel(status)}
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
          <AdminTableLoadingOverlay label="Loading updated schools" />
        ) : null}
        <AdminTableScrollArea>
          <Table aria-label="Platform schools" className="border-collapse">
            <TableHeader>
              <TableRow className="border-t-0">
                <TableHead aria-sort="none">School name</TableHead>
                <TableHead>School type</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Subscription</TableHead>
                <TableHead aria-sort="descending">Created</TableHead>
                <TableHead>Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.tenants.length === 0 ? (
                <AdminTableEmptyState
                  colSpan={6}
                  description="Adjust the search or filter and try again."
                  title="No schools found"
                />
              ) : (
                list.tenants.map((tenant) => (
                  <TableRow key={tenant.id}>
                    <TableCell className="font-medium">
                      {tenant.displayName}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {tenant.schoolType ?? "Not provided"}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={tenant.status} />
                    </TableCell>
                    <TableCell className="text-muted-foreground capitalize">
                      {tenant.subscriptionStatus}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDate(tenant.createdAt)}
                    </TableCell>
                    <TableCell>
                      <AdminRowActions
                        actions={[
                          {
                            label: "Open",
                            href: `/platform/tenants/${tenant.slug}`,
                          },
                        ]}
                        label={`${tenant.displayName} actions`}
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
        itemLabel="schools"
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
