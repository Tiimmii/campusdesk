"use client";

import { useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const PAGE_SIZE = 25;

export type BulkImportRowResultRow = {
  rowNumber: number;
  identifier: string | null;
  secondaryIdentifier?: string | null;
  outcome: string;
  reason?: string;
};

export type BulkImportOutcomeMeta = {
  label: string;
  tone: "success" | "secondary" | "destructive";
};

function OutcomeBadge({
  outcome,
  outcomeMeta,
}: {
  outcome: string;
  outcomeMeta: Record<string, BulkImportOutcomeMeta>;
}) {
  const meta = outcomeMeta[outcome] ?? { label: outcome, tone: "secondary" };
  return <Badge variant={meta.tone}>{meta.label}</Badge>;
}

// Renders row_results (up to 500 entries per job) as a filterable, searchable,
// paginated table instead of one long paragraph - a job with hundreds of
// failed rows out of thousands total should be scannable, not a wall of
// concatenated text. All filtering/pagination is client-side since the full
// row_results array is already loaded with the job (bounded by the row cap).
export function BulkImportRowResultsTable({
  rows,
  identifierLabel,
  secondaryIdentifierLabel,
  outcomeMeta,
}: {
  rows: BulkImportRowResultRow[];
  identifierLabel: string;
  secondaryIdentifierLabel?: string;
  outcomeMeta: Record<string, BulkImportOutcomeMeta>;
}) {
  const [outcomeFilter, setOutcomeFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const outcomeOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      counts.set(row.outcome, (counts.get(row.outcome) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [rows]);

  const filtered = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (outcomeFilter !== "all" && row.outcome !== outcomeFilter) {
        return false;
      }
      if (!normalizedSearch) {
        return true;
      }
      return (
        row.identifier?.toLowerCase().includes(normalizedSearch) ||
        row.secondaryIdentifier?.toLowerCase().includes(normalizedSearch) ||
        row.reason?.toLowerCase().includes(normalizedSearch) ||
        String(row.rowNumber).includes(normalizedSearch)
      );
    });
  }, [rows, outcomeFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filtered.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <label className="grid gap-1 text-sm font-medium sm:w-56">
          Outcome
          <select
            className="h-9 rounded-md border border-input bg-background px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            onChange={(event) => {
              setOutcomeFilter(event.target.value);
              setPage(1);
            }}
            value={outcomeFilter}
          >
            <option value="all">All outcomes ({rows.length})</option>
            {outcomeOptions.map(([outcome, count]) => (
              <option key={outcome} value={outcome}>
                {(outcomeMeta[outcome]?.label ?? outcome) + ` (${count})`}
              </option>
            ))}
          </select>
        </label>
        <label className="grid flex-1 gap-1 text-sm font-medium">
          Search
          <input
            className="h-9 rounded-md border border-input bg-background px-2 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder={`${identifierLabel}, reason, or row number`}
            type="search"
            value={search}
          />
        </label>
      </div>

      {filtered.length === 0 ? (
        <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
          No rows match this filter.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table aria-label="Import row results" className="border-collapse">
            <TableHeader>
              <TableRow className="border-t-0">
                <TableHead>Row</TableHead>
                {secondaryIdentifierLabel ? (
                  <TableHead>{secondaryIdentifierLabel}</TableHead>
                ) : null}
                <TableHead>{identifierLabel}</TableHead>
                <TableHead>Outcome</TableHead>
                <TableHead>Reason</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.map((row) => (
                <TableRow key={row.rowNumber}>
                  <TableCell>{row.rowNumber}</TableCell>
                  {secondaryIdentifierLabel ? (
                    <TableCell>
                      {row.secondaryIdentifier ?? "Not set"}
                    </TableCell>
                  ) : null}
                  <TableCell>{row.identifier ?? "Not set"}</TableCell>
                  <TableCell>
                    <OutcomeBadge
                      outcome={row.outcome}
                      outcomeMeta={outcomeMeta}
                    />
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {row.reason ?? "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {totalPages > 1 ? (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <p>
            Page {currentPage} of {totalPages} · {filtered.length} matching rows
          </p>
          <div className="flex gap-2">
            <Button
              disabled={currentPage <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              size="sm"
              type="button"
              variant="outline"
            >
              Previous
            </Button>
            <Button
              disabled={currentPage >= totalPages}
              onClick={() =>
                setPage((current) => Math.min(totalPages, current + 1))
              }
              size="sm"
              type="button"
              variant="outline"
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
