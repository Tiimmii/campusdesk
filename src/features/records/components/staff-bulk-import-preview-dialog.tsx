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
import type { StaffImportPreviewRow } from "@/lib/inngest/functions/staff-bulk-import";

export type EditableStaffPreviewRow = StaffImportPreviewRow & {
  edited?: boolean;
};

const inputClassName =
  "h-8 w-full rounded-md border border-input bg-background px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

// A spreadsheet value that doesn't match any known option is kept selected
// (instead of silently resetting to blank) so the reviewer can see and fix
// exactly what didn't match, rather than losing what was typed.
function optionsWithCurrentValue(options: string[], currentValue: string) {
  if (!currentValue || options.includes(currentValue)) {
    return options;
  }
  return [currentValue, ...options];
}

const STAFF_EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Mirrors validateStaffImportRow's rules (src/lib/inngest/functions/staff-
// bulk-import.ts) closely enough to gate the confirm button live in the
// browser as the reviewer edits rows - the authoritative re-validation
// (with full role-id resolution) still happens server-side at confirm time
// regardless, so this only needs to agree on ready vs. not-ready, not
// reproduce the exact server error codes.
function computeLiveRows(
  rows: EditableStaffPreviewRow[],
  roleOptions: string[],
): EditableStaffPreviewRow[] {
  const normalizedRoleOptions = roleOptions.map((option) =>
    option.trim().toLowerCase(),
  );
  const seenEmails = new Set<string>();

  return rows.map((row) => {
    const email = row.email.trim().toLowerCase();
    const displayName = row.displayName.trim();
    const roleText = row.roleText.trim().toLowerCase();

    if (!email || !STAFF_EMAIL_REGEX.test(email)) {
      return {
        ...row,
        status: "invalid",
        reason: "Missing or invalid email address.",
      };
    }

    if (!displayName) {
      return { ...row, status: "invalid", reason: "Missing display name." };
    }

    if (!normalizedRoleOptions.includes(roleText)) {
      return {
        ...row,
        status: "invalid",
        reason: `Role "${row.roleText.trim() || "(blank)"}" does not match an assignable role.`,
      };
    }

    if (seenEmails.has(email)) {
      return {
        ...row,
        status: "duplicate_in_file",
        reason:
          "Duplicate email within this file - only the first occurrence is imported.",
      };
    }
    seenEmails.add(email);

    return { ...row, status: "valid", reason: undefined };
  });
}

function StatusBadge({ row }: { row: EditableStaffPreviewRow }) {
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
// the browser (computeLiveRows) so the confirm button can gate on "every row
// is actually ready", not just "a row exists" - the authoritative
// re-validation (with full role-id resolution) still happens server-side
// when the user confirms.
export function StaffBulkImportPreviewDialog({
  open,
  onOpenChange,
  title,
  description,
  rows,
  onRowsChange,
  onConfirm,
  confirmLabel,
  confirming,
  roleOptions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  rows: EditableStaffPreviewRow[];
  onRowsChange: (rows: EditableStaffPreviewRow[]) => void;
  onConfirm: () => void;
  confirmLabel: string;
  confirming: boolean;
  roleOptions: string[];
}) {
  const [search, setSearch] = useState("");

  const liveRows = useMemo(
    () => computeLiveRows(rows, roleOptions),
    [rows, roleOptions],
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
        row.email.toLowerCase().includes(normalized) ||
        row.displayName.toLowerCase().includes(normalized) ||
        row.roleText.toLowerCase().includes(normalized) ||
        String(row.rowNumber).includes(normalized),
    );
  }, [liveRows, search]);

  function updateRow(
    rowNumber: number,
    field: "email" | "displayName" | "roleText",
    value: string,
  ) {
    onRowsChange(
      rows.map((row) =>
        row.rowNumber === rowNumber
          ? { ...row, [field]: value, edited: true }
          : row,
      ),
    );
  }

  function removeRow(rowNumber: number) {
    onRowsChange(rows.filter((row) => row.rowNumber !== rowNumber));
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="flex max-h-[90vh] w-full flex-col sm:max-w-6xl">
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
            placeholder="Email, name, role, or row number"
            type="search"
            value={search}
          />
        </label>

        <div className="min-h-0 flex-1 overflow-auto rounded-md border">
          <Table aria-label="Staff import preview" className="border-collapse">
            <TableHeader>
              <TableRow className="border-t-0">
                <TableHead className="w-16">Row</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Display name</TableHead>
                <TableHead>Role</TableHead>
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
                    colSpan={6}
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
                        updateRow(row.rowNumber, "email", event.target.value)
                      }
                      value={row.email}
                    />
                  </TableCell>
                  <TableCell>
                    <input
                      className={inputClassName}
                      onChange={(event) =>
                        updateRow(
                          row.rowNumber,
                          "displayName",
                          event.target.value,
                        )
                      }
                      value={row.displayName}
                    />
                  </TableCell>
                  <TableCell>
                    <select
                      className={inputClassName}
                      onChange={(event) =>
                        updateRow(row.rowNumber, "roleText", event.target.value)
                      }
                      value={row.roleText}
                    >
                      <option value="">Not set</option>
                      {optionsWithCurrentValue(roleOptions, row.roleText).map(
                        (option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ),
                      )}
                    </select>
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
