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
import type { AdmissionsExamSubmissionForGrading } from "@/features/admissions/exam-grading-actions";
import { csvFilename, downloadCsv } from "@/lib/csv-export";

const GRADING_STATUS_LABELS: Record<string, string> = {
  not_graded: "Not graded",
  partially_graded: "Partially graded",
  graded: "Graded",
};

// Forked from examinations/components/grading-queue-table.tsx - that file
// was the assigned structural precedent, not something safely importable
// as-is: it types its `submissions` prop against the examinations feature
// domain and links into the examinations grading route, so this needed its
// own copy either way. Search by prospect name only, no Class/Department
// columns or filters - prospects carry neither (000094's own header:
// "minus academic_level/department columns (prospects have none)").
export function AdmissionsExamGradingQueueTable({
  tenantSlug,
  admissionsExamId,
  examTitle,
  submissions,
}: {
  tenantSlug: string;
  admissionsExamId: string;
  examTitle: string;
  submissions: AdmissionsExamSubmissionForGrading[];
}) {
  const [search, setSearch] = useState("");

  const filteredSubmissions = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return submissions;
    return submissions.filter((submission) =>
      submission.prospectName.toLowerCase().includes(query),
    );
  }, [submissions, search]);

  // Exports whatever the current search leaves visible, same convention as
  // the Examinations grading queue's own export.
  function handleExport() {
    downloadCsv(
      csvFilename(examTitle, "grading-results"),
      [
        "Prospect",
        "Submitted",
        "Answered",
        "Grading status",
        "Score",
        "Max score",
      ],
      filteredSubmissions.map((submission) => [
        submission.prospectName,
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
            aria-label="Search submissions by prospect name"
            className="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Prospect name"
            type="search"
            value={search}
          />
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
            No submissions match this search.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Prospect</TableHead>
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
                        href={`/${tenantSlug}/admissions/exams/${admissionsExamId}/grading/${submission.sessionId}`}
                      >
                        {submission.prospectName}
                      </Link>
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
