import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000087_student_records_scope_and_account_visibility_fix.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000087`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// Three bugs reported live for an HOD (scope-restricted, records.student.
// read only) viewing the Students table:
//   1. Unplaced students (no department/level at all) leaked through to a
//      scope-restricted actor, because has_student_scope's unplaced-record
//      branch only checked the ROLE's permission grant, never the ACTOR's
//      own membership scope.
//   2. "Account" showed "No account" for every student, because
//      student_accounts_select_permitted required records.student.manage
//      (which an HOD lacks by default) - RLS silently returned zero rows,
//      not an error, so every row rendered as accountless regardless of
//      the real state.
//   3. The class/department filter dropdowns showed every tenant-wide
//      option instead of just what's within the actor's own scope.

test("has_student_scope no longer has a branch that grants unplaced-record visibility purely from the role's permission grant, ignoring the actor's own membership scope", () => {
  const body = fnBody("has_student_scope");
  const unplacedBranchCount = (
    body.match(
      /target_academic_level_id is null\s*\n\s*and target_department_id is null/g,
    ) ?? []
  ).length;
  assert.equal(
    unplacedBranchCount,
    0,
    "the buggy standalone 'target unplaced + role has .manage' branch must be gone entirely",
  );
});

test("has_student_scope still grants a genuinely unrestricted actor (empty scope + records.student.manage) visibility into every student, unplaced or not - the legitimate case is preserved, not just the buggy shortcut removed", () => {
  const body = fnBody("has_student_scope");
  assert(
    body.includes(
      "m.scope -> 'academicLevelIds' is null\n          and m.scope -> 'departmentIds' is null\n          and exists (",
    ),
  );
  assert(body.includes("p.code = 'records.student.manage'"));
});

test("has_student_scope still grants visibility when the student's actual academic_level_id or department_id is explicitly within the actor's scope array (the normal, expected case for a scoped HOD)", () => {
  const body = fnBody("has_student_scope");
  assert(
    body.includes(
      "target_academic_level_id is not null\n          and m.scope -> 'academicLevelIds' ? target_academic_level_id::text",
    ),
  );
  assert(
    body.includes(
      "target_department_id is not null\n          and m.scope -> 'departmentIds' ? target_department_id::text",
    ),
  );
});

test("student_accounts_select_permitted is dropped and recreated to require records.student.read (not .manage) plus has_student_scope against the linked student - matches students_select_permitted's own requirement exactly, so account visibility never exceeds row visibility", () => {
  assert(
    migration.includes(
      "drop policy if exists student_accounts_select_permitted on public.student_accounts;",
    ),
  );
  const start = migration.indexOf(
    "create policy student_accounts_select_permitted",
  );
  assert(start !== -1);
  const policy = migration.slice(start);
  assert(
    policy.includes("has_tenant_permission(tenant_id, 'records.student.read')"),
  );
  assert(!policy.includes("'records.student.manage'"));
  assert(policy.includes("has_student_scope(student_accounts.tenant_id"));
  assert(policy.includes("from public.students s"));
  assert(policy.includes("s.id = student_accounts.student_id"));
});

// ---------------------------------------------------------------------------
// TypeScript layer - scoped filter dropdown options
// ---------------------------------------------------------------------------

test("scopeAcademicStructureOptions narrows options to a populated scope array, and leaves them unrestricted for true/'*'/absent (the RLS-unrestricted cases) - lives in student-records-section.tsx, deliberately NOT queries.ts (which has its own guardrail against reimplementing scope filtering)", () => {
  const queries = read("src/features/records/queries.ts");
  assert(
    !queries.includes("academicLevelIds") && !queries.includes(".scope"),
    "queries.ts's existing no-client-side-scope-filtering guardrail must stay intact",
  );

  const section = read(
    "src/features/records/components/student-records-section.tsx",
  );
  assert(section.includes("function scopeAcademicStructureOptions<"));
  const start = section.indexOf("function scopeAcademicStructureOptions<");
  const end = section.indexOf("\n}", start);
  const body = section.slice(start, end);
  assert(body.includes("if (!Array.isArray(value)) {"));
  assert(body.includes("return options;"));
  assert(body.includes("allowed.has(option.id)"));
});

test("StudentRecordsSection accepts a scope prop and applies it to the class/department FILTER dropdowns specifically (not the create-form's field options, which weren't part of what was reported)", () => {
  const section = read(
    "src/features/records/components/student-records-section.tsx",
  );
  assert(section.includes("scope: Record<string, unknown>;"));
  assert(
    section.includes(
      'scopeAcademicStructureOptions(\n    academicLevelOptions,\n    scope,\n    "academicLevelIds",\n  )',
    ),
  );
  assert(
    section.includes(
      'scopeAcademicStructureOptions(\n    departmentOptions,\n    scope,\n    "departmentIds",\n  )',
    ),
  );
  // academicLevelFieldOptions/departmentFieldOptions (create form) must
  // still be built from the full, unscoped option lists.
  const fieldOptionsStart = section.indexOf(
    "const academicLevelFieldOptions = [",
  );
  const fieldOptionsEnd = section.indexOf("const academicLevelFilterOptions");
  const fieldOptionsBlock = section.slice(fieldOptionsStart, fieldOptionsEnd);
  assert(
    !fieldOptionsBlock.includes("scopeAcademicStructureOptions"),
    "create-form field options must remain unscoped",
  );
});

test("the students page threads the actor's real membership scope through, not a hardcoded/empty placeholder", () => {
  const page = read("src/app/(tenant)/[tenantSlug]/records/students/page.tsx");
  assert(page.includes("scope={context.data.membership.scope}"));
});
