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
import { getInitials } from "@/lib/utils";
import { withEditParam } from "@/features/records/filters";
import {
  changeGuardianAccountEmail,
  resetGuardianAccountPassword,
} from "@/features/records/account-management-actions";
import {
  bulkArchiveGuardians,
  bulkCreateGuardianAccounts,
  updateGuardian,
} from "@/features/records/guardian-actions";
import {
  GUARDIAN_STATUS_OPTIONS,
  guardianStatusLabel,
} from "@/features/records/guardian-constants";
import {
  guardianListHref,
  type GuardianListParams,
} from "@/features/records/guardian-filters";
import type {
  GuardianListResult,
  GuardianRow,
} from "@/features/records/guardian-queries";
import { ArchiveGuardianButton } from "@/features/records/components/archive-guardian-button";
import { ChangeAccountEmailDialog } from "@/features/records/components/change-account-email-dialog";
import { DeleteGuardianButton } from "@/features/records/components/delete-guardian-button";
import {
  GuardianRecordForm,
  type GuardianRecordFormField,
} from "@/features/records/components/guardian-record-form";
import { LinkStudentGuardianForm } from "@/features/records/components/link-student-guardian-form";
import { RemoveGuardianAccountButton } from "@/features/records/components/remove-guardian-account-button";
import { ResendGuardianInvitationButton } from "@/features/records/components/resend-guardian-invitation-button";
import { SendPasswordResetLinkDialog } from "@/features/records/components/send-password-reset-link-dialog";
import { RestoreGuardianAccountAccessButton } from "@/features/records/components/restore-guardian-account-access-button";
import { RevokeGuardianAccountAccessButton } from "@/features/records/components/revoke-guardian-account-access-button";
import { UnlinkStudentGuardianButton } from "@/features/records/components/unlink-student-guardian-button";
import { useGuardianList } from "@/features/records/components/use-guardian-list";
import { useSignedPhotoUrls } from "@/features/records/use-signed-photo-urls";

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant={status === "archived" ? "muted" : "default"}>
      {guardianStatusLabel(status)}
    </Badge>
  );
}

// Shared with guardian-records-section.tsx's create form - a small, pure
// field-list builder, cheap enough to duplicate per file rather than add a
// shared module just for this (matches studentAccountFields' identical
// precedent, duplicated between student-records-table.tsx and
// student-records-section.tsx). Guardians reuse their record's own `email`
// field for the account login, so this only ever adds the checkbox, never
// a second email input.
function guardianAccountFields(
  requirement: "required" | "optional" | "disabled",
): GuardianRecordFormField[] {
  if (requirement === "disabled") {
    return [];
  }

  if (requirement === "required") {
    return [
      {
        kind: "checkbox",
        label: "Create a login account for this guardian",
        name: "requestAccount",
        defaultChecked: true,
        helpText: "Requires an email address on this record.",
      },
    ];
  }

  return [
    {
      kind: "checkbox",
      label: "Create a login account for this guardian",
      name: "requestAccount",
      helpText: "Requires an email address on this record.",
    },
  ];
}

// Mirrors student-records-table.tsx's own AccountCell exactly - guardians
// reuse their record's own `email` field for the account login, so there
// is no separate accountEmail to show here (unlike students).
function AccountCell({
  hasAccount,
  accountStatus,
}: {
  hasAccount: boolean;
  accountStatus: GuardianRow["accountStatus"];
}) {
  if (!hasAccount) {
    return <Badge variant="muted">No account</Badge>;
  }
  return accountStatus === "disabled" ? (
    <Badge variant="destructive">Access revoked</Badge>
  ) : (
    <Badge variant="success">Has account</Badge>
  );
}

export function GuardianRecordsTable({
  tenantId,
  tenantSlug,
  params: initialParams,
  list: initialList,
  canManage,
  canManageAccounts,
  guardianAccountRequirement,
  studentOptions: allStudentOptions,
  initialEditId,
}: {
  tenantId: string;
  tenantSlug: string;
  params: GuardianListParams;
  list: GuardianListResult;
  canManage: boolean;
  canManageAccounts: boolean;
  guardianAccountRequirement: "required" | "optional" | "disabled";
  studentOptions: { value: string; label: string }[];
  initialEditId: string | null;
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
  } = useGuardianList({ tenantId, tenantSlug, initialParams, initialList });

  // Self-service only (set by the guardian via their own Account Settings,
  // see use-signed-photo-urls.ts) - display-only here, mirrors
  // staff-records-table.tsx's identical pattern, since guardians always
  // have a real login the same way staff do.
  const avatarUrls = useSignedPhotoUrls(
    "user-avatars",
    list.rows.map((row) => row.avatarPath),
  );

  const [archiveTargetId, setArchiveTargetId] = useState<string | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [bulkArchiveOpen, setBulkArchiveOpen] = useState(false);
  const [isBulkArchiving, startBulkArchive] = useTransition();
  const [bulkCreateAccountsOpen, setBulkCreateAccountsOpen] = useState(false);
  const [isBulkCreatingAccounts, startBulkCreateAccounts] = useTransition();
  const [resetPasswordTarget, setResetPasswordTarget] =
    useState<GuardianRow | null>(null);
  const [changeEmailTarget, setChangeEmailTarget] =
    useState<GuardianRow | null>(null);
  const [revokeAccessTarget, setRevokeAccessTarget] =
    useState<GuardianRow | null>(null);
  const [restoreAccessTarget, setRestoreAccessTarget] =
    useState<GuardianRow | null>(null);
  const [removeAccountTarget, setRemoveAccountTarget] =
    useState<GuardianRow | null>(null);
  const [resendInviteTarget, setResendInviteTarget] =
    useState<GuardianRow | null>(null);

  const [editTargetId, setEditTargetId] = useState<string | null>(
    initialEditId,
  );
  const editingGuardian =
    canManage && editTargetId
      ? (list.rows.find(
          (row) => row.id === editTargetId && row.status !== "archived",
        ) ?? null)
      : null;
  const editRequestedButNotFound =
    canManage && Boolean(editTargetId) && !editingGuardian;
  const linkedStudentIds = new Set(
    editingGuardian?.links.map((link) => link.studentId) ?? [],
  );
  const studentOptions = allStudentOptions.filter(
    (option) => !linkedStudentIds.has(option.value),
  );

  function openEdit(id: string) {
    setEditTargetId(id);
    window.history.replaceState(
      null,
      "",
      withEditParam(guardianListHref(tenantSlug, params), id),
    );
  }

  function closeEdit() {
    setEditTargetId(null);
    window.history.replaceState(null, "", guardianListHref(tenantSlug, params));
  }

  const bulkEligibleIds = canManage
    ? list.rows.filter((row) => row.status !== "archived").map((row) => row.id)
    : [];
  const bulkSelection = useBulkRowSelection(
    bulkEligibleIds,
    list.rows.map((row) => row.id).join(","),
  );

  function handleBulkArchive() {
    startBulkArchive(async () => {
      const result = await bulkArchiveGuardians({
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
        result.message ?? `${result.data.archivedCount} guardian(s) archived.`,
      );
      bulkSelection.clear();
      refetch();
    });
  }

  function handleBulkCreateAccounts() {
    startBulkCreateAccounts(async () => {
      const result = await bulkCreateGuardianAccounts({
        tenantId,
        tenantSlug,
        ids: bulkSelection.selectedIds,
      });
      setBulkCreateAccountsOpen(false);
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success(
        result.message ?? `${result.data.createdCount} account(s) created.`,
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
                {GUARDIAN_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Sort by
              <select
                aria-label="Sort guardians"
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
          canManage ? (
            <BulkSelectionToolbar
              onClear={bulkSelection.clear}
              selectedCount={bulkSelection.selectedIds.length}
            >
              {canManageAccounts &&
              guardianAccountRequirement !== "disabled" ? (
                <Button
                  onClick={() => setBulkCreateAccountsOpen(true)}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Create accounts
                </Button>
              ) : null}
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
              aria-label="Search guardians"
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
          <AdminTableLoadingOverlay label="Loading updated guardians" />
        ) : null}
        <AdminTableScrollArea minWidthClassName="min-w-[960px]">
          <Table aria-label="Guardians" className="border-collapse">
            <TableHeader>
              <TableRow className="border-t-0">
                {canManage ? (
                  <TableHead className="w-10">
                    <Checkbox
                      aria-label="Select all eligible guardians"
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
                <TableHead>Linked students</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Account</TableHead>
                {canManage ? <TableHead>Action</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.rows.length === 0 ? (
                <AdminTableEmptyState
                  action={
                    canManage ? (
                      <a
                        className="text-sm font-medium underline underline-offset-4"
                        href="#create-guardian-form"
                      >
                        Create the first guardian record
                      </a>
                    ) : undefined
                  }
                  colSpan={(canManage ? 7 : 6) + (canManage ? 1 : 0)}
                  description={
                    canManage
                      ? "Adjust the search or filter, or create the first guardian record."
                      : "Adjust the search or filter to find visible guardian records."
                  }
                  title="No guardians found"
                />
              ) : (
                list.rows.map((row) => (
                  <TableRow
                    data-state={
                      row.status !== "archived" &&
                      bulkSelection.isSelected(row.id)
                        ? "selected"
                        : undefined
                    }
                    key={row.id}
                  >
                    {canManage ? (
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
                          {row.avatarPath && avatarUrls[row.avatarPath] ? (
                            <AvatarImage
                              alt=""
                              src={avatarUrls[row.avatarPath]}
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
                      {row.links.length === 0
                        ? "None"
                        : row.links
                            .map(
                              (link) =>
                                `${link.studentName} (${link.relationshipLabel})`,
                            )
                            .join(", ")}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={row.status} />
                    </TableCell>
                    <TableCell>
                      <AccountCell
                        accountStatus={row.accountStatus}
                        hasAccount={row.hasAccount}
                      />
                    </TableCell>
                    {canManage ? (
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
                                  label: "Create account",
                                  available:
                                    canManageAccounts &&
                                    !row.hasAccount &&
                                    guardianAccountRequirement !== "disabled",
                                  element: (
                                    <DropdownMenuItem
                                      onSelect={(event) => {
                                        event.preventDefault();
                                        openEdit(row.id);
                                      }}
                                    >
                                      Create account
                                    </DropdownMenuItem>
                                  ),
                                },
                                {
                                  label: "Resend invitation",
                                  available:
                                    canManageAccounts &&
                                    row.hasAccount &&
                                    row.accountStatus === "invited",
                                  element: (
                                    <DropdownMenuItem
                                      onSelect={(event) => {
                                        event.preventDefault();
                                        setResendInviteTarget(row);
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
                                    row.hasAccount &&
                                    row.accountStatus !== "disabled",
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
                                    row.hasAccount &&
                                    row.accountStatus !== "disabled",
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
                                    row.hasAccount &&
                                    row.accountStatus !== "disabled",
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
                                    row.hasAccount &&
                                    row.accountStatus === "disabled",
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
                                {
                                  label: "Remove account",
                                  available:
                                    canManageAccounts &&
                                    row.hasAccount &&
                                    guardianAccountRequirement === "optional",
                                  element: (
                                    <DropdownMenuItem
                                      onSelect={(event) => {
                                        event.preventDefault();
                                        setRemoveAccountTarget(row);
                                      }}
                                      variant="destructive"
                                    >
                                      Remove account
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
                              ]}
                              label={`${row.firstName} ${row.lastName} actions`}
                            />
                            <ArchiveGuardianButton
                              guardianName={`${row.firstName} ${row.lastName}`}
                              hideTrigger
                              id={row.id}
                              onOpenChange={(open) => {
                                setArchiveTargetId(open ? row.id : null);
                                if (!open) refetch();
                              }}
                              open={archiveTargetId === row.id}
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
                                  disabledReason: row.hasAccount
                                    ? canManageAccounts &&
                                      guardianAccountRequirement === "optional"
                                      ? 'This guardian has a login account and cannot be deleted while one is linked. Use "Remove account" to unlink it first.'
                                      : "This guardian has a login account and cannot be deleted while one is linked. Revoking access does not remove the link."
                                    : undefined,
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
                                {
                                  label: "Resend invitation",
                                  available:
                                    canManageAccounts &&
                                    row.hasAccount &&
                                    row.accountStatus === "invited",
                                  element: (
                                    <DropdownMenuItem
                                      onSelect={(event) => {
                                        event.preventDefault();
                                        setResendInviteTarget(row);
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
                                    row.hasAccount &&
                                    row.accountStatus !== "disabled",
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
                                    row.hasAccount &&
                                    row.accountStatus !== "disabled",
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
                                    row.hasAccount &&
                                    row.accountStatus !== "disabled",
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
                                    row.hasAccount &&
                                    row.accountStatus === "disabled",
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
                                {
                                  label: "Remove account",
                                  available:
                                    canManageAccounts &&
                                    row.hasAccount &&
                                    guardianAccountRequirement === "optional",
                                  element: (
                                    <DropdownMenuItem
                                      onSelect={(event) => {
                                        event.preventDefault();
                                        setRemoveAccountTarget(row);
                                      }}
                                      variant="destructive"
                                    >
                                      Remove account
                                    </DropdownMenuItem>
                                  ),
                                },
                              ]}
                              label={`${row.firstName} ${row.lastName} actions`}
                            />
                            <DeleteGuardianButton
                              guardianName={`${row.firstName} ${row.lastName}`}
                              hideTrigger
                              id={row.id}
                              onOpenChange={(open) => {
                                setDeleteTargetId(open ? row.id : null);
                                if (!open) refetch();
                              }}
                              open={deleteTargetId === row.id}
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
          That guardian record isn&apos;t visible here anymore (it may be on a
          different page, archived, or outside your assigned scope).{" "}
          <button
            className="underline underline-offset-4"
            onClick={closeEdit}
            type="button"
          >
            Clear this link
          </button>{" "}
          to return to the guardian list.
        </FeedbackMessage>
      ) : null}

      {editingGuardian ? (
        <RecordDetailSheet
          onClose={closeEdit}
          open
          title={`Edit ${editingGuardian.firstName} ${editingGuardian.lastName}`}
        >
          <div className="flex items-center gap-3">
            <Avatar className="size-16">
              {editingGuardian.avatarPath &&
              avatarUrls[editingGuardian.avatarPath] ? (
                <AvatarImage
                  alt=""
                  src={avatarUrls[editingGuardian.avatarPath]}
                />
              ) : null}
              <AvatarFallback className="text-base">
                {getInitials(
                  `${editingGuardian.firstName} ${editingGuardian.lastName}`,
                ) || "?"}
              </AvatarFallback>
            </Avatar>
            <p className="text-sm text-muted-foreground">
              {editingGuardian.hasAccount
                ? `Set by ${editingGuardian.firstName} ${editingGuardian.lastName} from their own Account Settings - there's no admin upload for guardian photos.`
                : "This guardian has no login account yet, so there's no avatar to show."}
            </p>
          </div>

          <GuardianRecordForm
            action={updateGuardian}
            fields={[
              {
                kind: "text",
                label: "First name",
                name: "firstName",
                defaultValue: editingGuardian.firstName,
                required: true,
              },
              {
                kind: "text",
                label: "Last name",
                name: "lastName",
                defaultValue: editingGuardian.lastName,
                required: true,
              },
              {
                kind: "text",
                label: "Email",
                name: "email",
                defaultValue: editingGuardian.email ?? "",
                // Bug fix: this record's email doubles as the account login
                // (unlike students, which have a wholly separate
                // accountEmail field never conflated with a general contact
                // field). Once an account exists, editing this field here
                // would silently desync from the real login email
                // (user_profiles.email/invitation_email) - "Resend
                // invitation" would then claim to send to this value while
                // the RPC actually still uses the original invitation_email
                // under the hood. Lock it once hasAccount is true; "Change
                // email" (the dedicated account action) is the only
                // supported way to change it afterward.
                readOnly: editingGuardian.hasAccount,
                helpText: editingGuardian.hasAccount
                  ? 'This is the account login email. Use "Change email" from the account actions to update it.'
                  : undefined,
              },
              {
                kind: "text",
                label: "Phone",
                name: "phone",
                defaultValue: editingGuardian.phone ?? "",
              },
              {
                kind: "select",
                label: "Status",
                name: "status",
                defaultValue:
                  editingGuardian.status === "archived"
                    ? "inactive"
                    : editingGuardian.status,
                options: GUARDIAN_STATUS_OPTIONS.filter(
                  (option) => option.value !== "archived",
                ),
              },
              ...(editingGuardian.hasAccount
                ? []
                : guardianAccountFields(guardianAccountRequirement)),
            ]}
            id={editingGuardian.id}
            onSuccess={refetch}
            pendingLabel="Saving guardian"
            submitLabel="Save guardian"
            tenantId={tenantId}
            tenantSlug={tenantSlug}
          />

          <div className="space-y-2 rounded-lg border p-4">
            <h3 className="text-sm font-semibold">Linked students</h3>
            {editingGuardian.links.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No students linked yet.
              </p>
            ) : (
              <ul className="space-y-2">
                {editingGuardian.links.map((link) => (
                  <li
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm"
                    key={link.linkId}
                  >
                    <span>
                      {link.studentName} &middot; {link.relationshipLabel}
                      {link.isPrimaryContact ? " (Primary contact)" : ""}
                    </span>
                    <UnlinkStudentGuardianButton
                      linkId={link.linkId}
                      onSuccess={refetch}
                      studentName={link.studentName}
                      tenantId={tenantId}
                      tenantSlug={tenantSlug}
                    />
                  </li>
                ))}
              </ul>
            )}
            <LinkStudentGuardianForm
              guardianId={editingGuardian.id}
              onSuccess={refetch}
              studentOptions={studentOptions}
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />
          </div>
        </RecordDetailSheet>
      ) : null}
      <AdminTablePagination
        itemLabel="guardians"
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
        description={`This archives ${bulkSelection.selectedIds.length} guardian record(s).`}
        destructive
        isPending={isBulkArchiving}
        onConfirm={handleBulkArchive}
        onOpenChange={setBulkArchiveOpen}
        open={bulkArchiveOpen}
        pendingLabel="Archiving"
        title="Confirm archiving these guardians"
      />
      <BulkActionConfirmDialog
        confirmLabel="Create accounts"
        description={`Creates a login account and sends an invitation for each selected guardian that doesn't already have one and has an email on file. Guardians without an email, already-created accounts, or archived records are skipped.`}
        isPending={isBulkCreatingAccounts}
        onConfirm={handleBulkCreateAccounts}
        onOpenChange={setBulkCreateAccountsOpen}
        open={bulkCreateAccountsOpen}
        pendingLabel="Creating accounts"
        title="Confirm creating guardian accounts"
      />
      {resetPasswordTarget ? (
        <SendPasswordResetLinkDialog
          action={resetGuardianAccountPassword}
          onOpenChange={(open) => {
            if (!open) setResetPasswordTarget(null);
          }}
          open={Boolean(resetPasswordTarget)}
          targetFieldName="guardianId"
          targetId={resetPasswordTarget.id}
          targetLabel={`${resetPasswordTarget.firstName} ${resetPasswordTarget.lastName}`}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {changeEmailTarget ? (
        <ChangeAccountEmailDialog
          action={changeGuardianAccountEmail}
          currentEmail={changeEmailTarget.email}
          onMutated={refetch}
          onOpenChange={(open) => {
            if (!open) setChangeEmailTarget(null);
          }}
          open={Boolean(changeEmailTarget)}
          targetFieldName="guardianId"
          targetId={changeEmailTarget.id}
          targetLabel={`${changeEmailTarget.firstName} ${changeEmailTarget.lastName}`}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {revokeAccessTarget ? (
        <RevokeGuardianAccountAccessButton
          guardianId={revokeAccessTarget.id}
          guardianName={`${revokeAccessTarget.firstName} ${revokeAccessTarget.lastName}`}
          hideTrigger
          onOpenChange={(open) => {
            setRevokeAccessTarget(open ? revokeAccessTarget : null);
            if (!open) refetch();
          }}
          open={Boolean(revokeAccessTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {restoreAccessTarget ? (
        <RestoreGuardianAccountAccessButton
          guardianId={restoreAccessTarget.id}
          guardianName={`${restoreAccessTarget.firstName} ${restoreAccessTarget.lastName}`}
          hideTrigger
          onOpenChange={(open) => {
            setRestoreAccessTarget(open ? restoreAccessTarget : null);
            if (!open) refetch();
          }}
          open={Boolean(restoreAccessTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {removeAccountTarget ? (
        <RemoveGuardianAccountButton
          guardianId={removeAccountTarget.id}
          guardianName={`${removeAccountTarget.firstName} ${removeAccountTarget.lastName}`}
          hideTrigger
          onOpenChange={(open) => {
            setRemoveAccountTarget(open ? removeAccountTarget : null);
            if (!open) refetch();
          }}
          open={Boolean(removeAccountTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {resendInviteTarget ? (
        <ResendGuardianInvitationButton
          displayName={`${resendInviteTarget.firstName} ${resendInviteTarget.lastName}`}
          email={resendInviteTarget.email ?? ""}
          guardianId={resendInviteTarget.id}
          hideTrigger
          onOpenChange={(open) => {
            setResendInviteTarget(open ? resendInviteTarget : null);
            if (!open) refetch();
          }}
          open={Boolean(resendInviteTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </>
  );
}
