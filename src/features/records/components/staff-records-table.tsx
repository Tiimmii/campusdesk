"use client";

import { useState, useTransition } from "react";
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
import { summarizeMembershipScope } from "@/lib/tenant/context-band-format";
import { getInitials } from "@/lib/utils";
import { withEditParam } from "@/features/records/filters";
import {
  bulkArchiveStaff,
  bulkRemoveUnattachedStaffMemberships,
  createStaff,
  updateStaff,
} from "@/features/records/staff-actions";
import {
  STAFF_EMPLOYMENT_STATUS_OPTIONS,
  staffEmploymentStatusLabel,
} from "@/features/records/staff-constants";
import {
  staffListHref,
  type StaffListParams,
} from "@/features/records/staff-filters";
import type {
  StaffListResult,
  StaffRow,
} from "@/features/records/staff-queries";
import {
  changeStaffAccountEmail,
  resetStaffAccountPassword,
} from "@/features/records/account-management-actions";
import { ArchiveStaffButton } from "@/features/records/components/archive-staff-button";
import { ChangeAccountEmailDialog } from "@/features/records/components/change-account-email-dialog";
import { DeleteStaffButton } from "@/features/records/components/delete-staff-button";
import { MembershipAssignmentForm } from "@/features/records/components/membership-assignment-form";
import { RemoveStaffMembershipButton } from "@/features/records/components/remove-staff-membership-button";
import { ResendStaffInvitationButton } from "@/features/records/components/resend-staff-invitation-button";
import { RestoreStaffAccountAccessButton } from "@/features/records/components/restore-staff-account-access-button";
import { SendPasswordResetLinkDialog } from "@/features/records/components/send-password-reset-link-dialog";
import { RevokeStaffAccountAccessButton } from "@/features/records/components/revoke-staff-account-access-button";
import { StaffRecordForm } from "@/features/records/components/staff-record-form";
import { useStaffList } from "@/features/records/components/use-staff-list";
import { useSignedPhotoUrls } from "@/features/records/use-signed-photo-urls";

type BulkMode = "archive" | "remove";

// A row is eligible for exactly one of these, never both: it either has a
// staffId (archive-eligible, if not already terminated) or it doesn't
// (remove-eligible). Never null-and-selectable at the same time.
function rowBulkMode(
  row: StaffListResult["rows"][number],
  canManageStaff: boolean,
  canManageMembership: boolean,
): BulkMode | null {
  if (canManageStaff && row.staffId && row.employmentStatus !== "terminated") {
    return "archive";
  }
  if (canManageMembership && !row.staffId) {
    return "remove";
  }
  return null;
}

function EmploymentStatusBadge({ status }: { status: string | null }) {
  if (!status) {
    return <Badge variant="muted">No employment record</Badge>;
  }

  return (
    <Badge variant={status === "terminated" ? "muted" : "default"}>
      {staffEmploymentStatusLabel(status)}
    </Badge>
  );
}

export function StaffRecordsTable({
  tenantId,
  tenantSlug,
  params: initialParams,
  list: initialList,
  canManage,
  canManageStaff,
  canManageMembership,
  canManageAccounts,
  hasUnattachedMemberships,
  departmentOptions,
  academicLevelOptions,
  roleTemplateOptions,
  currentMembershipId,
  initialEditId,
}: {
  tenantId: string;
  tenantSlug: string;
  params: StaffListParams;
  list: StaffListResult;
  canManage: boolean;
  canManageStaff: boolean;
  canManageMembership: boolean;
  canManageAccounts: boolean;
  hasUnattachedMemberships: boolean;
  departmentOptions: { value: string; label: string }[];
  academicLevelOptions: { value: string; label: string }[];
  roleTemplateOptions: { value: string; label: string }[];
  currentMembershipId: string;
  initialEditId: string | null;
}) {
  const {
    params,
    searchInput,
    list,
    isLoading,
    setSearch,
    setStatus,
    setDepartmentId,
    setSort,
    setPage,
    setPageSize,
    reset,
    refetch,
  } = useStaffList({ tenantId, tenantSlug, initialParams, initialList });

  // Self-service only (set by the staff member via Account Settings, see
  // use-signed-photo-urls.ts) - display-only here, there is no admin
  // upload affordance for a staff avatar.
  const avatarUrls = useSignedPhotoUrls(
    "user-avatars",
    list.rows.map((row) => row.avatarPath),
  );

  const [archiveTargetId, setArchiveTargetId] = useState<string | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [removeMembershipTargetId, setRemoveMembershipTargetId] = useState<
    string | null
  >(null);
  const [resendInviteTargetId, setResendInviteTargetId] = useState<
    string | null
  >(null);
  const [resetPasswordTarget, setResetPasswordTarget] =
    useState<StaffRow | null>(null);
  const [changeEmailTarget, setChangeEmailTarget] = useState<StaffRow | null>(
    null,
  );
  const [revokeAccessTarget, setRevokeAccessTarget] = useState<StaffRow | null>(
    null,
  );
  const [restoreAccessTarget, setRestoreAccessTarget] =
    useState<StaffRow | null>(null);
  const [bulkConfirmMode, setBulkConfirmMode] = useState<BulkMode | null>(null);
  const [isBulkActing, startBulkAction] = useTransition();

  // Fully client-driven edit sidebar - no `?edit=<id>` server round trip.
  // The row is already present in `list.rows` (this table's own
  // client-fetched data), so opening never needs a fresh query; only the
  // URL is kept in sync (via history.replaceState, never a navigation) so
  // the edit link stays bookmarkable/shareable, matching every other
  // client-synced param on this table (search/status/sort/page).
  const [editTargetId, setEditTargetId] = useState<string | null>(
    initialEditId,
  );
  const editingStaff =
    canManage && editTargetId
      ? (list.rows.find((row) => row.membershipId === editTargetId) ?? null)
      : null;
  const editRequestedButNotFound =
    canManage && Boolean(editTargetId) && !editingStaff;
  const isEditingSelf = editingStaff?.membershipId === currentMembershipId;

  function openEdit(id: string) {
    setEditTargetId(id);
    window.history.replaceState(
      null,
      "",
      withEditParam(staffListHref(tenantSlug, params), id),
    );
  }

  function closeEdit() {
    setEditTargetId(null);
    window.history.replaceState(null, "", staffListHref(tenantSlug, params));
  }

  // Selection is keyed uniformly by membershipId (always present) - a row's
  // own bulk mode (archive vs remove) is looked up per-row when needed
  // rather than pre-selecting a mode, since a row is eligible for at most
  // one of the two and both should be checkbox-selectable at the same time.
  const bulkEligibleIds = list.rows
    .filter((row) => rowBulkMode(row, canManageStaff, canManageMembership))
    .map((row) => row.membershipId);
  const bulkSelection = useBulkRowSelection(
    bulkEligibleIds,
    list.rows.map((row) => row.membershipId).join(","),
  );

  const selectedRows = list.rows.filter((row) =>
    bulkSelection.isSelected(row.membershipId),
  );
  const selectedArchiveStaffIds = selectedRows
    .filter(
      (row) =>
        rowBulkMode(row, canManageStaff, canManageMembership) === "archive",
    )
    .map((row) => row.staffId as string);
  const selectedRemoveMembershipIds = selectedRows
    .filter(
      (row) =>
        rowBulkMode(row, canManageStaff, canManageMembership) === "remove",
    )
    .map((row) => row.membershipId);

  function handleBulkConfirm() {
    const mode = bulkConfirmMode;
    startBulkAction(async () => {
      const result =
        mode === "archive"
          ? await bulkArchiveStaff({
              tenantId,
              tenantSlug,
              ids: selectedArchiveStaffIds,
            })
          : await bulkRemoveUnattachedStaffMemberships({
              tenantId,
              tenantSlug,
              membershipIds: selectedRemoveMembershipIds,
            });
      setBulkConfirmMode(null);
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success(
        result.message ??
          (mode === "archive"
            ? "Staff records marked terminated."
            : "Staff members removed."),
      );
      bulkSelection.clear();
      refetch();
    });
  }

  function handleReset() {
    reset();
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
              onClick={handleReset}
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
              Employment status
              <select
                aria-label="Filter by employment status"
                className="h-10 w-44 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                onChange={(event) => setStatus(event.target.value)}
                value={params.status}
              >
                <option value="all">All statuses</option>
                {STAFF_EMPLOYMENT_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Department
              <select
                aria-label="Filter by department"
                className="h-10 w-44 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                onChange={(event) => setDepartmentId(event.target.value)}
                value={params.departmentId}
              >
                <option value="all">All departments</option>
                <option value="unassigned">No department assigned</option>
                {departmentOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Sort by
              <select
                aria-label="Sort staff"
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
          canManageStaff || canManageMembership ? (
            <BulkSelectionToolbar
              onClear={bulkSelection.clear}
              selectedCount={bulkSelection.selectedIds.length}
            >
              {selectedArchiveStaffIds.length > 0 ? (
                <Button
                  onClick={() => setBulkConfirmMode("archive")}
                  size="sm"
                  type="button"
                  variant="destructive"
                >
                  Mark terminated ({selectedArchiveStaffIds.length})
                </Button>
              ) : null}
              {selectedRemoveMembershipIds.length > 0 ? (
                <Button
                  onClick={() => setBulkConfirmMode("remove")}
                  size="sm"
                  type="button"
                  variant="destructive"
                >
                  Remove ({selectedRemoveMembershipIds.length})
                </Button>
              ) : null}
            </BulkSelectionToolbar>
          ) : null
        }
        search={
          <label className="grid gap-1 text-sm font-medium">
            Search
            <input
              aria-label="Search staff"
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
          <AdminTableLoadingOverlay label="Loading updated staff" />
        ) : null}
        <AdminTableScrollArea minWidthClassName="min-w-[960px]">
          <Table aria-label="Staff" className="border-collapse">
            <TableHeader>
              <TableRow className="border-t-0">
                {canManageStaff || canManageMembership ? (
                  <TableHead className="w-10">
                    <Checkbox
                      aria-label="Select all eligible staff"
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
                <TableHead>Role</TableHead>
                <TableHead>Scope</TableHead>
                <TableHead>Department</TableHead>
                <TableHead>Employment status</TableHead>
                {canManage ? <TableHead>Action</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.rows.length === 0 ? (
                <AdminTableEmptyState
                  action={
                    canManageStaff && hasUnattachedMemberships ? (
                      <a
                        className="text-sm font-medium underline underline-offset-4"
                        href="#create-staff-form"
                      >
                        Add the first employment record
                      </a>
                    ) : canManageMembership ? (
                      <a
                        className="text-sm font-medium underline underline-offset-4"
                        href="#invite-staff-form"
                      >
                        Invite a staff member
                      </a>
                    ) : undefined
                  }
                  colSpan={
                    (canManage ? 7 : 6) +
                    (canManageStaff || canManageMembership ? 1 : 0)
                  }
                  description="Adjust the search or filter to find visible staff members."
                  title="No staff found"
                />
              ) : (
                list.rows.map((row) => {
                  const eligibleMode = rowBulkMode(
                    row,
                    canManageStaff,
                    canManageMembership,
                  );

                  return (
                    <TableRow
                      data-state={
                        // Code review fix: eligibleMode matches the exact
                        // condition below that decides whether the
                        // checkbox even renders - bulkSelection.isSelected
                        // alone checks the raw Set with no eligibility
                        // guard, so a row that becomes ineligible (e.g. its
                        // membership is removed individually, not via the
                        // bulk flow) while still selected would otherwise
                        // show a permanent selected tint with no checkbox
                        // left to clear it.
                        eligibleMode &&
                        bulkSelection.isSelected(row.membershipId)
                          ? "selected"
                          : undefined
                      }
                      key={row.membershipId}
                    >
                      {canManageStaff || canManageMembership ? (
                        <TableCell>
                          {eligibleMode ? (
                            <Checkbox
                              aria-label={`Select ${row.displayName}`}
                              checked={bulkSelection.isSelected(
                                row.membershipId,
                              )}
                              onCheckedChange={() =>
                                bulkSelection.toggle(row.membershipId)
                              }
                            />
                          ) : null}
                        </TableCell>
                      ) : null}
                      <TableCell className="font-medium">
                        <div className="flex items-center gap-2">
                          <Avatar className="size-8">
                            {row.avatarPath && avatarUrls[row.avatarPath] ? (
                              <AvatarImage
                                alt=""
                                src={avatarUrls[row.avatarPath]}
                              />
                            ) : null}
                            <AvatarFallback>
                              {getInitials(row.displayName) || "?"}
                            </AvatarFallback>
                          </Avatar>
                          {row.displayName}
                        </div>
                      </TableCell>
                      <TableCell>{row.email}</TableCell>
                      <TableCell>{row.roleTemplateLabel}</TableCell>
                      <TableCell>
                        {summarizeMembershipScope(row.scope)}
                      </TableCell>
                      <TableCell>{row.departmentName ?? "Not set"}</TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <EmploymentStatusBadge
                            status={row.employmentStatus}
                          />
                          {row.membershipStatus === "revoked" ? (
                            <Badge variant="destructive">Access revoked</Badge>
                          ) : null}
                        </div>
                      </TableCell>
                      {canManage ? (
                        <TableCell>
                          <AdminRowActions
                            actions={[
                              {
                                label: "Edit",
                                element: (
                                  <DropdownMenuItem
                                    onSelect={(event) => {
                                      event.preventDefault();
                                      openEdit(row.membershipId);
                                    }}
                                  >
                                    Edit
                                  </DropdownMenuItem>
                                ),
                              },
                              {
                                label: "Mark terminated",
                                available:
                                  canManageStaff &&
                                  Boolean(row.staffId) &&
                                  row.employmentStatus !== "terminated",
                                element: (
                                  <DropdownMenuItem
                                    onSelect={(event) => {
                                      event.preventDefault();
                                      if (row.staffId) {
                                        setArchiveTargetId(row.staffId);
                                      }
                                    }}
                                    variant="destructive"
                                  >
                                    Mark terminated
                                  </DropdownMenuItem>
                                ),
                              },
                              {
                                label: "Delete",
                                available:
                                  canManageStaff &&
                                  Boolean(row.staffId) &&
                                  row.employmentStatus === "terminated",
                                element: (
                                  <DropdownMenuItem
                                    onSelect={(event) => {
                                      event.preventDefault();
                                      if (row.staffId) {
                                        setDeleteTargetId(row.staffId);
                                      }
                                    }}
                                    variant="destructive"
                                  >
                                    Delete
                                  </DropdownMenuItem>
                                ),
                              },
                              {
                                label: "Remove",
                                available: canManageMembership && !row.staffId,
                                element: (
                                  <DropdownMenuItem
                                    onSelect={(event) => {
                                      event.preventDefault();
                                      setRemoveMembershipTargetId(
                                        row.membershipId,
                                      );
                                    }}
                                    variant="destructive"
                                  >
                                    Remove
                                  </DropdownMenuItem>
                                ),
                              },
                              {
                                label: "Resend invitation",
                                available:
                                  canManageMembership &&
                                  row.invitationStatus !== "accepted",
                                element: (
                                  <DropdownMenuItem
                                    onSelect={(event) => {
                                      event.preventDefault();
                                      setResendInviteTargetId(row.membershipId);
                                    }}
                                  >
                                    Resend invitation
                                  </DropdownMenuItem>
                                ),
                              },
                              {
                                label: "Send reset link",
                                available:
                                  canManageAccounts &&
                                  row.membershipId !== currentMembershipId &&
                                  row.invitationStatus === "accepted" &&
                                  row.membershipStatus !== "revoked",
                                element: (
                                  <DropdownMenuItem
                                    onSelect={(event) => {
                                      event.preventDefault();
                                      setResetPasswordTarget(row);
                                    }}
                                  >
                                    Send reset link
                                  </DropdownMenuItem>
                                ),
                              },
                              {
                                label: "Change email",
                                available:
                                  canManageAccounts &&
                                  row.membershipId !== currentMembershipId &&
                                  row.invitationStatus === "accepted" &&
                                  row.membershipStatus !== "revoked",
                                element: (
                                  <DropdownMenuItem
                                    onSelect={(event) => {
                                      event.preventDefault();
                                      setChangeEmailTarget(row);
                                    }}
                                  >
                                    Change email
                                  </DropdownMenuItem>
                                ),
                              },
                              {
                                label: "Revoke access",
                                available:
                                  canManageAccounts &&
                                  row.membershipId !== currentMembershipId &&
                                  row.invitationStatus === "accepted" &&
                                  row.membershipStatus !== "revoked",
                                element: (
                                  <DropdownMenuItem
                                    onSelect={(event) => {
                                      event.preventDefault();
                                      setRevokeAccessTarget(row);
                                    }}
                                    variant="destructive"
                                  >
                                    Revoke access
                                  </DropdownMenuItem>
                                ),
                              },
                              {
                                label: "Restore access",
                                available:
                                  canManageAccounts &&
                                  row.membershipStatus === "revoked",
                                element: (
                                  <DropdownMenuItem
                                    onSelect={(event) => {
                                      event.preventDefault();
                                      setRestoreAccessTarget(row);
                                    }}
                                  >
                                    Restore access
                                  </DropdownMenuItem>
                                ),
                              },
                            ]}
                            label={`${row.displayName} actions`}
                          />
                          {row.staffId ? (
                            <ArchiveStaffButton
                              hideTrigger
                              id={row.staffId}
                              onOpenChange={(open) => {
                                setArchiveTargetId(open ? row.staffId : null);
                                if (!open) refetch();
                              }}
                              open={archiveTargetId === row.staffId}
                              staffName={row.displayName}
                              tenantId={tenantId}
                              tenantSlug={tenantSlug}
                            />
                          ) : null}
                          {row.staffId ? (
                            <DeleteStaffButton
                              hideTrigger
                              id={row.staffId}
                              onOpenChange={(open) => {
                                setDeleteTargetId(open ? row.staffId : null);
                                if (!open) refetch();
                              }}
                              open={deleteTargetId === row.staffId}
                              staffName={row.displayName}
                              tenantId={tenantId}
                              tenantSlug={tenantSlug}
                            />
                          ) : null}
                          {!row.staffId ? (
                            <RemoveStaffMembershipButton
                              hideTrigger
                              membershipId={row.membershipId}
                              onOpenChange={(open) => {
                                setRemoveMembershipTargetId(
                                  open ? row.membershipId : null,
                                );
                                if (!open) refetch();
                              }}
                              open={
                                removeMembershipTargetId === row.membershipId
                              }
                              staffName={row.displayName}
                              tenantId={tenantId}
                              tenantSlug={tenantSlug}
                            />
                          ) : null}
                          {row.invitationStatus !== "accepted" ? (
                            <ResendStaffInvitationButton
                              displayName={row.displayName}
                              email={row.email}
                              hideTrigger
                              onOpenChange={(open) => {
                                setResendInviteTargetId(
                                  open ? row.membershipId : null,
                                );
                                if (!open) refetch();
                              }}
                              open={resendInviteTargetId === row.membershipId}
                              roleTemplateId={row.roleTemplateId}
                              tenantId={tenantId}
                              tenantSlug={tenantSlug}
                            />
                          ) : null}
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </AdminTableScrollArea>
      </AdminTableShell>
      {editRequestedButNotFound ? (
        <FeedbackMessage tone="warning">
          That staff member isn&apos;t visible here anymore (it may be on a
          different page).{" "}
          <button
            className="underline underline-offset-4"
            onClick={closeEdit}
            type="button"
          >
            Clear this link
          </button>{" "}
          to return to the staff list.
        </FeedbackMessage>
      ) : null}

      {editingStaff ? (
        <RecordDetailSheet
          onClose={closeEdit}
          open
          title={editingStaff.displayName}
        >
          <div className="flex items-center gap-3">
            <Avatar className="size-16">
              {editingStaff.avatarPath &&
              avatarUrls[editingStaff.avatarPath] ? (
                <AvatarImage alt="" src={avatarUrls[editingStaff.avatarPath]} />
              ) : null}
              <AvatarFallback className="text-base">
                {getInitials(editingStaff.displayName) || "?"}
              </AvatarFallback>
            </Avatar>
            <p className="text-sm text-muted-foreground">
              Set by {editingStaff.displayName} from their own Account Settings
              - there&apos;s no admin upload for staff photos.
            </p>
          </div>

          {canManageStaff ? (
            editingStaff.staffId ? (
              <StaffRecordForm
                action={updateStaff}
                fields={[
                  {
                    kind: "text",
                    label: "Job title",
                    name: "jobTitle",
                    defaultValue: editingStaff.jobTitle ?? "",
                  },
                  {
                    kind: "select",
                    label: "Department",
                    name: "departmentId",
                    defaultValue: editingStaff.departmentId ?? "",
                    options: [
                      { value: "", label: "No department" },
                      ...departmentOptions,
                    ],
                  },
                  {
                    kind: "date",
                    label: "Hire date",
                    name: "hireDate",
                    defaultValue: editingStaff.hireDate,
                  },
                  {
                    kind: "select",
                    label: "Employment status",
                    name: "employmentStatus",
                    defaultValue: editingStaff.employmentStatus ?? "active",
                    options: STAFF_EMPLOYMENT_STATUS_OPTIONS.filter(
                      (option) => option.value !== "terminated",
                    ),
                    required: true,
                  },
                ]}
                id={editingStaff.staffId}
                onSuccess={refetch}
                pendingLabel="Saving employment record"
                submitLabel="Save employment record"
                tenantId={tenantId}
                tenantSlug={tenantSlug}
                title="Edit employment record"
              />
            ) : (
              <StaffRecordForm
                action={createStaff}
                fields={[
                  { kind: "text", label: "Job title", name: "jobTitle" },
                  {
                    kind: "select",
                    label: "Department",
                    name: "departmentId",
                    options: [
                      { value: "", label: "No department" },
                      ...departmentOptions,
                    ],
                  },
                  { kind: "date", label: "Hire date", name: "hireDate" },
                ]}
                membershipId={editingStaff.membershipId}
                onSuccess={refetch}
                pendingLabel="Creating employment record"
                submitLabel="Add employment record"
                tenantId={tenantId}
                tenantSlug={tenantSlug}
                title="Add an employment record"
              />
            )
          ) : null}

          {canManageMembership ? (
            isEditingSelf ? (
              <FeedbackMessage tone="neutral">
                You cannot change your own role or scope here. Ask another
                administrator.
              </FeedbackMessage>
            ) : (
              <MembershipAssignmentForm
                currentAcademicLevelIds={
                  Array.isArray(editingStaff.scope?.academicLevelIds)
                    ? (editingStaff.scope.academicLevelIds as string[])
                    : []
                }
                currentDepartmentIds={
                  Array.isArray(editingStaff.scope?.departmentIds)
                    ? (editingStaff.scope.departmentIds as string[])
                    : []
                }
                currentRoleTemplateId={editingStaff.roleTemplateId}
                departmentOptions={departmentOptions}
                membershipId={editingStaff.membershipId}
                academicLevelOptions={academicLevelOptions}
                onSuccess={refetch}
                roleTemplateOptions={roleTemplateOptions}
                staffName={editingStaff.displayName}
                tenantId={tenantId}
                tenantSlug={tenantSlug}
              />
            )
          ) : null}
        </RecordDetailSheet>
      ) : null}
      <AdminTablePagination
        itemLabel="staff"
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        page={params.page}
        pageSize={params.pageSize}
        pageSizeOptions={[10, 50, 100]}
        totalCount={list.totalCount}
        totalPages={list.totalPages}
      />
      <BulkActionConfirmDialog
        confirmLabel={
          bulkConfirmMode === "archive" ? "Mark terminated" : "Remove"
        }
        description={
          bulkConfirmMode === "archive"
            ? `This marks ${selectedArchiveStaffIds.length} staff employment record(s) terminated. This cannot be undone from the UI.`
            : `This permanently revokes access for ${selectedRemoveMembershipIds.length} staff member(s) with no employment record attached.`
        }
        destructive
        isPending={isBulkActing}
        onConfirm={handleBulkConfirm}
        onOpenChange={(open) => {
          if (!open) setBulkConfirmMode(null);
        }}
        open={bulkConfirmMode !== null}
        pendingLabel={
          bulkConfirmMode === "archive" ? "Marking terminated" : "Removing"
        }
        title={
          bulkConfirmMode === "archive"
            ? "Confirm marking these staff members terminated"
            : "Confirm removing these staff members"
        }
      />
      {resetPasswordTarget ? (
        <SendPasswordResetLinkDialog
          action={resetStaffAccountPassword}
          onOpenChange={(open) => {
            if (!open) setResetPasswordTarget(null);
          }}
          open={Boolean(resetPasswordTarget)}
          targetFieldName="membershipId"
          targetId={resetPasswordTarget.membershipId}
          targetLabel={resetPasswordTarget.displayName}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {changeEmailTarget ? (
        <ChangeAccountEmailDialog
          action={changeStaffAccountEmail}
          currentEmail={changeEmailTarget.email}
          onMutated={refetch}
          onOpenChange={(open) => {
            if (!open) setChangeEmailTarget(null);
          }}
          open={Boolean(changeEmailTarget)}
          targetFieldName="membershipId"
          targetId={changeEmailTarget.membershipId}
          targetLabel={changeEmailTarget.displayName}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {revokeAccessTarget ? (
        <RevokeStaffAccountAccessButton
          hideTrigger
          membershipId={revokeAccessTarget.membershipId}
          onOpenChange={(open) => {
            setRevokeAccessTarget(open ? revokeAccessTarget : null);
            if (!open) refetch();
          }}
          open={Boolean(revokeAccessTarget)}
          staffName={revokeAccessTarget.displayName}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {restoreAccessTarget ? (
        <RestoreStaffAccountAccessButton
          hideTrigger
          membershipId={restoreAccessTarget.membershipId}
          onOpenChange={(open) => {
            setRestoreAccessTarget(open ? restoreAccessTarget : null);
            if (!open) refetch();
          }}
          open={Boolean(restoreAccessTarget)}
          staffName={restoreAccessTarget.displayName}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </>
  );
}
