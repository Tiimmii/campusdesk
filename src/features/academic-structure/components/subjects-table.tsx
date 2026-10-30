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
  archiveSubject,
  updateSubject,
} from "@/features/academic-structure/actions";
import {
  fetchSubjects,
  type AcademicStructureListResult,
  type SubjectRow,
} from "@/features/academic-structure/academic-structure-list-query";
import { statusLabel } from "@/features/academic-structure/constants";
import {
  academicStructureListHref,
  withEditParam,
  type AcademicStructureListParams,
} from "@/features/academic-structure/filters";
import { AcademicStructureRecordForm } from "@/features/academic-structure/components/academic-structure-record-form";
import { ArchiveAcademicStructureButton } from "@/features/academic-structure/components/archive-academic-structure-button";
import { SubjectEnrollmentDialog } from "@/features/academic-structure/components/subject-enrollment-dialog";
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

export function SubjectsTable({
  tenantId,
  tenantSlug,
  params: initialParams,
  list: initialList,
  emptyDescription,
  departmentOptions,
  initialEditId,
}: {
  tenantId: string;
  tenantSlug: string;
  params: AcademicStructureListParams;
  list: AcademicStructureListResult<SubjectRow>;
  emptyDescription: string;
  departmentOptions: { value: string; label: string }[];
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
    fetchList: fetchSubjects,
  });
  const [archiveTargetId, setArchiveTargetId] = useState<string | null>(null);
  // Story 3.6, Scope Decision 8 - lives on this existing Subjects surface
  // rather than a new nav entry. Always shown (not permission-gated here)
  // matching this table's own existing Edit/Archive precedent, which also
  // relies on the Server Action's own re-check rather than hiding the
  // control client-side.
  const [enrollmentTargetId, setEnrollmentTargetId] = useState<string | null>(
    null,
  );

  // Fully client-driven edit sheet - no `?edit=<id>` server round trip to
  // open it (the row is already in list.rows, this table's own
  // client-fetched data). Mirrors staff-records-table.tsx's exact pattern
  // - see that file's comment for why this replaced the old Link/
  // full-page-navigation approach: a real modal is what "Edit" should
  // open, not an inline form swap further down the page that's easy to
  // miss entirely.
  const [editTargetId, setEditTargetId] = useState<string | null>(
    initialEditId,
  );
  const editingSubject = editTargetId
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
              aria-label="Subject name"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Subject name"
              type="search"
              value={searchInput}
            />
          </label>
        }
      />
      <AdminTableShell aria-busy={isLoading} className="relative">
        {isLoading ? (
          <AdminTableLoadingOverlay label="Loading updated subjects" />
        ) : null}
        <AdminTableScrollArea minWidthClassName="min-w-[720px]">
          <Table aria-label="Subjects" className="border-collapse">
            <TableHeader>
              <TableRow className="border-t-0">
                <TableHead>Name</TableHead>
                <TableHead>Department</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.rows.length === 0 ? (
                <AdminTableEmptyState
                  colSpan={4}
                  description={emptyDescription}
                  title="No subjects found"
                />
              ) : (
                list.rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">{row.name}</TableCell>
                    <TableCell>{row.departmentName ?? "Not set"}</TableCell>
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
                            label: "Manage enrollment",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setEnrollmentTargetId(row.id);
                                }}
                              >
                                Manage enrollment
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
                      {enrollmentTargetId === row.id ? (
                        <SubjectEnrollmentDialog
                          onOpenChange={(open) => {
                            if (!open) setEnrollmentTargetId(null);
                          }}
                          open={enrollmentTargetId === row.id}
                          subjectId={row.id}
                          subjectName={row.name}
                          tenantId={tenantId}
                          tenantSlug={tenantSlug}
                        />
                      ) : null}
                      <ArchiveAcademicStructureButton
                        action={archiveSubject}
                        entityLabel="subject"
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
        itemLabel="subjects"
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        page={params.page}
        pageSize={params.pageSize}
        pageSizeOptions={[10, 50, 100]}
        totalCount={list.totalCount}
        totalPages={list.totalPages}
      />

      {editingSubject ? (
        <RecordDetailSheet onClose={closeEdit} open title={editingSubject.name}>
          <AcademicStructureRecordForm
            action={updateSubject}
            fields={[
              {
                kind: "text",
                label: "Name",
                name: "name",
                defaultValue: editingSubject.name,
              },
              {
                kind: "select",
                label: "Department",
                name: "departmentId",
                defaultValue: editingSubject.departmentId ?? "",
                options: departmentOptions,
              },
            ]}
            id={editingSubject.id}
            onSuccess={refetch}
            pendingLabel="Saving subject"
            submitLabel="Save subject"
            tenantId={tenantId}
            tenantSlug={tenantSlug}
          />
        </RecordDetailSheet>
      ) : null}
    </>
  );
}
