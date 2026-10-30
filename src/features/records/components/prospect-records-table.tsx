"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";

import { AdminRowActions } from "@/components/admin/admin-row-actions";
import {
  AdminTableLoadingOverlay,
  AdminTableScrollArea,
  AdminTableShell,
} from "@/components/admin/admin-table";
import { AdminTableEmptyState } from "@/components/admin/admin-table-empty-state";
import { AdminTablePagination } from "@/components/admin/admin-table-pagination";
import { AdminTableToolbar } from "@/components/admin/admin-table-toolbar";
import { BulkActionConfirmDialog } from "@/components/admin/bulk-action-confirm-dialog";
import { BulkSelectionToolbar } from "@/components/admin/bulk-selection-toolbar";
import { RecordDetailSheet } from "@/components/admin/record-detail-sheet";
import { useBulkRowSelection } from "@/components/admin/use-bulk-row-selection";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getInitials } from "@/lib/utils";
import { withEditParam } from "@/features/records/filters";
import {
  bulkArchiveProspects,
  updateProspect,
} from "@/features/records/prospect-actions";
import {
  PROSPECT_ELIGIBILITY_STATUS_VALUES,
  PROSPECT_STATUS_OPTIONS,
  prospectEligibilityStatusLabel,
  prospectStatusLabel,
} from "@/features/records/prospect-constants";
import {
  prospectListHref,
  type ProspectListParams,
} from "@/features/records/prospect-filters";
import type {
  ProspectListResult,
  ProspectRow,
} from "@/features/records/prospect-queries";
import {
  fetchProspectConversionOptions,
  type ProspectConversionOptions,
} from "@/features/records/prospect-conversion-query";
import { ArchiveProspectButton } from "@/features/records/components/archive-prospect-button";
import { DeleteProspectButton } from "@/features/records/components/delete-prospect-button";
import { LinkProspectGuardianForm } from "@/features/records/components/link-prospect-guardian-form";
import { ProspectPhotoDialog } from "@/features/records/components/prospect-photo-dialog";
import { ProspectRecordForm } from "@/features/records/components/prospect-record-form";
import { UnlinkProspectGuardianButton } from "@/features/records/components/unlink-prospect-guardian-button";
import { useProspectList } from "@/features/records/components/use-prospect-list";
import { useSignedPhotoUrls } from "@/features/records/use-signed-photo-urls";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { ProspectConversionDialog } from "@/features/admissions/components/prospect-conversion-dialog";

const ELIGIBILITY_OPTIONS = PROSPECT_ELIGIBILITY_STATUS_VALUES.map((value) => ({
  value,
  label: prospectEligibilityStatusLabel(value),
}));

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant={status === "archived" ? "muted" : "default"}>
      {prospectStatusLabel(status)}
    </Badge>
  );
}

export function ProspectRecordsTable({
  tenantId,
  tenantSlug,
  params: initialParams,
  list: initialList,
  canManageProspects,
  canManageGuardianLinks,
  guardianOptions: allGuardianOptions,
  initialEditId,
  admissionsModuleActive,
  canConvert,
  canManageStudents,
  conversionScope,
}: {
  tenantId: string;
  tenantSlug: string;
  params: ProspectListParams;
  list: ProspectListResult;
  canManageProspects: boolean;
  canManageGuardianLinks: boolean;
  guardianOptions: { value: string; label: string }[];
  initialEditId: string | null;
  admissionsModuleActive: boolean;
  canConvert: boolean;
  canManageStudents: boolean;
  conversionScope: Record<string, unknown>;
}) {
  const {
    params,
    searchInput,
    list,
    isLoading,
    setSearch,
    setStatus,
    setSort,
    setPage,
    setPageSize,
    reset,
    refetch,
  } = useProspectList({ tenantId, tenantSlug, initialParams, initialList });

  const avatarUrls = useSignedPhotoUrls(
    "prospect-photos",
    list.rows.map((row) => row.photoPath),
  );

  const [archiveTargetId, setArchiveTargetId] = useState<string | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [bulkArchiveOpen, setBulkArchiveOpen] = useState(false);
  const [isBulkArchiving, startBulkArchive] = useTransition();
  const [photoTarget, setPhotoTarget] = useState<ProspectRow | null>(null);
  // Separate from photoTarget (the row-dropdown trigger) so the edit
  // sheet's own "Edit photo" trigger never collides with a row's dialog
  // both being open=true for the same prospect at once - mirrors
  // student-records-table.tsx's identical pattern.
  const [isEditSheetPhotoOpen, setEditSheetPhotoOpen] = useState(false);

  const [convertTargetId, setConvertTargetId] = useState<string | null>(null);
  const [convertOptions, setConvertOptions] =
    useState<ProspectConversionOptions | null>(null);
  const convertTarget = convertTargetId
    ? (list.rows.find((row) => row.id === convertTargetId) ?? null)
    : null;

  // Fetched only once a specific prospect is targeted for conversion - this
  // data (placement options, account requirement, guardian links) isn't
  // needed for the table itself, so there's no reason to load it for every
  // row up front.
  useEffect(() => {
    if (!convertTargetId) {
      setConvertOptions(null);
      return;
    }
    let cancelled = false;
    fetchProspectConversionOptions(
      createBrowserSupabaseClient(),
      tenantId,
      convertTargetId,
      conversionScope,
      canManageStudents,
    ).then((options) => {
      if (!cancelled) setConvertOptions(options);
    });
    return () => {
      cancelled = true;
    };
  }, [convertTargetId, tenantId, conversionScope, canManageStudents]);

  const [editTargetId, setEditTargetId] = useState<string | null>(
    initialEditId,
  );
  const editingProspect =
    canManageProspects && editTargetId
      ? (list.rows.find(
          (row) => row.id === editTargetId && row.status !== "archived",
        ) ?? null)
      : null;
  const editRequestedButNotFound =
    canManageProspects && Boolean(editTargetId) && !editingProspect;
  const linkedGuardianIds = new Set(
    editingProspect?.guardians.map((link) => link.guardianId) ?? [],
  );
  const guardianOptions = allGuardianOptions.filter(
    (option) => !linkedGuardianIds.has(option.value),
  );

  function openEdit(id: string) {
    setEditTargetId(id);
    window.history.replaceState(
      null,
      "",
      withEditParam(prospectListHref(tenantSlug, params), id),
    );
  }

  function closeEdit() {
    setEditTargetId(null);
    setEditSheetPhotoOpen(false);
    window.history.replaceState(null, "", prospectListHref(tenantSlug, params));
  }

  const bulkEligibleIds = canManageProspects
    ? list.rows.filter((row) => row.status !== "archived").map((row) => row.id)
    : [];
  const bulkSelection = useBulkRowSelection(
    bulkEligibleIds,
    list.rows.map((row) => row.id).join(","),
  );

  function handleBulkArchive() {
    startBulkArchive(async () => {
      const result = await bulkArchiveProspects({
        tenantId,
        tenantSlug,
        ids: bulkSelection.selectedIds,
      });
      setBulkArchiveOpen(false);
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success(
        result.message ?? `${result.data.archivedCount} prospect(s) archived.`,
      );
      bulkSelection.clear();
      refetch();
    });
  }

  return (
    <>
      <AdminTableToolbar
        actions={
          <>
            <Button
              className="w-full md:w-auto"
              onClick={refetch}
              type="button"
              variant="outline"
            >
              Refresh
            </Button>
            <Button
              className="w-full md:w-auto"
              onClick={reset}
              type="button"
              variant="outline"
            >
              Reset
            </Button>
          </>
        }
        filters={
          <>
            <label className="grid gap-1 text-sm font-medium">
              Status
              <select
                aria-label="Filter by status"
                className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                onChange={(event) => setStatus(event.target.value)}
                value={params.status}
              >
                <option value="all">All statuses</option>
                {PROSPECT_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Sort by
              <select
                aria-label="Sort prospects"
                className="h-10 w-44 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                onChange={(event) =>
                  setSort(event.target.value as "recent" | "alphabetical")
                }
                value={params.sort}
              >
                <option value="recent">Newest first</option>
                <option value="alphabetical">A-Z</option>
              </select>
            </label>
          </>
        }
        bulkActions={
          canManageProspects ? (
            <BulkSelectionToolbar
              onClear={bulkSelection.clear}
              selectedCount={bulkSelection.selectedIds.length}
            >
              <Button
                onClick={() => setBulkArchiveOpen(true)}
                size="sm"
                type="button"
                variant="destructive"
              >
                Archive
              </Button>
            </BulkSelectionToolbar>
          ) : null
        }
        search={
          <label className="grid gap-1 text-sm font-medium">
            Search
            <input
              aria-label="Search prospects"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name or email"
              type="search"
              value={searchInput}
            />
          </label>
        }
      />
      <AdminTableShell aria-busy={isLoading} className="relative">
        {isLoading ? (
          <AdminTableLoadingOverlay label="Loading updated prospects" />
        ) : null}
        <AdminTableScrollArea minWidthClassName="min-w-[960px]">
          <Table aria-label="Prospects" className="border-collapse">
            <TableHeader>
              <TableRow className="border-t-0">
                {canManageProspects ? (
                  <TableHead className="w-10">
                    <Checkbox
                      aria-label="Select all eligible prospects"
                      checked={
                        bulkSelection.allSelected
                          ? true
                          : bulkSelection.someSelected
                            ? "indeterminate"
                            : false
                      }
                      disabled={bulkEligibleIds.length === 0}
                      onCheckedChange={bulkSelection.toggleAll}
                    />
                  </TableHead>
                ) : null}
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Guardians</TableHead>
                <TableHead>Eligibility</TableHead>
                <TableHead>Status</TableHead>
                {canManageProspects ? <TableHead>Action</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.rows.length === 0 ? (
                <AdminTableEmptyState
                  action={
                    canManageProspects ? (
                      <a
                        className="text-sm font-medium underline underline-offset-4"
                        href="#create-prospect-form"
                      >
                        Create the first prospect record
                      </a>
                    ) : undefined
                  }
                  colSpan={
                    (canManageProspects ? 7 : 6) + (canManageProspects ? 1 : 0)
                  }
                  description={
                    canManageProspects
                      ? "Adjust the search or filter, or create the first prospect record."
                      : "Adjust the search or filter to find visible prospect records."
                  }
                  title="No prospects found"
                />
              ) : (
                list.rows.map((row) => (
                  <TableRow
                    data-state={
                      // Code review fix: matches the archived-row guard
                      // that already decides whether the checkbox renders
                      // below - see student-records-table.tsx for the full
                      // reasoning.
                      row.status !== "archived" &&
                      bulkSelection.isSelected(row.id)
                        ? "selected"
                        : undefined
                    }
                    key={row.id}
                  >
                    {canManageProspects ? (
                      <TableCell>
                        {row.status !== "archived" ? (
                          <Checkbox
                            aria-label={`Select ${row.firstName} ${row.lastName}`}
                            checked={bulkSelection.isSelected(row.id)}
                            onCheckedChange={() => bulkSelection.toggle(row.id)}
                          />
                        ) : null}
                      </TableCell>
                    ) : null}
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2">
                        <Avatar className="size-8">
                          {row.photoPath && avatarUrls[row.photoPath] ? (
                            <AvatarImage
                              alt=""
                              src={avatarUrls[row.photoPath]}
                            />
                          ) : null}
                          <AvatarFallback>
                            {getInitials(`${row.firstName} ${row.lastName}`) ||
                              "?"}
                          </AvatarFallback>
                        </Avatar>
                        {row.firstName} {row.lastName}
                      </div>
                    </TableCell>
                    <TableCell>{row.email ?? "Not set"}</TableCell>
                    <TableCell>{row.phone ?? "Not set"}</TableCell>
                    <TableCell>
                      {row.guardians.length === 0
                        ? "None"
                        : row.guardians
                            .map(
                              (link) =>
                                `${link.guardianName} (${link.relationshipLabel})`,
                            )
                            .join(", ")}
                    </TableCell>
                    <TableCell>
                      {prospectEligibilityStatusLabel(row.eligibilityStatus)}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={row.status} />
                    </TableCell>
                    {canManageProspects ? (
                      <TableCell>
                        {row.status !== "archived" ? (
                          <>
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
                                  label: "Photo",
                                  element: (
                                    <DropdownMenuItem
                                      onSelect={(event) => {
                                        event.preventDefault();
                                        setPhotoTarget(row);
                                      }}
                                    >
                                      Photo
                                    </DropdownMenuItem>
                                  ),
                                },
                                {
                                  label: "Archive",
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
                                ...(canConvert && admissionsModuleActive
                                  ? [
                                      {
                                        label: "Convert to student",
                                        disabledReason:
                                          row.status !== "accepted"
                                            ? "Accept this application in Admissions first."
                                            : undefined,
                                        element: (
                                          <DropdownMenuItem
                                            onSelect={(event) => {
                                              event.preventDefault();
                                              setConvertTargetId(row.id);
                                            }}
                                          >
                                            Convert to student
                                          </DropdownMenuItem>
                                        ),
                                      },
                                    ]
                                  : []),
                              ]}
                              label={`${row.firstName} ${row.lastName} actions`}
                            />
                            <ArchiveProspectButton
                              hideTrigger
                              id={row.id}
                              onOpenChange={(open) => {
                                setArchiveTargetId(open ? row.id : null);
                                if (!open) refetch();
                              }}
                              open={archiveTargetId === row.id}
                              prospectName={`${row.firstName} ${row.lastName}`}
                              tenantId={tenantId}
                              tenantSlug={tenantSlug}
                            />
                            <ProspectPhotoDialog
                              onOpenChange={(open) => {
                                setPhotoTarget(open ? row : null);
                                if (!open) refetch();
                              }}
                              open={photoTarget?.id === row.id}
                              photoPath={row.photoPath}
                              prospectId={row.id}
                              prospectName={`${row.firstName} ${row.lastName}`}
                              tenantId={tenantId}
                              tenantSlug={tenantSlug}
                            />
                          </>
                        ) : (
                          <>
                            <AdminRowActions
                              actions={[
                                {
                                  label: "Delete",
                                  element: (
                                    <DropdownMenuItem
                                      onSelect={(event) => {
                                        event.preventDefault();
                                        setDeleteTargetId(row.id);
                                      }}
                                      variant="destructive"
                                    >
                                      Delete
                                    </DropdownMenuItem>
                                  ),
                                },
                              ]}
                              label={`${row.firstName} ${row.lastName} actions`}
                            />
                            <DeleteProspectButton
                              hideTrigger
                              id={row.id}
                              onOpenChange={(open) => {
                                setDeleteTargetId(open ? row.id : null);
                                if (!open) refetch();
                              }}
                              open={deleteTargetId === row.id}
                              prospectName={`${row.firstName} ${row.lastName}`}
                              tenantId={tenantId}
                              tenantSlug={tenantSlug}
                            />
                          </>
                        )}
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </AdminTableScrollArea>
      </AdminTableShell>
      {editRequestedButNotFound ? (
        <FeedbackMessage tone="warning">
          That prospect record isn&apos;t visible here anymore (it may be on a
          different page or archived).{" "}
          <button
            className="underline underline-offset-4"
            onClick={closeEdit}
            type="button"
          >
            Clear this link
          </button>{" "}
          to return to the prospect list.
        </FeedbackMessage>
      ) : null}

      {editingProspect ? (
        <RecordDetailSheet
          onClose={closeEdit}
          open
          title={`Edit ${editingProspect.firstName} ${editingProspect.lastName}`}
        >
          <div className="flex items-center gap-3">
            <Avatar className="size-16">
              {editingProspect.photoPath &&
              avatarUrls[editingProspect.photoPath] ? (
                <AvatarImage
                  alt=""
                  src={avatarUrls[editingProspect.photoPath]}
                />
              ) : null}
              <AvatarFallback className="text-base">
                {getInitials(
                  `${editingProspect.firstName} ${editingProspect.lastName}`,
                ) || "?"}
              </AvatarFallback>
            </Avatar>
            <Button
              onClick={() => setEditSheetPhotoOpen(true)}
              size="sm"
              type="button"
              variant="outline"
            >
              Edit photo
            </Button>
            <ProspectPhotoDialog
              onOpenChange={(open) => {
                setEditSheetPhotoOpen(open);
                if (!open) refetch();
              }}
              open={isEditSheetPhotoOpen}
              photoPath={editingProspect.photoPath}
              prospectId={editingProspect.id}
              prospectName={`${editingProspect.firstName} ${editingProspect.lastName}`}
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />
          </div>
          <ProspectRecordForm
            action={updateProspect}
            fields={[
              {
                kind: "text",
                label: "First name",
                name: "firstName",
                defaultValue: editingProspect.firstName,
              },
              {
                kind: "text",
                label: "Last name",
                name: "lastName",
                defaultValue: editingProspect.lastName,
              },
              {
                kind: "text",
                label: "Email",
                name: "email",
                defaultValue: editingProspect.email ?? "",
              },
              {
                kind: "text",
                label: "Phone",
                name: "phone",
                defaultValue: editingProspect.phone ?? "",
              },
              {
                kind: "date",
                label: "Date of birth",
                name: "dateOfBirth",
                defaultValue: editingProspect.dateOfBirth ?? "",
              },
              {
                kind: "select",
                label: "Status",
                name: "status",
                defaultValue: editingProspect.status,
                options: PROSPECT_STATUS_OPTIONS.filter(
                  (option) => option.value !== "archived",
                ),
              },
              {
                kind: "select",
                label: "Eligibility",
                name: "eligibilityStatus",
                defaultValue: editingProspect.eligibilityStatus,
                options: ELIGIBILITY_OPTIONS,
              },
            ]}
            id={editingProspect.id}
            onSuccess={refetch}
            pendingLabel="Saving prospect"
            submitLabel="Save prospect"
            tenantId={tenantId}
            tenantSlug={tenantSlug}
          />

          {canManageGuardianLinks ? (
            <div className="space-y-2 rounded-lg border p-4">
              <h3 className="text-sm font-semibold">Linked guardians</h3>
              {editingProspect.guardians.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No guardians linked yet.
                </p>
              ) : (
                <ul className="space-y-2">
                  {editingProspect.guardians.map((link) => (
                    <li
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm"
                      key={link.linkId}
                    >
                      <span>
                        {link.guardianName} &middot; {link.relationshipLabel}
                        {link.isPrimaryContact ? " (Primary contact)" : ""}
                      </span>
                      <UnlinkProspectGuardianButton
                        guardianName={link.guardianName}
                        linkId={link.linkId}
                        onSuccess={refetch}
                        tenantId={tenantId}
                        tenantSlug={tenantSlug}
                      />
                    </li>
                  ))}
                </ul>
              )}
              <LinkProspectGuardianForm
                guardianOptions={guardianOptions}
                onSuccess={refetch}
                prospectId={editingProspect.id}
                tenantId={tenantId}
                tenantSlug={tenantSlug}
              />
            </div>
          ) : null}
        </RecordDetailSheet>
      ) : null}
      {convertTarget && convertOptions ? (
        <ProspectConversionDialog
          accountRequirement={convertOptions.studentAccountRequirement}
          departments={convertOptions.departments}
          expectedUpdatedAt={convertTarget.updatedAt}
          guardians={convertOptions.guardians}
          hideTrigger
          levels={convertOptions.levels}
          missingLabels={[]}
          onOpenChange={(open) => {
            if (!open) {
              setConvertTargetId(null);
            }
          }}
          onSuccess={() => {
            setConvertTargetId(null);
            refetch();
          }}
          open
          prospect={{
            id: convertTarget.id,
            firstName: convertTarget.firstName,
            lastName: convertTarget.lastName,
            email: convertTarget.email,
            dateOfBirth: convertTarget.dateOfBirth,
          }}
          requireDepartment={convertOptions.requiresDepartment}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      <AdminTablePagination
        itemLabel="prospects"
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        page={params.page}
        pageSize={params.pageSize}
        pageSizeOptions={[10, 50, 100]}
        totalCount={list.totalCount}
        totalPages={list.totalPages}
      />
      <BulkActionConfirmDialog
        confirmLabel="Archive"
        description={`This archives ${bulkSelection.selectedIds.length} prospect record(s).`}
        destructive
        isPending={isBulkArchiving}
        onConfirm={handleBulkArchive}
        onOpenChange={setBulkArchiveOpen}
        open={bulkArchiveOpen}
        pendingLabel="Archiving"
        title="Confirm archiving these prospects"
      />
    </>
  );
}
