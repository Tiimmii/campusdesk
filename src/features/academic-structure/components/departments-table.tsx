"use client";

import { useState } from "react";

import { AdminRowActions } from "@/components/admin/admin-row-actions";
import {
  AdminTableLoadingOverlay,
  AdminTableScrollArea,
  AdminTableShell,
} from "@/components/admin/admin-table";
import { AdminTableEmptyState } from "@/components/admin/admin-table-empty-state";
import { AdminTablePagination } from "@/components/admin/admin-table-pagination";
import { AdminTableToolbar } from "@/components/admin/admin-table-toolbar";
import { RecordDetailSheet } from "@/components/admin/record-detail-sheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  archiveDepartment,
  updateDepartment,
} from "@/features/academic-structure/actions";
import {
  fetchDepartments,
  type AcademicStructureListResult,
  type DepartmentRow,
} from "@/features/academic-structure/academic-structure-list-query";
import { statusLabel } from "@/features/academic-structure/constants";
import {
  academicStructureListHref,
  withEditParam,
  type AcademicStructureListParams,
} from "@/features/academic-structure/filters";
import { AcademicStructureRecordForm } from "@/features/academic-structure/components/academic-structure-record-form";
import { ArchiveAcademicStructureButton } from "@/features/academic-structure/components/archive-academic-structure-button";
import { useAcademicStructureList } from "@/features/academic-structure/components/use-academic-structure-list";

const ARCHIVABLE_STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
];

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant={status === "archived" ? "muted" : "default"}>
      {statusLabel(status)}
    </Badge>
  );
}

export function DepartmentsTable({
  tenantId,
  tenantSlug,
  params: initialParams,
  list: initialList,
  initialEditId,
}: {
  tenantId: string;
  tenantSlug: string;
  params: AcademicStructureListParams;
  list: AcademicStructureListResult<DepartmentRow>;
  initialEditId: string | null;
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
    refetch,
  } = useAcademicStructureList({
    tenantId,
    tenantSlug,
    initialParams,
    initialList,
    fetchList: fetchDepartments,
  });
  const [archiveTargetId, setArchiveTargetId] = useState<string | null>(null);

  // Fully client-driven edit sheet - mirrors subjects-table.tsx's exact
  // pattern (see that file's comment for why this replaced the old Link/
  // full-page-navigation approach).
  const [editTargetId, setEditTargetId] = useState<string | null>(
    initialEditId,
  );
  const editingDepartment = editTargetId
    ? (list.rows.find((row) => row.id === editTargetId) ?? null)
    : null;

  function openEdit(id: string) {
    setEditTargetId(id);
    window.history.replaceState(
      null,
      "",
      withEditParam(academicStructureListHref(tenantSlug, params), id),
    );
  }

  function closeEdit() {
    setEditTargetId(null);
    window.history.replaceState(
      null,
      "",
      academicStructureListHref(tenantSlug, params),
    );
  }

  return (
    <>
      <AdminTableToolbar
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
        filters={
          <label className="grid gap-1 text-sm font-medium">
            Status
            <select
              aria-label="Filter by status"
              className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(event) => setStatus(event.target.value)}
              value={params.status}
            >
              <option value="all">All statuses</option>
              {ARCHIVABLE_STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        }
        search={
          <label className="grid gap-1 text-sm font-medium">
            Search
            <input
              aria-label="Department name"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Department name"
              type="search"
              value={searchInput}
            />
          </label>
        }
      />
      <AdminTableShell aria-busy={isLoading} className="relative">
        {isLoading ? (
          <AdminTableLoadingOverlay label="Loading updated departments" />
        ) : null}
        <AdminTableScrollArea minWidthClassName="min-w-[560px]">
          <Table aria-label="Departments" className="border-collapse">
            <TableHeader>
              <TableRow className="border-t-0">
                <TableHead>Name</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.rows.length === 0 ? (
                <AdminTableEmptyState
                  colSpan={3}
                  description="Adjust the search or filter, or create the first department."
                  title="No departments found"
                />
              ) : (
                list.rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">{row.name}</TableCell>
                    <TableCell>
                      <StatusBadge status={row.status} />
                    </TableCell>
                    <TableCell>
                      <AdminRowActions
                        actions={[
                          {
                            label: "Edit",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  openEdit(row.id);
                                }}
                              >
                                Edit
                              </DropdownMenuItem>
                            ),
                          },
                          {
                            label: "Archive",
                            available: row.status !== "archived",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setArchiveTargetId(row.id);
                                }}
                                variant="destructive"
                              >
                                Archive
                              </DropdownMenuItem>
                            ),
                          },
                        ]}
                        label={`${row.name} actions`}
                      />
                      <ArchiveAcademicStructureButton
                        action={archiveDepartment}
                        entityLabel="department"
                        id={row.id}
                        objectLabel={row.name}
                        onOpenChange={(open) => {
                          setArchiveTargetId(open ? row.id : null);
                          if (!open) refetch();
                        }}
                        open={archiveTargetId === row.id}
                        tenantId={tenantId}
                        tenantSlug={tenantSlug}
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
        itemLabel="departments"
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        page={params.page}
        pageSize={params.pageSize}
        pageSizeOptions={[10, 50, 100]}
        totalCount={list.totalCount}
        totalPages={list.totalPages}
      />

      {editingDepartment ? (
        <RecordDetailSheet
          onClose={closeEdit}
          open
          title={editingDepartment.name}
        >
          <AcademicStructureRecordForm
            action={updateDepartment}
            fields={[
              {
                kind: "text",
                label: "Name",
                name: "name",
                defaultValue: editingDepartment.name,
              },
            ]}
            id={editingDepartment.id}
            onSuccess={refetch}
            pendingLabel="Saving department"
            submitLabel="Save department"
            tenantId={tenantId}
            tenantSlug={tenantSlug}
          />
        </RecordDetailSheet>
      ) : null}
    </>
  );
}
