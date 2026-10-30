import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// User request: "I should be able to export results for any assessment
// prospect or student." Three export points, one per results view already
// built this session: the Examinations grading queue (students, per
// assessment), the Admissions exam grading queue (prospects, per exam),
// and the admissions exam package results grid (prospects, multi-exam
// matrix). All three share a new csv-export.ts utility rather than each
// re-implementing the quote-escape-and-download snippet a third time.

test("csv-export.ts provides a shared downloadCsv/csvFilename pair, matching assessment-access-code-dialog.tsx's own pre-existing local pattern (quote-escaped cells, Blob + anchor download, sanitized filename)", () => {
  const lib = read("src/lib/csv-export.ts");
  assert(lib.includes("export function downloadCsv("));
  assert(lib.includes("export function csvFilename("));
  assert(lib.includes("replaceAll('\"', '\"\"')"));
  assert(lib.includes("text/csv;charset=utf-8;"));
  assert(lib.includes("URL.createObjectURL"));
  assert(lib.includes("URL.revokeObjectURL"));
});

test("the Examinations grading queue (students) exports the currently FILTERED list, not the unfiltered full submissions array, respecting search/Class/Department", () => {
  const component = read(
    "src/features/examinations/components/grading-queue-table.tsx",
  );
  assert(
    component.includes(
      'import { csvFilename, downloadCsv } from "@/lib/csv-export";',
    ),
  );
  assert(component.includes("function handleExport()"));
  assert(component.includes("filteredSubmissions.map((submission) =>"));
  assert(component.includes('csvFilename(assessmentTitle, "grading-results")'));
  assert(component.includes('"Student",'));
  assert(component.includes('"Class",'));
  assert(component.includes('"Department",'));
});

test("the grading queue page threads assessmentTitle down for the export filename", () => {
  const page = read(
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/[assessmentId]/grading/page.tsx",
  );
  assert(page.includes("assessmentTitle={assessment.title}"));
});

test("the Admissions exam grading queue (prospects) exports the currently searched list, with no Class/Department columns (prospects have none)", () => {
  const component = read(
    "src/features/admissions/components/admissions-exam-grading-queue-table.tsx",
  );
  assert(
    component.includes(
      'import { csvFilename, downloadCsv } from "@/lib/csv-export";',
    ),
  );
  assert(component.includes("function handleExport()"));
  assert(component.includes("filteredSubmissions.map((submission) =>"));
  assert(component.includes('csvFilename(examTitle, "grading-results")'));
  assert(!component.includes('"Class",'));
  assert(!component.includes('"Department",'));
});

test("the admissions exam grading page threads examTitle down for the export filename", () => {
  const page = read(
    "src/app/(tenant)/[tenantSlug]/admissions/exams/[examId]/grading/page.tsx",
  );
  assert(page.includes("examTitle={exam.title}"));
});

test("the package results grid exports a WIDE matrix (one score/max/result column-triple per exam) matching the on-screen grid, not the flat (prospect, exam) row shape the RPC returns", () => {
  const component = read(
    "src/features/admissions/components/exam-package-results-table.tsx",
  );
  assert(
    component.includes(
      'import { csvFilename, downloadCsv } from "@/lib/csv-export";',
    ),
  );
  assert(component.includes("function handleExport()"));
  assert(component.includes("`${exam.title} score`"));
  assert(component.includes("`${exam.title} max score`"));
  assert(component.includes("`${exam.title} result`"));
  assert(component.includes('csvFilename(packageTitle, "results")'));
  assert(
    component.includes('row.push("", "", "Not started");'),
    "a prospect who hasn't started an exam yet must export as 'Not started', not blank cells with no explanation",
  );
});

test("the package results page threads packageTitle down for the export filename", () => {
  const page = read(
    "src/app/(tenant)/[tenantSlug]/admissions/exam-packages/[packageId]/results/page.tsx",
  );
  assert(page.includes("packageTitle={examPackage.title}"));
});

test("every export button is disabled when there is nothing to export, never a dead click", () => {
  const examinations = read(
    "src/features/examinations/components/grading-queue-table.tsx",
  );
  assert(examinations.includes("disabled={filteredSubmissions.length === 0}"));

  const admissionsGrading = read(
    "src/features/admissions/components/admissions-exam-grading-queue-table.tsx",
  );
  assert(
    admissionsGrading.includes("disabled={filteredSubmissions.length === 0}"),
  );

  const packageResults = read(
    "src/features/admissions/components/exam-package-results-table.tsx",
  );
  assert(packageResults.includes("disabled={prospects.length === 0}"));
});
