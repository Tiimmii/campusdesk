"use client";

import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { BulkActionConfirmDialog } from "@/components/admin/bulk-action-confirm-dialog";
import { BulkSelectionToolbar } from "@/components/admin/bulk-selection-toolbar";
import { useBulkRowSelection } from "@/components/admin/use-bulk-row-selection";
import { prospectEligibilityStatusLabel } from "@/features/records/prospect-constants";
import {
  bulkSetProspectEligibility,
  type AdmissionsExamPackageResultRow,
} from "@/features/admissions/exam-package-results-actions";
import { csvFilename, downloadCsv } from "@/lib/csv-export";

type EligibilityAction = "eligible" | "ineligible";

function ResultCell({
  result,
}: {
  result: AdmissionsExamPackageResultRow | undefined;
}) {
  // Not present in the package (shouldn't happen given how the columns
  // are derived from the same rows), or the prospect hasn't started this
  // exam's session yet (session_id null - 000094's own header: "includes
  // prospects who haven't started their session yet").
  if (!result || !result.sessionId) {
    return <span className="text-sm text-muted-foreground">Not started</span>;
  }

  const scoreLabel =
    result.score !== null ? `${result.score} / ${result.maxScore ?? "—"}` : "—";
  // Green when passed, red when explicitly failed, muted/neutral when
  // passed is null (not graded yet, or this exam has no passing_score
  // set) - never coerced to a false "Fail".
  const badgeVariant =
    result.passed === true
      ? "success"
      : result.passed === false
        ? "destructive"
        : "muted";
  const badgeLabel =
    result.passed === true
      ? "Pass"
      : result.passed === false
        ? "Fail"
        : "Not graded";

  return (
    <div className="space-y-1">
      <p className="text-sm">{scoreLabel}</p>
      <Badge variant={badgeVariant}>{badgeLabel}</Badge>
    </div>
  );
}

// A matrix, not a single aggregate score - get_admissions_exam_package_
// results returns one row per (prospect, exam-in-package) pair (confirmed
// design per 000094's own header comment), so rows/columns are derived
// client-side from the flat result list rather than fetched pre-shaped.
// Row checkboxes select PROSPECTS (bulk_set_prospect_eligibility acts on
// prospects, not on individual exam results), mirroring
// admissions-applications-table.tsx's own bulk-selection toolbar pattern
// (useBulkRowSelection + BulkSelectionToolbar + BulkActionConfirmDialog).
export function ExamPackageResultsTable({
  tenantId,
  tenantSlug,
  packageTitle,
  results,
  canManage,
}: {
  tenantId: string;
  tenantSlug: string;
  packageTitle: string;
  results: AdmissionsExamPackageResultRow[];
  canManage: boolean;
}) {
  const [isBulkUpdating, startBulkUpdate] = useTransition();
  const [confirmAction, setConfirmAction] = useState<EligibilityAction | null>(
    null,
  );

  const prospects = useMemo(() => {
    const seen = new Map<
      string,
      { prospectId: string; prospectName: string }
    >();
    for (const row of results) {
      if (!seen.has(row.prospectId)) {
        seen.set(row.prospectId, {
          prospectId: row.prospectId,
          prospectName: row.prospectName,
        });
      }
    }
    return Array.from(seen.values());
  }, [results]);

  const exams = useMemo(() => {
    const seen = new Map<string, string>();
    for (const row of results) {
      if (!seen.has(row.admissionsExamId)) {
        seen.set(row.admissionsExamId, row.examTitle);
      }
    }
    return Array.from(seen.entries()).map(([id, title]) => ({ id, title }));
  }, [results]);

  const cellByProspectAndExam = useMemo(() => {
    const map = new Map<string, AdmissionsExamPackageResultRow>();
    for (const row of results) {
      map.set(`${row.prospectId}:${row.admissionsExamId}`, row);
    }
    return map;
  }, [results]);

  // Wide format (one column-triple per exam) to match the grid the officer
  // is actually looking at, rather than the flat (prospect, exam) shape
  // the RPC itself returns - a spreadsheet opened straight from this
  // export should look like the on-screen matrix.
  function handleExport() {
    const headers = ["Prospect"];
    for (const exam of exams) {
      headers.push(
        `${exam.title} score`,
        `${exam.title} max score`,
        `${exam.title} result`,
      );
    }
    const rows = prospects.map((prospect) => {
      const row: (string | number)[] = [prospect.prospectName];
      for (const exam of exams) {
        const result = cellByProspectAndExam.get(
          `${prospect.prospectId}:${exam.id}`,
        );
        if (!result || !result.sessionId) {
          row.push("", "", "Not started");
        } else {
          row.push(
            result.score ?? "",
            result.maxScore ?? "",
            result.passed === true
              ? "Pass"
              : result.passed === false
                ? "Fail"
                : "Not graded",
          );
        }
      }
      return row;
    });
    downloadCsv(csvFilename(packageTitle, "results"), headers, rows);
  }

  const bulkEligibleIds = canManage
    ? prospects.map((prospect) => prospect.prospectId)
    : [];
  const bulkSelection = useBulkRowSelection(
    bulkEligibleIds,
    bulkEligibleIds.join(","),
  );

  function handleBulkEligibility() {
    if (!confirmAction) return;
    startBulkUpdate(async () => {
      const result = await bulkSetProspectEligibility(
        tenantId,
        tenantSlug,
        bulkSelection.selectedIds,
        confirmAction,
      );
      setConfirmAction(null);
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success(result.message ?? "Prospects updated.");
      bulkSelection.clear();
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button
          disabled={prospects.length === 0}
          onClick={handleExport}
          type="button"
          variant="outline"
        >
          Export CSV
        </Button>
      </div>
      {canManage ? (
        <BulkSelectionToolbar
          onClear={bulkSelection.clear}
          selectedCount={bulkSelection.selectedIds.length}
        >
          <Button
            onClick={() => setConfirmAction("eligible")}
            size="sm"
            type="button"
          >
            Mark eligible
          </Button>
          <Button
            onClick={() => setConfirmAction("ineligible")}
            size="sm"
            type="button"
            variant="outline"
          >
            Mark ineligible
          </Button>
        </BulkSelectionToolbar>
      ) : null}

      <div className="rounded-lg border">
        {prospects.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No prospects have been assigned this package yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {canManage ? (
                    <TableHead className="w-10">
                      <Checkbox
                        aria-label="Select all prospects"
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
                  <TableHead>Prospect</TableHead>
                  {exams.map((exam) => (
                    <TableHead key={exam.id}>{exam.title}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {prospects.map((prospect) => (
                  <TableRow
                    data-state={
                      bulkSelection.isSelected(prospect.prospectId)
                        ? "selected"
                        : undefined
                    }
                    key={prospect.prospectId}
                  >
                    {canManage ? (
                      <TableCell>
                        <Checkbox
                          aria-label={`Select ${prospect.prospectName}`}
                          checked={bulkSelection.isSelected(
                            prospect.prospectId,
                          )}
                          onCheckedChange={() =>
                            bulkSelection.toggle(prospect.prospectId)
                          }
                        />
                      </TableCell>
                    ) : null}
                    <TableCell className="font-medium">
                      {prospect.prospectName}
                    </TableCell>
                    {exams.map((exam) => (
                      <TableCell key={exam.id}>
                        <ResultCell
                          result={cellByProspectAndExam.get(
                            `${prospect.prospectId}:${exam.id}`,
                          )}
                        />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <BulkActionConfirmDialog
        confirmLabel={
          confirmAction
            ? `Mark ${prospectEligibilityStatusLabel(confirmAction)}`
            : "Confirm"
        }
        description={`This marks ${bulkSelection.selectedIds.length} selected prospect(s) as ${
          confirmAction ? prospectEligibilityStatusLabel(confirmAction) : ""
        }.`}
        isPending={isBulkUpdating}
        onConfirm={handleBulkEligibility}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null);
        }}
        open={confirmAction !== null}
        pendingLabel="Updating"
        title="Confirm eligibility update"
      />
    </div>
  );
}
