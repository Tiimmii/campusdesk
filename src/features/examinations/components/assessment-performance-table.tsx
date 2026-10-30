"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ASSESSMENT_STATUS_LABELS } from "@/features/examinations/assessment-list-query";
import type { AssessmentPerformanceRow } from "@/features/examinations/assessment-performance-queries";

// Not a plain "all" - a real academic level or department could legitimately
// be named "All", which would otherwise collide with this sentinel and make
// that specific dimension unselectable.
const ALL_VALUE = "__all__";

// Plain table with client-side dropdown filters over an already-fetched
// list - "by class"/"by department" (AC1) are filters over one dataset,
// not separate server aggregations (Resolved Decision 2). No chart/graph
// library - AC3's "no advanced analytics" line, and this codebase's chart
// infrastructure (Finance's Story 10.5) was built for that story's own
// explicit user request, not a standing convention this story inherits.
export function AssessmentPerformanceTable({
  tenantSlug,
  rows,
}: {
  tenantSlug: string;
  rows: AssessmentPerformanceRow[];
}) {
  const [academicLevelFilter, setAcademicLevelFilter] = useState(ALL_VALUE);
  const [departmentFilter, setDepartmentFilter] = useState(ALL_VALUE);

  const academicLevels = useMemo(
    () =>
      Array.from(
        new Set(
          rows
            .map((row) => row.academicLevelName)
            .filter((name): name is string => Boolean(name)),
        ),
      ).sort(),
    [rows],
  );
  const departments = useMemo(
    () =>
      Array.from(
        new Set(
          rows
            .map((row) => row.departmentName)
            .filter((name): name is string => Boolean(name)),
        ),
      ).sort(),
    [rows],
  );

  const filteredRows = rows.filter((row) => {
    if (
      academicLevelFilter !== ALL_VALUE &&
      row.academicLevelName !== academicLevelFilter
    ) {
      return false;
    }
    if (
      departmentFilter !== ALL_VALUE &&
      row.departmentName !== departmentFilter
    ) {
      return false;
    }
    return true;
  });

  const hasActiveFilter =
    academicLevelFilter !== ALL_VALUE || departmentFilter !== ALL_VALUE;

  return (
    <div className="space-y-4">
      {academicLevels.length > 0 || departments.length > 0 ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {academicLevels.length > 0 ? (
            <label className="flex items-center gap-2">
              Class
              <select
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                onChange={(event) => setAcademicLevelFilter(event.target.value)}
                value={academicLevelFilter}
              >
                <option value={ALL_VALUE}>All</option>
                {academicLevels.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {departments.length > 0 ? (
            <label className="flex items-center gap-2">
              Department
              <select
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                onChange={(event) => setDepartmentFilter(event.target.value)}
                value={departmentFilter}
              >
                <option value={ALL_VALUE}>All</option>
                {departments.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      ) : null}

      <div className="rounded-lg border">
        {filteredRows.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            {hasActiveFilter
              ? "No assessments match these filters."
              : "No assessments in your scope yet."}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Assessment</TableHead>
                  <TableHead>Scope</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Graded / submitted</TableHead>
                  <TableHead>Average</TableHead>
                  <TableHead>Pass rate</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRows.map((row) => (
                  <TableRow key={row.assessmentId}>
                    <TableCell className="font-medium">
                      <Link
                        className="underline-offset-4 hover:underline"
                        href={`/${tenantSlug}/examinations/assessments/${row.assessmentId}/grading`}
                      >
                        {row.assessmentTitle}
                      </Link>
                      {row.published ? (
                        <Badge className="ml-2" variant="outline">
                          Published
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {[
                        row.subjectName,
                        row.academicLevelName,
                        row.departmentName,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          row.status === "archived" ? "muted" : "default"
                        }
                      >
                        {ASSESSMENT_STATUS_LABELS[
                          row.status as keyof typeof ASSESSMENT_STATUS_LABELS
                        ] ?? row.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {row.gradedCount} / {row.submittedCount}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {row.averagePercentage !== null ? (
                        <>
                          <div>{row.averagePercentage.toFixed(1)}%</div>
                          {row.averageScore !== null ? (
                            <div className="text-xs">
                              {row.averageScore.toFixed(1)} /{" "}
                              {row.maxPossibleScore}
                            </div>
                          ) : null}
                        </>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {row.passRate !== null
                        ? `${row.passRate.toFixed(1)}%`
                        : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </div>
  );
}
