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
import {
  GENDER_OPTIONS,
  STUDENT_STATUS_OPTIONS,
  studentStatusLabel,
} from "@/features/records/constants";
import {
  studentListHref,
  withEditParam,
  type StudentListParams,
} from "@/features/records/filters";
import type { StudentListResult, StudentRow } from "@/features/records/queries";
import { bulkArchiveStudents, updateStudent } from "@/features/records/actions";
import {
  changeStudentAccountEmail,
  resetStudentAccountPassword,
} from "@/features/records/account-management-actions";
import { bulkGenerateIdCards } from "@/features/records/id-card-actions";
import { downloadIdCardsPdf } from "@/features/records/id-card-download";
import { ArchiveStudentButton } from "@/features/records/components/archive-student-button";
import { RotateStudentQrTokenButton } from "@/features/records/components/rotate-student-qr-token-button";
import { StudentPhotoDialog } from "@/features/records/components/student-photo-dialog";
import { ChangeAccountEmailDialog } from "@/features/records/components/change-account-email-dialog";
import { DeleteStudentButton } from "@/features/records/components/delete-student-button";
import { RemoveStudentAccountButton } from "@/features/records/components/remove-student-account-button";
import { ResendStudentInvitationButton } from "@/features/records/components/resend-student-invitation-button";
import { ResetAccountPasswordDialog } from "@/features/records/components/reset-account-password-dialog";
import { RestoreStudentAccountAccessButton } from "@/features/records/components/restore-student-account-access-button";
import { RevokeStudentAccountAccessButton } from "@/features/records/components/revoke-student-account-access-button";
import {
  StudentRecordForm,
  type StudentRecordFormField,
} from "@/features/records/components/student-record-form";
import { useStudentList } from "@/features/records/components/use-student-list";
import { useSignedPhotoUrls } from "@/features/records/use-signed-photo-urls";

function studentAccountFields(
  requirement: "required" | "optional" | "disabled",
): StudentRecordFormField[] {
  if (requirement === "disabled") {
    return [];
  }

  if (requirement === "required") {
    return [
      {
        kind: "hidden",
        name: "requestAccount",
        value: "true",
      },
      {
        kind: "email",
        label: "Student account email",
        name: "accountEmail",
        maxLength: 320,
      },
    ];
  }

  return [
    {
      kind: "checkbox",
      label: "Create a login account for this student",
      name: "requestAccount",
    },
    {
      kind: "email",
      label: "Student account email",
      name: "accountEmail",
      maxLength: 320,
      visibleWhen: { field: "requestAccount", checked: true },
    },
  ];
}

function calculateAge(dateOfBirth: string | null): number | null {
  if (!dateOfBirth) return null;
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) return null;

  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  const hasNotHadBirthdayYet =
    today.getMonth() < dob.getMonth() ||
    (today.getMonth() === dob.getMonth() && today.getDate() < dob.getDate());
  if (hasNotHadBirthdayYet) {
    age -= 1;
  }
  return age >= 0 ? age : null;
}

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant={status === "archived" ? "muted" : "default"}>
      {studentStatusLabel(status)}
    </Badge>
  );
}

// The underlying hasAccount/accountEmail fields have existed on StudentRow
// since account creation was added, but were never rendered anywhere in
// this table - only used to gate the Delete action and hide account-
// creation form fields. This is the first visible surface for them.
function AccountCell({
  hasAccount,
  accountEmail,
  accountStatus,
}: {
  hasAccount: boolean;
  accountEmail: string | null;
  accountStatus: StudentRow["accountStatus"];
}) {
  if (!hasAccount) {
    return <Badge variant="muted">No account</Badge>;
  }
  return (
    <div className="space-y-1">
      {accountStatus === "disabled" ? (
        <Badge variant="destructive">Access revoked</Badge>
      ) : (
        <Badge variant="success">Has account</Badge>
      )}
      {accountEmail ? (
        <p className="text-xs text-muted-foreground">{accountEmail}</p>
      ) : null}
    </div>
  );
}

export function StudentRecordsTable({
  tenantId,
  tenantSlug,
  params: initialParams,
  list: initialList,
  canManage,
  canManageAccounts,
  academicLevelOptions,
  departmentOptions,
  academicLevelFieldOptions,
  departmentFieldOptions,
  studentAccountRequirement,
  initialEditId,
}: {
  tenantId: string;
  tenantSlug: string;
  params: StudentListParams;
  list: StudentListResult;
  canManage: boolean;
  canManageAccounts: boolean;
  academicLevelOptions: { value: string; label: string }[];
  departmentOptions: { value: string; label: string }[];
  academicLevelFieldOptions: { value: string; label: string }[];
  departmentFieldOptions: { value: string; label: string }[];
  studentAccountRequirement: "required" | "optional" | "disabled";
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
    setAcademicLevelId,
    setSort,
    setPage,
    setPageSize,
    reset,
    refetch,
  } = useStudentList({ tenantId, tenantSlug, initialParams, initialList });

  const avatarUrls = useSignedPhotoUrls(
    "student-photos",
    list.rows.map((row) => row.photoPath),
  );

  const [archiveTargetId, setArchiveTargetId] = useState<string | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [bulkArchiveOpen, setBulkArchiveOpen] = useState(false);
  const [isBulkArchiving, startBulkArchive] = useTransition();
  const [qrRotateTarget, setQrRotateTarget] = useState<StudentRow | null>(null);
  const [photoTarget, setPhotoTarget] = useState<StudentRow | null>(null);
  // Separate from photoTarget (the row-dropdown trigger) so the edit
  // sheet's own "Edit photo" trigger never collides with a row's dialog
  // both being open=true for the same student at once.
  const [isEditSheetPhotoOpen, setEditSheetPhotoOpen] = useState(false);
  const [isPrintingCards, startPrintingCards] = useTransition();
  const [resetPasswordTarget, setResetPasswordTarget] =
    useState<StudentRow | null>(null);
  const [changeEmailTarget, setChangeEmailTarget] = useState<StudentRow | null>(
    null,
  );
  const [revokeAccessTarget, setRevokeAccessTarget] =
    useState<StudentRow | null>(null);
  const [restoreAccessTarget, setRestoreAccessTarget] =
    useState<StudentRow | null>(null);
  const [removeAccountTarget, setRemoveAccountTarget] =
    useState<StudentRow | null>(null);
  const [resendInviteTarget, setResendInviteTarget] =
    useState<StudentRow | null>(null);

  const [editTargetId, setEditTargetId] = useState<string | null>(
    initialEditId,
  );
  const editingStudent =
    canManage && editTargetId
      ? (list.rows.find(
          (row) => row.id === editTargetId && row.status !== "archived",
        ) ?? null)
      : null;
  const editRequestedButNotFound =
    canManage && Boolean(editTargetId) && !editingStudent;

  function openEdit(id: string) {
    setEditTargetId(id);
    window.history.replaceState(
      null,
      "",
      withEditParam(studentListHref(tenantSlug, params), id),
    );
  }

  function closeEdit() {
    setEditTargetId(null);
    setEditSheetPhotoOpen(false);
    window.history.replaceState(null, "", studentListHref(tenantSlug, params));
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
      const result = await bulkArchiveStudents({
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
        result.message ?? `${result.data.archivedCount} student(s) archived.`,
      );
      bulkSelection.clear();
      refetch();
    });
  }

  // AC3 (bulk, via the table's own existing checkbox selection) and AC2's
  // "print this card" reprint (single studentId) both go through the same
  // bulkGenerateIdCards action - see its own header comment.
  function handlePrintCards(studentIds: string[], filenameHint: string) {
    startPrintingCards(async () => {
      const result = await bulkGenerateIdCards({
        tenantId,
        tenantSlug,
        studentIds,
      });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      // Code review fix: downloadIdCardsPdf's atob() can throw on a
      // malformed/truncated base64 payload; uncaught, that left this
      // button stuck on "Preparing..." with no feedback since the
      // transition's own pending state never got a chance to settle
      // cleanly.
      try {
        downloadIdCardsPdf(result.data.pdfBase64, `${filenameHint}.pdf`);
      } catch {
        toast.error("The ID cards could not be downloaded. Try again.");
        return;
      }
      toast.success(
        `${result.data.cardCount} ID card${result.data.cardCount === 1 ? "" : "s"} ready.`,
      );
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
                className="h-10 w-44 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                onChange={(event) => setStatus(event.target.value)}
                value={params.status}
              >
                <option value="all">All statuses</option>
                {STUDENT_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Level
              <select
                aria-label="Filter by academic level"
                className="h-10 w-44 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                onChange={(event) => setAcademicLevelId(event.target.value)}
                value={params.academicLevelId}
              >
                <option value="all">All levels</option>
                <option value="unassigned">No level assigned</option>
                {academicLevelOptions.map((option) => (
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
                aria-label="Sort students"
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
              <Button
                disabled={isPrintingCards}
                onClick={() =>
                  handlePrintCards(bulkSelection.selectedIds, "id-cards")
                }
                size="sm"
                type="button"
                variant="outline"
              >
                {isPrintingCards ? "Preparing..." : "Print ID cards"}
              </Button>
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
              aria-label="Search students"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name or admission number"
              type="search"
              value={searchInput}
            />
          </label>
        }
      />
      <AdminTableShell aria-busy={isLoading} className="relative">
        {isLoading ? (
          <AdminTableLoadingOverlay label="Loading updated students" />
        ) : null}
        <AdminTableScrollArea minWidthClassName="min-w-[860px]">
          <Table aria-label="Students" className="border-collapse">
            <TableHeader>
              <TableRow className="border-t-0">
                {canManage ? (
                  <TableHead className="w-10">
                    <Checkbox
                      aria-label="Select all eligible students"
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
                <TableHead>Age</TableHead>
                <TableHead>Admission number</TableHead>
                <TableHead>Level</TableHead>
                <TableHead>Department</TableHead>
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
                        href="#create-student-form"
                      >
                        Create the first student record
                      </a>
                    ) : undefined
                  }
                  colSpan={canManage ? 9 : 7}
                  description={
                    canManage
                      ? "Adjust the search or filter, or create the first student record."
                      : "Adjust the search or filter to find visible student records."
                  }
                  title="No students found"
                />
              ) : (
                list.rows.map((row) => (
                  <TableRow
                    data-state={
                      // Code review fix: row.status !== "archived" matches
                      // the exact condition below that decides whether the
                      // checkbox even renders - bulkSelection.isSelected
                      // alone checks the raw Set with no eligibility guard,
                      // so an archived row that was selected before
                      // archiving (no bulk-clear path for single-row
                      // archive actions) would otherwise show a permanent
                      // selected tint with no checkbox left to clear it.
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
                    <TableCell>
                      {calculateAge(row.dateOfBirth) ?? "Not set"}
                    </TableCell>
                    <TableCell>{row.admissionNumber ?? "Not set"}</TableCell>
                    <TableCell>{row.academicLevelName ?? "Not set"}</TableCell>
                    <TableCell>{row.departmentName ?? "Not set"}</TableCell>
                    <TableCell>
                      <StatusBadge status={row.status} />
                    </TableCell>
                    <TableCell>
                      <AccountCell
                        accountEmail={row.accountEmail}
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
                                    studentAccountRequirement !== "disabled",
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
                                  label: "Reset password",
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
                                      Reset password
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
                                    studentAccountRequirement === "optional",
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
                                  label: "Regenerate QR code",
                                  element: (
                                    <DropdownMenuItem
                                      onSelect={(event) => {
                                        event.preventDefault();
                                        setQrRotateTarget(row);
                                      }}
                                    >
                                      Regenerate QR code
                                    </DropdownMenuItem>
                                  ),
                                },
                                {
                                  label: "Print ID card",
                                  disabledReason: isPrintingCards
                                    ? "Preparing another card - try again shortly."
                                    : undefined,
                                  element: (
                                    <DropdownMenuItem
                                      onSelect={(event) => {
                                        event.preventDefault();
                                        handlePrintCards(
                                          [row.id],
                                          `${row.firstName}-${row.lastName}-id-card`,
                                        );
                                      }}
                                    >
                                      Print ID card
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
                            <ArchiveStudentButton
                              hideTrigger
                              id={row.id}
                              onOpenChange={(open) => {
                                setArchiveTargetId(open ? row.id : null);
                                if (!open) refetch();
                              }}
                              open={archiveTargetId === row.id}
                              scopeLabel={
                                row.academicLevelName || row.departmentName
                                  ? [row.academicLevelName, row.departmentName]
                                      .filter(Boolean)
                                      .join(" / ")
                                  : "Unrestricted"
                              }
                              studentName={`${row.firstName} ${row.lastName}`}
                              tenantId={tenantId}
                              tenantSlug={tenantSlug}
                            />
                            <RotateStudentQrTokenButton
                              hideTrigger
                              onOpenChange={(open) => {
                                setQrRotateTarget(open ? row : null);
                              }}
                              open={qrRotateTarget?.id === row.id}
                              studentId={row.id}
                              studentName={`${row.firstName} ${row.lastName}`}
                              tenantId={tenantId}
                              tenantSlug={tenantSlug}
                            />
                            <StudentPhotoDialog
                              onOpenChange={(open) => {
                                setPhotoTarget(open ? row : null);
                                if (!open) refetch();
                              }}
                              open={photoTarget?.id === row.id}
                              photoPath={row.photoPath}
                              studentId={row.id}
                              studentName={`${row.firstName} ${row.lastName}`}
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
                                      studentAccountRequirement === "optional"
                                      ? 'This student has a login account and cannot be deleted while one is linked. Use "Remove account" to unlink it first.'
                                      : "This student has a login account and cannot be deleted while one is linked. Revoking access does not remove the link."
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
                                  label: "Reset password",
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
                                      Reset password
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
                                    studentAccountRequirement === "optional",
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
                            <DeleteStudentButton
                              hideTrigger
                              id={row.id}
                              onOpenChange={(open) => {
                                setDeleteTargetId(open ? row.id : null);
                                if (!open) refetch();
                              }}
                              open={deleteTargetId === row.id}
                              scopeLabel={
                                row.academicLevelName || row.departmentName
                                  ? [row.academicLevelName, row.departmentName]
                                      .filter(Boolean)
                                      .join(" / ")
                                  : "Unrestricted"
                              }
                              studentName={`${row.firstName} ${row.lastName}`}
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
          That student record isn&apos;t visible here anymore (it may be on a
          different page, archived, or outside your assigned scope).{" "}
          <button
            className="underline underline-offset-4"
            onClick={closeEdit}
            type="button"
          >
            Clear this link
          </button>{" "}
          to return to the student list.
        </FeedbackMessage>
      ) : null}

      {editingStudent ? (
        <RecordDetailSheet
          onClose={closeEdit}
          open
          title={`Edit ${editingStudent.firstName} ${editingStudent.lastName}`}
        >
          <div className="flex items-center gap-3">
            <Avatar className="size-16">
              {editingStudent.photoPath &&
              avatarUrls[editingStudent.photoPath] ? (
                <AvatarImage
                  alt=""
                  src={avatarUrls[editingStudent.photoPath]}
                />
              ) : null}
              <AvatarFallback className="text-base">
                {getInitials(
                  `${editingStudent.firstName} ${editingStudent.lastName}`,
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
            <StudentPhotoDialog
              onOpenChange={(open) => {
                setEditSheetPhotoOpen(open);
                if (!open) refetch();
              }}
              open={isEditSheetPhotoOpen}
              photoPath={editingStudent.photoPath}
              studentId={editingStudent.id}
              studentName={`${editingStudent.firstName} ${editingStudent.lastName}`}
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />
          </div>
          <StudentRecordForm
            action={updateStudent}
            fields={[
              {
                kind: "text",
                label: "First name",
                name: "firstName",
                defaultValue: editingStudent.firstName,
              },
              {
                kind: "text",
                label: "Last name",
                name: "lastName",
                defaultValue: editingStudent.lastName,
              },
              {
                kind: "text",
                label: "Admission number",
                name: "admissionNumber",
                defaultValue: editingStudent.admissionNumber ?? "",
              },
              {
                kind: "date",
                label: "Date of birth",
                name: "dateOfBirth",
                defaultValue: editingStudent.dateOfBirth,
              },
              {
                kind: "select",
                label: "Gender",
                name: "gender",
                defaultValue: editingStudent.gender ?? "",
                placeholder: "Choose a gender",
                options: GENDER_OPTIONS.map((value) => ({
                  value,
                  label: value,
                })),
              },
              {
                kind: "select",
                label: "Academic level",
                name: "academicLevelId",
                defaultValue: editingStudent.academicLevelId ?? "",
                options: academicLevelFieldOptions,
              },
              {
                kind: "select",
                label: "Department",
                name: "departmentId",
                defaultValue: editingStudent.departmentId ?? "",
                options: departmentFieldOptions,
              },
              {
                kind: "select",
                label: "Status",
                name: "status",
                defaultValue:
                  editingStudent.status === "archived"
                    ? "inactive"
                    : editingStudent.status,
                options: STUDENT_STATUS_OPTIONS.filter(
                  (option) => option.value !== "archived",
                ),
              },
              ...(editingStudent.hasAccount
                ? []
                : studentAccountFields(studentAccountRequirement)),
            ]}
            id={editingStudent.id}
            onSuccess={refetch}
            pendingLabel="Saving student"
            submitLabel="Save student"
            tenantId={tenantId}
            tenantSlug={tenantSlug}
          />
        </RecordDetailSheet>
      ) : null}
      <AdminTablePagination
        itemLabel="students"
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
        description={`This archives ${bulkSelection.selectedIds.length} student record(s).`}
        destructive
        isPending={isBulkArchiving}
        onConfirm={handleBulkArchive}
        onOpenChange={setBulkArchiveOpen}
        open={bulkArchiveOpen}
        pendingLabel="Archiving"
        title="Confirm archiving these students"
      />
      {resetPasswordTarget ? (
        <ResetAccountPasswordDialog
          action={resetStudentAccountPassword}
          onOpenChange={(open) => {
            if (!open) setResetPasswordTarget(null);
          }}
          open={Boolean(resetPasswordTarget)}
          targetFieldName="studentId"
          targetId={resetPasswordTarget.id}
          targetLabel={`${resetPasswordTarget.firstName} ${resetPasswordTarget.lastName}`}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {changeEmailTarget ? (
        <ChangeAccountEmailDialog
          action={changeStudentAccountEmail}
          currentEmail={changeEmailTarget.accountEmail}
          onMutated={refetch}
          onOpenChange={(open) => {
            if (!open) setChangeEmailTarget(null);
          }}
          open={Boolean(changeEmailTarget)}
          targetFieldName="studentId"
          targetId={changeEmailTarget.id}
          targetLabel={`${changeEmailTarget.firstName} ${changeEmailTarget.lastName}`}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {revokeAccessTarget ? (
        <RevokeStudentAccountAccessButton
          hideTrigger
          onOpenChange={(open) => {
            setRevokeAccessTarget(open ? revokeAccessTarget : null);
            if (!open) refetch();
          }}
          open={Boolean(revokeAccessTarget)}
          studentId={revokeAccessTarget.id}
          studentName={`${revokeAccessTarget.firstName} ${revokeAccessTarget.lastName}`}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {restoreAccessTarget ? (
        <RestoreStudentAccountAccessButton
          hideTrigger
          onOpenChange={(open) => {
            setRestoreAccessTarget(open ? restoreAccessTarget : null);
            if (!open) refetch();
          }}
          open={Boolean(restoreAccessTarget)}
          studentId={restoreAccessTarget.id}
          studentName={`${restoreAccessTarget.firstName} ${restoreAccessTarget.lastName}`}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {removeAccountTarget ? (
        <RemoveStudentAccountButton
          hideTrigger
          onOpenChange={(open) => {
            setRemoveAccountTarget(open ? removeAccountTarget : null);
            if (!open) refetch();
          }}
          open={Boolean(removeAccountTarget)}
          studentId={removeAccountTarget.id}
          studentName={`${removeAccountTarget.firstName} ${removeAccountTarget.lastName}`}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {resendInviteTarget ? (
        <ResendStudentInvitationButton
          displayName={`${resendInviteTarget.firstName} ${resendInviteTarget.lastName}`}
          email={resendInviteTarget.accountEmail ?? ""}
          hideTrigger
          onOpenChange={(open) => {
            setResendInviteTarget(open ? resendInviteTarget : null);
            if (!open) refetch();
          }}
          open={Boolean(resendInviteTarget)}
          studentId={resendInviteTarget.id}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </>
  );
}
