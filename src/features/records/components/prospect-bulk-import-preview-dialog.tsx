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
import type { ProspectImportPreviewRow } from "@/lib/inngest/functions/prospect-bulk-import";

export type EditableProspectPreviewRow = ProspectImportPreviewRow & {
  edited?: boolean;
};

type EditableField =
  | "firstName"
  | "lastName"
  | "email"
  | "phone"
  | "dateOfBirth";

const inputClassName =
  "h-8 w-full min-w-24 rounded-md border border-input bg-background px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

const PROSPECT_EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

// Mirrors validateProspectImportRow's rules (src/lib/inngest/functions/
// prospect-bulk-import.ts) so the confirm button can gate live in the
// browser as the reviewer edits rows - the authoritative re-validation
// still happens server-side when the user confirms.
function computeLiveRows(
  rows: EditableProspectPreviewRow[],
): EditableProspectPreviewRow[] {
  const seenEmails = new Set<string>();
  const seenNamesWithoutEmail = new Map<string, number>();

  return rows.map((row) => {
    const firstName = row.firstName.trim();
    const lastName = row.lastName.trim();
    const email = row.email.trim().toLowerCase();
    const dateOfBirth = row.dateOfBirth.trim();

    if (!firstName || !lastName) {
      return {
        ...row,
        status: "invalid",
        reason: "Missing firstName or lastName.",
      };
    }

    if (email && !PROSPECT_EMAIL_REGEX.test(email)) {
      return { ...row, status: "invalid", reason: "email is not valid." };
    }

    if (dateOfBirth && !ISO_DATE_REGEX.test(dateOfBirth)) {
      return {
        ...row,
        status: "invalid",
        reason: "dateOfBirth must use YYYY-MM-DD.",
      };
    }

    if (email && seenEmails.has(email)) {
      return {
        ...row,
        status: "duplicate_in_file",
        reason:
          "Duplicate email within this file - only the first occurrence is imported.",
      };
    }
    if (email) {
      seenEmails.add(email);
    }

    let nameWarning: string | undefined;
    if (!email) {
      const nameKey = `${firstName.toLowerCase()}|${lastName.toLowerCase()}`;
      const firstSeenRow = seenNamesWithoutEmail.get(nameKey);
      if (firstSeenRow) {
        nameWarning = `Same name as row ${firstSeenRow}, and neither has an email to confirm they're different people - check before importing.`;
      } else {
        seenNamesWithoutEmail.set(nameKey, row.rowNumber);
      }
    }

    return { ...row, status: "valid", reason: nameWarning };
  });
}

function StatusBadge({ row }: { row: EditableProspectPreviewRow }) {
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
// row is visible and editable before anything is actually imported. Every
// edit is re-validated live in the browser (computeLiveRows) so the confirm
// button can gate on "every row is actually ready".
export function ProspectBulkImportPreviewDialog({
  open,
  onOpenChange,
  title,
  description,
  rows,
  onRowsChange,
  onConfirm,
  confirmLabel,
  confirming,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  rows: EditableProspectPreviewRow[];
  onRowsChange: (rows: EditableProspectPreviewRow[]) => void;
  onConfirm: () => void;
  confirmLabel: string;
  confirming: boolean;
}) {
  const [search, setSearch] = useState("");

  const liveRows = useMemo(() => computeLiveRows(rows), [rows]);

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
        row.email.toLowerCase().includes(normalized) ||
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
            placeholder="Name, email, or row number"
            type="search"
            value={search}
          />
        </label>

        <div className="min-h-0 flex-1 overflow-auto rounded-md border">
          <Table
            aria-label="Prospect import preview"
            className="border-collapse"
          >
            <TableHeader>
              <TableRow className="border-t-0">
                <TableHead className="w-14">Row</TableHead>
                <TableHead>First name</TableHead>
                <TableHead>Last name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Date of birth</TableHead>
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
                    colSpan={7}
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
                        updateRow(row.rowNumber, "email", event.target.value)
                      }
                      value={row.email}
                    />
                  </TableCell>
                  <TableCell>
                    <input
                      className={inputClassName}
                      onChange={(event) =>
                        updateRow(row.rowNumber, "phone", event.target.value)
                      }
                      value={row.phone}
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
