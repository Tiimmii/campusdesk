import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000083_examination_session_support_student_details.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000083`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// User feedback (Manage sessions sheet): "It should have a search, filter
// by classes, departments and all" - impossible previously since the
// support RPCs never returned a student name at all, only a raw
// student_id UUID that was never even displayed. This migration adds
// student_name/academic_level_name/department_name (joined from
// students/academic_levels/departments) to both support RPCs, still
// answer-content-free (Resolved Decision 9 is untouched).

test("000083 drops both support RPCs before recreating them - RETURNS TABLE column-list changes are rejected by create or replace", () => {
  assert(
    migration.includes(
      "drop function if exists public.get_assessment_session_support_view(uuid, text, uuid);",
    ),
  );
  assert(
    migration.includes(
      "drop function if exists public.list_assessment_sessions_for_support(uuid, text, uuid);",
    ),
  );
  assert(
    migration.includes(
      "create function public.get_assessment_session_support_view(",
    ),
  );
  assert(
    migration.includes(
      "create function public.list_assessment_sessions_for_support(",
    ),
  );
});

test("both support RPCs now return student_name, academic_level_id/name, department_id/name joined from students/academic_levels/departments", () => {
  for (const fn of [
    "get_assessment_session_support_view",
    "list_assessment_sessions_for_support",
  ]) {
    const body = fnBody(fn);
    assert(
      body.includes(
        "student_name text,\n  academic_level_id uuid,\n  academic_level_name text,\n  department_id uuid,\n  department_name text,",
      ),
      `${fn} must declare the new columns`,
    );
    assert(body.includes("join public.students st on st.id = s.student_id"));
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
    assert(body.includes("st.first_name || ' ' || st.last_name"));
  }
});

test("both support RPCs keep #variable_conflict use_column and the same permission gate/grants as before", () => {
  for (const fn of [
    "get_assessment_session_support_view",
    "list_assessment_sessions_for_support",
  ]) {
    assert(fnBody(fn).includes("#variable_conflict use_column"));
    assert(
      fnBody(fn).includes(
        "resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment_session.support')",
      ),
    );
  }
  assert(
    migration.includes(
      "revoke all on function public.get_assessment_session_support_view(uuid, text, uuid) from public, anon, authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.get_assessment_session_support_view(uuid, text, uuid) to authenticated;",
    ),
  );
  assert(
    migration.includes(
      "revoke all on function public.list_assessment_sessions_for_support(uuid, text, uuid) from public, anon, authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.list_assessment_sessions_for_support(uuid, text, uuid) to authenticated;",
    ),
  );
});

// ---------------------------------------------------------------------------
// TypeScript layer
// ---------------------------------------------------------------------------

test("AssessmentSessionSupportView and both wrapper functions carry the new fields end to end", () => {
  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  assert(actions.includes("studentName: string;"));
  assert(actions.includes("academicLevelId: string | null;"));
  assert(actions.includes("academicLevelName: string | null;"));
  assert(actions.includes("departmentId: string | null;"));
  assert(actions.includes("departmentName: string | null;"));
  assert.equal(
    (actions.match(/studentName: row\.student_name,/g) ?? []).length,
    2,
    "both getAssessmentSessionSupportView and listAssessmentSessionsForSupport must map student_name",
  );
});

test("AssessmentSessionSupportSheet has a Refresh button, a student-name search input, and class/department filter selects, and renders the student name and class/department per row", () => {
  const sheet = read(
    "src/features/examinations/components/assessment-session-support-sheet.tsx",
  );
  assert(sheet.includes("Refresh\n            </Button>"));
  assert(sheet.includes('placeholder="Student name"'));
  assert(sheet.includes('aria-label="Filter by class"'));
  assert(sheet.includes('aria-label="Filter by department"'));
  assert(sheet.includes("filteredSessions"));
  assert(sheet.includes("{session.studentName}"));
});

test("AssessmentSessionSupportSheet filters client-side by search text, academic level, and department together (not a server round-trip per keystroke)", () => {
  const sheet = read(
    "src/features/examinations/components/assessment-session-support-sheet.tsx",
  );
  const start = sheet.indexOf("const filteredSessions = useMemo(");
  const end = sheet.indexOf(
    "}, [sessions, search, academicLevelFilter, departmentFilter]);",
  );
  assert(start !== -1 && end !== -1);
  const body = sheet.slice(start, end);
  assert(body.includes("session.studentName.toLowerCase().includes(query)"));
  assert(body.includes("session.academicLevelId !== academicLevelFilter"));
  assert(body.includes("session.departmentId !== departmentFilter"));
});

// ---------------------------------------------------------------------------
// Exam-taking runtime: exit-without-submitting + back links
// ---------------------------------------------------------------------------

test("AssessmentSessionRuntime has a deliberate 'Exit without submitting' control (not a plain back button) gated behind its own confirmation dialog", () => {
  const runtime = read(
    "src/features/examinations/components/assessment-session-runtime.tsx",
  );
  assert(runtime.includes("Exit without submitting"));
  assert(
    runtime.includes(
      "const [exitConfirmOpen, setExitConfirmOpen] = useState(false);",
    ),
  );
  assert(runtime.includes("onClick={() => setExitConfirmOpen(true)}"));
  assert(runtime.includes("function handleExitWithoutSubmitting()"));
  assert(runtime.includes("router.push(`/exam/${tenantSlug}`);"));
});

test("handleExitWithoutSubmitting flushes any pending debounced autosave before navigating away - an edit within the 800ms debounce window must not be lost on exit", () => {
  const runtime = read(
    "src/features/examinations/components/assessment-session-runtime.tsx",
  );
  const start = runtime.indexOf("function handleExitWithoutSubmitting()");
  const end = runtime.indexOf("\n  }", start);
  const body = runtime.slice(start, end);
  assert(body.includes("flushPendingSave();"));
});

test("the submitted and expired screens each link back to the exam landing page (user feedback: 'exit back to the landing page to put another access code/pin')", () => {
  const runtime = read(
    "src/features/examinations/components/assessment-session-runtime.tsx",
  );
  const submittedStart = runtime.indexOf('sessionState.status === "submitted"');
  const submittedEnd = runtime.indexOf('sessionState.status === "expired"');
  const submittedBlock = runtime.slice(submittedStart, submittedEnd);
  assert(submittedBlock.includes("Enter another access code"));
  assert(submittedBlock.includes("href={`/exam/${tenantSlug}`}"));

  const expiredStart = submittedEnd;
  const expiredEnd = runtime.indexOf("if (!currentQuestion)", expiredStart);
  const expiredBlock = runtime.slice(expiredStart, expiredEnd);
  assert(expiredBlock.includes("Back to landing page"));
  assert(expiredBlock.includes("href={`/exam/${tenantSlug}`}"));
});

test("AssessmentEntryForm links back to the exam landing page", () => {
  const form = read(
    "src/features/examinations/components/assessment-entry-form.tsx",
  );
  assert(form.includes("Back to assessment login"));
  assert(form.includes("href={`/exam/${tenantSlug}`}"));
});

// ---------------------------------------------------------------------------
// Systemic guard: whichever migration LAST redefines each support RPC
// keeps the pragma and the new columns.
// ---------------------------------------------------------------------------

test("Systemic guard: the current definition of both support RPCs keeps #variable_conflict use_column and student_name", () => {
  const migrationsDir = "supabase/migrations";
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort();

  for (const fnName of [
    "get_assessment_session_support_view",
    "list_assessment_sessions_for_support",
  ]) {
    let latestFile = null;
    let latestBody = null;
    for (const file of files) {
      const content = read(`${migrationsDir}/${file}`);
      const idx = content.indexOf(`function public.${fnName}(`);
      if (idx === -1) continue;
      const end = content.indexOf("\n$$;", idx);
      latestFile = file;
      latestBody = content.slice(idx, end);
    }
    assert(latestFile, `${fnName} must be defined somewhere`);
    assert(
      latestBody.includes("#variable_conflict use_column"),
      `${latestFile} (current definition of ${fnName}) must keep the pragma`,
    );
    assert(
      latestBody.includes("student_name"),
      `${latestFile} (current definition of ${fnName}) must keep student_name`,
    );
  }
});
