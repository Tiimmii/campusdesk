"use client";

import { useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { GENDER_OPTIONS } from "@/features/records/constants";
import {
  resolveStudentAccountDecision,
  type StudentAccountRequirement,
} from "@/features/records/student-account-policy";
import type { StudentImportPreviewRow } from "@/lib/inngest/functions/student-bulk-import";

export type EditableStudentPreviewRow = StudentImportPreviewRow & {
  edited?: boolean;
};

type EditableField =
  | "firstName"
  | "lastName"
  | "admissionNumber"
  | "dateOfBirth"
  | "gender"
  | "academicLevelText"
  | "departmentText"
  | "accountEmail";

const inputClassName =
  "h-8 w-full min-w-24 rounded-md border border-input bg-background px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

// A spreadsheet value that doesn't match any known option is kept selected
// (instead of silently resetting to blank) so the reviewer can see and fix
// exactly what didn't match, rather than losing what was typed.
function optionsWithCurrentValue(options: string[], currentValue: string) {
  if (!currentValue || options.includes(currentValue)) {
    return options;
  }
  return [currentValue, ...options];
}

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const STUDENT_EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function matchesOption(options: string[], value: string) {
  const normalized = value.trim().toLowerCase();
  return options.some((option) => option.trim().toLowerCase() === normalized);
}

// Mirrors validateStudentImportRow's rules (src/lib/inngest/functions/
// student-bulk-import.ts) so the confirm button can gate live in the
// browser as the reviewer edits rows - reuses the same
// resolveStudentAccountDecision() the server calls (a pure, shared function)
// rather than re-deriving that policy client-side. The authoritative
// re-validation (with full academic-level/department id resolution) still
// happens server-side when the user confirms.
function computeLiveRows(
  rows: EditableStudentPreviewRow[],
  academicLevelOptions: string[],
  departmentOptions: string[],
  studentAccountRequirement: StudentAccountRequirement,
): EditableStudentPreviewRow[] {
  const seenAdmissionNumbers = new Set<string>();
  const seenNamesWithoutAdmissionNumber = new Map<string, number>();

  return rows.map((row) => {
    const firstName = row.firstName.trim();
    const lastName = row.lastName.trim();
    const admissionNumber = row.admissionNumber.trim();
    const dateOfBirth = row.dateOfBirth.trim();
    const academicLevelText = row.academicLevelText.trim();
    const departmentText = row.departmentText.trim();
    const accountEmail = row.accountEmail.trim().toLowerCase();

    if (!firstName || !lastName) {
      return {
        ...row,
        status: "invalid",
        reason: "Missing firstName or lastName.",
      };
    }

    if (dateOfBirth && !ISO_DATE_REGEX.test(dateOfBirth)) {
      return {
        ...row,
        status: "invalid",
        reason: "dateOfBirth must use YYYY-MM-DD.",
      };
    }

    if (
      academicLevelText &&
      !matchesOption(academicLevelOptions, academicLevelText)
    ) {
      return {
        ...row,
        status: "invalid",
        reason: `Academic level "${academicLevelText}" was not found.`,
      };
    }

    if (departmentText && !matchesOption(departmentOptions, departmentText)) {
      return {
        ...row,
        status: "invalid",
        reason: `Department "${departmentText}" was not found.`,
      };
    }

    const decision = resolveStudentAccountDecision(
      studentAccountRequirement,
      row.requestAccount,
    );
    if (
      decision.kind === "create" &&
      (!accountEmail || !STUDENT_EMAIL_REGEX.test(accountEmail))
    ) {
      return {
        ...row,
        status: "invalid",
        reason:
          "accountEmail is required when a student account will be created.",
      };
    }

    const normalizedAdmissionNumber = admissionNumber.toLowerCase();
    if (
      normalizedAdmissionNumber &&
      seenAdmissionNumbers.has(normalizedAdmissionNumber)
    ) {
      return {
        ...row,
        status: "duplicate_in_file",
        reason:
          "Duplicate admission number within this file - only the first occurrence is imported.",
      };
    }
    if (normalizedAdmissionNumber) {
      seenAdmissionNumbers.add(normalizedAdmissionNumber);
    }

    let nameWarning: string | undefined;
    if (!normalizedAdmissionNumber) {
      const nameKey = `${firstName.toLowerCase()}|${lastName.toLowerCase()}`;
      const firstSeenRow = seenNamesWithoutAdmissionNumber.get(nameKey);
      if (firstSeenRow) {
        nameWarning = `Same name as row ${firstSeenRow}, and neither has an admission number to confirm they're different students - check before importing.`;
      } else {
        seenNamesWithoutAdmissionNumber.set(nameKey, row.rowNumber);
      }
    }

    return { ...row, status: "valid", reason: nameWarning };
  });
}

function StatusBadge({ row }: { row: EditableStudentPreviewRow }) {
  if (row.status === "valid") {
    return <Badge variant="success">Ready</Badge>;
  }
  if (row.status === "duplicate_in_file") {
    return <Badge variant="secondary">Duplicate</Badge>;
  }
  return <Badge variant="destructive">Needs attention</Badge>;
}

// Wide, editable review step shown after a spreadsheet is uploaded (and
// again, scoped to just the failed rows, for "Retry with edits") - every
// row is visible and editable before anything is actually imported, similar
// to a spreadsheet-import preview grid. Every edit is re-validated live in
// the browser (computeLiveRows) so the confirm button can gate on "every
// row is actually ready" - the authoritative re-validation (with full
// academic-level/department id resolution) still happens server-side when
// the user confirms.
export function StudentBulkImportPreviewDialog({
  open,
  onOpenChange,
  title,
  description,
  rows,
  onRowsChange,
  onConfirm,
  confirmLabel,
  confirming,
  academicLevelOptions,
  departmentOptions,
  studentAccountRequirement,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  rows: EditableStudentPreviewRow[];
  onRowsChange: (rows: EditableStudentPreviewRow[]) => void;
  onConfirm: () => void;
  confirmLabel: string;
  confirming: boolean;
  academicLevelOptions: string[];
  departmentOptions: string[];
  studentAccountRequirement: StudentAccountRequirement;
}) {
  const [search, setSearch] = useState("");

  const liveRows = useMemo(
    () =>
      computeLiveRows(
        rows,
        academicLevelOptions,
        departmentOptions,
        studentAccountRequirement,
      ),
    [rows, academicLevelOptions, departmentOptions, studentAccountRequirement],
  );

  const { validCount, attentionCount } = useMemo(() => {
    let valid = 0;
    for (const row of liveRows) {
      if (row.status === "valid") {
        valid += 1;
      }
    }
    return { validCount: valid, attentionCount: liveRows.length - valid };
  }, [liveRows]);

  const visibleRows = useMemo(() => {
    const normalized = search.trim().toLowerCase();
    if (!normalized) {
      return liveRows;
    }
    return liveRows.filter(
      (row) =>
        row.firstName.toLowerCase().includes(normalized) ||
        row.lastName.toLowerCase().includes(normalized) ||
        row.admissionNumber.toLowerCase().includes(normalized) ||
        row.accountEmail.toLowerCase().includes(normalized) ||
        String(row.rowNumber).includes(normalized),
    );
  }, [liveRows, search]);

  function updateRow(rowNumber: number, field: EditableField, value: string) {
    onRowsChange(
      rows.map((row) =>
        row.rowNumber === rowNumber
          ? { ...row, [field]: value, edited: true }
          : row,
      ),
    );
  }

  function toggleRequestAccount(rowNumber: number, checked: boolean) {
    onRowsChange(
      rows.map((row) =>
        row.rowNumber === rowNumber
          ? { ...row, requestAccount: checked, edited: true }
          : row,
      ),
    );
  }

  function removeRow(rowNumber: number) {
    onRowsChange(rows.filter((row) => row.rowNumber !== rowNumber));
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="flex max-h-[90vh] w-full flex-col sm:max-w-7xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {description ??
              `${validCount} row${validCount === 1 ? "" : "s"} ready to import, ${attentionCount} need attention. Edit any field, or remove a row you don't want to import - nothing happens until you confirm.`}
          </DialogDescription>
        </DialogHeader>

        <label className="grid gap-1 text-sm font-medium">
          Search
          <input
            className={inputClassName}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Name, admission number, email, or row number"
            type="search"
            value={search}
          />
        </label>

        <div className="min-h-0 flex-1 overflow-auto rounded-md border">
          <Table
            aria-label="Student import preview"
            className="border-collapse"
          >
            <TableHeader>
              <TableRow className="border-t-0">
                <TableHead className="w-14">Row</TableHead>
                <TableHead>First name</TableHead>
                <TableHead>Last name</TableHead>
                <TableHead>Admission #</TableHead>
                <TableHead>Date of birth</TableHead>
                <TableHead>Gender</TableHead>
                <TableHead>Level</TableHead>
                <TableHead>Department</TableHead>
                <TableHead>Account?</TableHead>
                <TableHead>Account email</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-10 text-right">
                  <span className="sr-only">Remove row</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleRows.length === 0 ? (
                <TableRow>
                  <TableCell
                    className="text-center text-sm text-muted-foreground"
                    colSpan={11}
                  >
                    {rows.length === 0
                      ? "No rows left - every row was removed."
                      : "No rows match this search."}
                  </TableCell>
                </TableRow>
              ) : null}
              {visibleRows.map((row) => (
                <TableRow key={row.rowNumber}>
                  <TableCell>{row.rowNumber}</TableCell>
                  <TableCell>
                    <input
                      className={inputClassName}
                      onChange={(event) =>
                        updateRow(
                          row.rowNumber,
                          "firstName",
                          event.target.value,
                        )
                      }
                      value={row.firstName}
                    />
                  </TableCell>
                  <TableCell>
                    <input
                      className={inputClassName}
                      onChange={(event) =>
                        updateRow(row.rowNumber, "lastName", event.target.value)
                      }
                      value={row.lastName}
                    />
                  </TableCell>
                  <TableCell>
                    <input
                      className={inputClassName}
                      onChange={(event) =>
                        updateRow(
                          row.rowNumber,
                          "admissionNumber",
                          event.target.value,
                        )
                      }
                      value={row.admissionNumber}
                    />
                  </TableCell>
                  <TableCell>
                    <input
                      className={inputClassName}
                      onChange={(event) =>
                        updateRow(
                          row.rowNumber,
                          "dateOfBirth",
                          event.target.value,
                        )
                      }
                      placeholder="YYYY-MM-DD"
                      value={row.dateOfBirth}
                    />
                  </TableCell>
                  <TableCell>
                    <select
                      className={inputClassName}
                      onChange={(event) =>
                        updateRow(row.rowNumber, "gender", event.target.value)
                      }
                      value={row.gender}
                    >
                      <option value="">Not set</option>
                      {optionsWithCurrentValue(
                        [...GENDER_OPTIONS],
                        row.gender,
                      ).map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </TableCell>
                  <TableCell>
                    <select
                      className={inputClassName}
                      onChange={(event) =>
                        updateRow(
                          row.rowNumber,
                          "academicLevelText",
                          event.target.value,
                        )
                      }
                      value={row.academicLevelText}
                    >
                      <option value="">No level</option>
                      {optionsWithCurrentValue(
                        academicLevelOptions,
                        row.academicLevelText,
                      ).map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </TableCell>
                  <TableCell>
                    <select
                      className={inputClassName}
                      onChange={(event) =>
                        updateRow(
                          row.rowNumber,
                          "departmentText",
                          event.target.value,
                        )
                      }
                      value={row.departmentText}
                    >
                      <option value="">No department</option>
                      {optionsWithCurrentValue(
                        departmentOptions,
                        row.departmentText,
                      ).map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </TableCell>
                  <TableCell>
                    <input
                      checked={row.requestAccount}
                      className="size-4"
                      onChange={(event) =>
                        toggleRequestAccount(
                          row.rowNumber,
                          event.target.checked,
                        )
                      }
                      type="checkbox"
                    />
                  </TableCell>
                  <TableCell>
                    <input
                      className={inputClassName}
                      onChange={(event) =>
                        updateRow(
                          row.rowNumber,
                          "accountEmail",
                          event.target.value,
                        )
                      }
                      value={row.accountEmail}
                    />
                  </TableCell>
                  <TableCell>
                    <div className="space-y-1">
                      <StatusBadge row={row} />
                      {row.reason ? (
                        <p className="text-xs text-muted-foreground">
                          {row.reason}
                        </p>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      aria-label={`Remove row ${row.rowNumber}`}
                      onClick={() => removeRow(row.rowNumber)}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Remove
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <DialogFooter>
          <Button
            disabled={confirming}
            onClick={() => onOpenChange(false)}
            type="button"
            variant="outline"
          >
            Cancel
          </Button>
          <Button
            disabled={confirming || rows.length === 0 || attentionCount > 0}
            onClick={onConfirm}
            type="button"
          >
            {confirming ? (
              <Spinner aria-hidden="true" label={confirmLabel} />
            ) : null}
            {confirming ? "Importing" : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
