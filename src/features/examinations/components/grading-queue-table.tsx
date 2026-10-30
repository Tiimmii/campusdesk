"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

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
import type { AssessmentSubmissionForGrading } from "@/features/examinations/assessment-grading-actions";
import { csvFilename, downloadCsv } from "@/lib/csv-export";

const GRADING_STATUS_LABELS: Record<string, string> = {
  not_graded: "Not graded",
  partially_graded: "Partially graded",
  graded: "Graded",
};

// Mirrors assessment-session-support-sheet.tsx's search + Class/Department
// filter pattern exactly - options derived from whatever's already loaded
// (not a separate query), filtering runs client-side against the one
// assessment's submission list, which is small enough not to need its own
// fetch.
export function GradingQueueTable({
  tenantSlug,
  assessmentId,
  assessmentTitle,
  submissions,
}: {
  tenantSlug: string;
  assessmentId: string;
  assessmentTitle: string;
  submissions: AssessmentSubmissionForGrading[];
}) {
  const [search, setSearch] = useState("");
  const [academicLevelFilter, setAcademicLevelFilter] = useState("all");
  const [departmentFilter, setDepartmentFilter] = useState("all");

  const academicLevelOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const submission of submissions) {
      if (submission.academicLevelId && submission.academicLevelName) {
        seen.set(submission.academicLevelId, submission.academicLevelName);
      }
    }
    return Array.from(seen.entries());
  }, [submissions]);

  const departmentOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const submission of submissions) {
      if (submission.departmentId && submission.departmentName) {
        seen.set(submission.departmentId, submission.departmentName);
      }
    }
    return Array.from(seen.entries());
  }, [submissions]);

  const filteredSubmissions = useMemo(() => {
    const query = search.trim().toLowerCase();
    return submissions.filter((submission) => {
      if (query && !submission.studentName.toLowerCase().includes(query))
        return false;
      if (
        academicLevelFilter !== "all" &&
        submission.academicLevelId !== academicLevelFilter
      )
        return false;
      if (
        departmentFilter !== "all" &&
        submission.departmentId !== departmentFilter
      )
        return false;
      return true;
    });
  }, [submissions, search, academicLevelFilter, departmentFilter]);

  // Exports whatever is currently visible (respects search/Class/
  // Department filters), not the unfiltered full list - matches "export
  // what I'm looking at" over "export everything regardless of filters".
  function handleExport() {
    downloadCsv(
      csvFilename(assessmentTitle, "grading-results"),
      [
        "Student",
        "Class",
        "Department",
        "Entry method",
        "Submitted",
        "Answered",
        "Grading status",
        "Score",
        "Max score",
      ],
      filteredSubmissions.map((submission) => [
        submission.studentName,
        submission.academicLevelName ?? "",
        submission.departmentName ?? "",
        submission.entryMethod === "access_code" ? "Access code" : "Signed in",
        submission.submittedAt
          ? new Date(submission.submittedAt).toLocaleString()
          : "",
        `${submission.answeredCount} / ${submission.totalQuestions}`,
        GRADING_STATUS_LABELS[submission.gradingStatus] ??
          submission.gradingStatus,
        submission.totalScore ?? "",
        submission.maxPossibleScore ?? "",
      ]),
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid flex-1 gap-1 text-sm font-medium">
          Search
          <input
            aria-label="Search submissions by student name"
            className="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Student name"
            type="search"
            value={search}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Class
          <select
            aria-label="Filter by class"
            className="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            onChange={(event) => setAcademicLevelFilter(event.target.value)}
            value={academicLevelFilter}
          >
            <option value="all">All classes</option>
            {academicLevelOptions.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Department
          <select
            aria-label="Filter by department"
            className="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            onChange={(event) => setDepartmentFilter(event.target.value)}
            value={departmentFilter}
          >
            <option value="all">All departments</option>
            {departmentOptions.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <Button
          disabled={filteredSubmissions.length === 0}
          onClick={handleExport}
          type="button"
          variant="outline"
        >
          Export CSV
        </Button>
      </div>

      <div className="rounded-lg border">
        {submissions.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No submissions yet.
          </div>
        ) : filteredSubmissions.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No submissions match this search or filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Class</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Entry method</TableHead>
                  <TableHead>Submitted</TableHead>
                  <TableHead>Answered</TableHead>
                  <TableHead>Grading status</TableHead>
                  <TableHead>Score</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredSubmissions.map((submission) => (
                  <TableRow key={submission.sessionId}>
                    <TableCell className="font-medium">
                      <Link
                        className="underline-offset-4 hover:underline"
                        href={`/${tenantSlug}/examinations/assessments/${assessmentId}/grading/${submission.sessionId}`}
                      >
                        {submission.studentName}
                      </Link>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {submission.academicLevelName ?? "—"}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {submission.departmentName ?? "—"}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {submission.entryMethod === "access_code"
                        ? "Access code"
                        : "Signed in"}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {submission.submittedAt
                        ? new Date(submission.submittedAt).toLocaleString()
                        : "—"}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {submission.answeredCount} / {submission.totalQuestions}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          submission.gradingStatus === "graded"
                            ? "default"
                            : "outline"
                        }
                      >
                        {GRADING_STATUS_LABELS[submission.gradingStatus] ??
                          submission.gradingStatus}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {submission.totalScore ?? "—"} /{" "}
                      {submission.maxPossibleScore ?? "—"}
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
