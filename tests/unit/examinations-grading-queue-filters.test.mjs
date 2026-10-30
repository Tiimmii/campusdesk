import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000090_grading_queue_student_details.sql",
);

// User request: filter the Grade submissions queue by student/class/
// department (search too) - mirrors the search + Class/Department filter
// already built for the Manage Sessions (ICT support) sheet (000083).
// list_assessment_submissions_for_grading previously returned only
// student_name, nothing to filter class/department by.

test("list_assessment_submissions_for_grading is dropped and recreated (RETURNS TABLE column-list change) with academic_level_id/name and department_id/name added, joined from students/academic_levels/departments", () => {
  assert(
    migration.includes(
      "drop function if exists public.list_assessment_submissions_for_grading(uuid, text, uuid);",
    ),
  );
  const start = migration.indexOf(
    "function public.list_assessment_submissions_for_grading(",
  );
  assert(start !== -1);
  const end = migration.indexOf("\n$$;", start);
  const body = migration.slice(start, end);

  assert(body.includes("academic_level_id uuid,"));
  assert(body.includes("academic_level_name text,"));
  assert(body.includes("department_id uuid,"));
  assert(body.includes("department_name text,"));
  assert(
    body.includes(
      "left join public.academic_levels al on al.id = st.academic_level_id",
    ),
  );
  assert(
    body.includes(
      "left join public.departments dept on dept.id = st.department_id",
    ),
  );
});

test("the pre-existing scope/permission checks and scoring subqueries survive unchanged", () => {
  const start = migration.indexOf(
    "function public.list_assessment_submissions_for_grading(",
  );
  const end = migration.indexOf("\n$$;", start);
  const body = migration.slice(start, end);

  assert(body.includes("'examinations.assessment.grade'"));
  assert(body.includes("has_assessment_scope"));
  assert(body.includes("EXAMINATION_ASSESSMENT_NOT_FOUND"));
  assert(body.includes("EXAMINATION_FORBIDDEN"));
  assert(body.includes("s.status = 'submitted'"));
  assert(body.includes("s.superseded_at is null"));
});

test("grant/revoke statements match the established pattern - revoked from public/anon/authenticated, granted back to authenticated only", () => {
  assert(
    migration.includes(
      "revoke all on function public.list_assessment_submissions_for_grading(uuid, text, uuid) from public, anon, authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.list_assessment_submissions_for_grading(uuid, text, uuid) to authenticated;",
    ),
  );
});

// ---------------------------------------------------------------------------
// TypeScript layer
// ---------------------------------------------------------------------------

test("AssessmentSubmissionForGrading and its RPC row mapping carry the new academic level/department fields end to end", () => {
  const actions = read(
    "src/features/examinations/assessment-grading-actions.ts",
  );
  assert(actions.includes("academicLevelId: string | null;"));
  assert(actions.includes("academicLevelName: string | null;"));
  assert(actions.includes("departmentId: string | null;"));
  assert(actions.includes("departmentName: string | null;"));
  assert(actions.includes("academicLevelId: row.academic_level_id,"));
  assert(actions.includes("academicLevelName: row.academic_level_name,"));
  assert(actions.includes("departmentId: row.department_id,"));
  assert(actions.includes("departmentName: row.department_name,"));
});

test("GradingQueueTable derives Class/Department filter options from the loaded submissions and filters client-side by search text + both dropdowns", () => {
  const component = read(
    "src/features/examinations/components/grading-queue-table.tsx",
  );
  assert(component.includes('"use client"'));
  assert(component.includes("academicLevelOptions"));
  assert(component.includes("departmentOptions"));
  assert(component.includes("filteredSubmissions"));
  assert(
    component.includes("submission.studentName.toLowerCase().includes(query)"),
  );
  assert(
    component.includes("submission.academicLevelId !== academicLevelFilter"),
  );
  assert(component.includes("submission.departmentId !== departmentFilter"));
  assert(component.includes('aria-label="Search submissions by student name"'));
  assert(component.includes('aria-label="Filter by class"'));
  assert(component.includes('aria-label="Filter by department"'));
});

test("the grading queue page delegates to GradingQueueTable instead of rendering the table inline, still passing tenantSlug/assessmentId/submissions", () => {
  const page = read(
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/[assessmentId]/grading/page.tsx",
  );
  assert(page.includes("import { GradingQueueTable }"));
  assert(page.includes("<GradingQueueTable"));
  assert(page.includes("assessmentId={assessmentId}"));
  assert(page.includes("submissions={submissions}"));
  assert(page.includes("tenantSlug={tenantSlug}"));
  assert(
    !page.includes("<Table>"),
    "the raw table markup should have moved into GradingQueueTable, not stayed inline in the page",
  );
});
