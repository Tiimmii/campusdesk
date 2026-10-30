import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const questionBanksMigration = read(
  "supabase/migrations/000059_examination_question_banks.sql",
);
const migration = read(
  "supabase/migrations/000060_examination_assessments.sql",
);

test("Story 11.2 grants examinations.assessment.read/.manage to school_administrator/hod/teacher only", () => {
  for (const token of [
    "examinations.assessment.read",
    "examinations.assessment.manage",
    "'school_administrator', 'examinations.assessment.manage', true",
    "'hod', 'examinations.assessment.manage', true",
    "'teacher', 'examinations.assessment.manage', true",
  ]) {
    assert(migration.includes(token), `missing migration token: ${token}`);
  }
  for (const forbiddenRole of [
    "ict_administrator",
    "parent_guardian",
    "student",
  ]) {
    assert(
      !migration.includes(`'${forbiddenRole}', 'examinations.assessment`),
      `${forbiddenRole} must not be granted any examinations.assessment permission`,
    );
  }
});

test("Story 11.2's has_assessment_scope mirrors has_question_bank_scope's unrestricted-only-with-manage-permission logic", () => {
  const start = migration.indexOf(
    "create or replace function public.has_assessment_scope(",
  );
  const end = migration.indexOf("$$;", start);
  const body = migration.slice(start, end);

  for (const token of [
    "m.scope -> 'academicLevelIds' is null",
    "m.scope -> 'departmentIds' is null",
    "p.code = 'examinations.assessment.manage'",
    "target_academic_level_id is not null",
    "m.scope -> 'academicLevelIds' ? target_academic_level_id::text",
    "target_department_id is not null",
    "m.scope -> 'departmentIds' ? target_department_id::text",
  ]) {
    assert(body.includes(token), `has_assessment_scope missing: ${token}`);
  }
});

test("Story 11.2 does not modify resolve_examination_actor's signature (no 4th parameter, no default added)", () => {
  assert(
    !migration.includes(
      "create or replace function public.resolve_examination_actor",
    ),
    "resolve_examination_actor must not be redefined in this migration - reuse 000059's signature unchanged",
  );
});

test("Story 11.2's assessments and assessment_questions tables have no direct DML grants - all writes RPC-mediated", () => {
  for (const table of ["assessments", "assessment_questions"]) {
    assert(
      migration.includes(
        `revoke all on public.${table} from public, anon, authenticated`,
      ),
      `expected raw mutation revoked on ${table}`,
    );
    assert(
      migration.includes(`grant select on public.${table} to authenticated`),
      `expected select granted on ${table}`,
    );
  }
  assert(
    !migration.includes("grant insert on public.assessments") &&
      !migration.includes("grant update on public.assessments") &&
      !migration.includes("grant delete on public.assessments"),
    "assessments must never receive a direct insert/update/delete grant",
  );
});

test("Story 11.2's assessments/assessment_questions RLS select policies are permission- and scope-gated", () => {
  const assessmentPolicyStart = migration.indexOf(
    "create policy assessments_select_permitted",
  );
  const assessmentPolicyEnd = migration.indexOf(
    ";",
    migration.indexOf("grant select on public.assessments"),
  );
  const assessmentPolicy = migration.slice(
    assessmentPolicyStart,
    assessmentPolicyEnd,
  );
  assert(
    assessmentPolicy.includes(
      "has_active_tenant_module(tenant_id, 'examinations')",
    ),
  );
  assert(
    assessmentPolicy.includes(
      "has_tenant_permission(tenant_id, 'examinations.assessment.read')",
    ),
  );
  assert(
    assessmentPolicy.includes(
      "has_assessment_scope(tenant_id, academic_level_id, department_id)",
    ),
  );

  const aqPolicyStart = migration.indexOf(
    "create policy assessment_questions_select_permitted",
  );
  const aqPolicyEnd = migration.indexOf(
    ";",
    migration.indexOf("grant select on public.assessment_questions"),
  );
  const aqPolicy = migration.slice(aqPolicyStart, aqPolicyEnd);
  assert(
    aqPolicy.includes(
      "has_assessment_scope(a.tenant_id, a.academic_level_id, a.department_id)",
    ),
  );
});

test("Story 11.2's assessments schema matches the resolved decisions (required subject, optional level/department, status/schedule constraints)", () => {
  const start = migration.indexOf("create table public.assessments");
  const end = migration.indexOf(
    ");",
    migration.indexOf("assessments_scheduled_requires_window"),
  );
  const body = migration.slice(start, end);
  assert(
    body.includes(
      "subject_id uuid not null references public.subjects(id) on delete restrict",
    ),
  );
  assert(
    body.includes(
      "academic_level_id uuid references public.academic_levels(id) on delete set null",
    ),
  );
  assert(
    body.includes(
      "department_id uuid references public.departments(id) on delete set null",
    ),
  );
  assert(
    body.includes(
      "duration_minutes integer not null check (duration_minutes > 0)",
    ),
  );
  assert(
    body.includes(
      "status text not null default 'draft' check (status in ('draft', 'scheduled', 'active', 'completed', 'archived'))",
    ),
  );
  assert(
    body.includes(
      "constraint assessments_schedule_window_valid check (\n    scheduled_opens_at is null or scheduled_closes_at is null or scheduled_opens_at <= scheduled_closes_at\n  )",
    ),
  );
  assert(
    body.includes(
      "constraint assessments_scheduled_requires_window check (\n    status <> 'scheduled' or (scheduled_opens_at is not null and scheduled_closes_at is not null)\n  )",
    ),
  );
});

test("Story 11.2's assessment_questions schema matches the resolved decisions (restrict FK toward questions, unique constraints)", () => {
  const start = migration.indexOf("create table public.assessment_questions");
  const end = migration.indexOf(");", start);
  const body = migration.slice(start, end);
  assert(
    body.includes(
      "assessment_id uuid not null references public.assessments(id) on delete cascade",
    ),
  );
  assert(
    body.includes(
      "question_id uuid not null references public.questions(id) on delete restrict",
    ),
    "question_id must be on delete restrict, not cascade - a question referenced by an assessment must not be silently orphaned",
  );
  assert(
    body.includes(
      "constraint assessment_questions_assessment_question_key unique (assessment_id, question_id)",
    ),
  );
  assert(
    body.includes(
      "constraint assessment_questions_assessment_sequence_key unique (assessment_id, sequence)",
    ),
  );
});

test("Story 11.2's write RPCs each insert exactly one audit_events row", () => {
  for (const fn of [
    "create_assessment",
    "update_assessment",
    "archive_assessment",
    "delete_assessment",
    "add_assessment_question",
    "update_assessment_question",
    "remove_assessment_question",
  ]) {
    const start = migration.indexOf(`create or replace function public.${fn}(`);
    assert(start !== -1, `${fn} must exist`);
    const end = migration.indexOf("\n$$;", start);
    const body = migration.slice(start, end);
    const auditCount = (body.match(/insert into public\.audit_events/g) ?? [])
      .length;
    assert.equal(
      auditCount,
      1,
      `${fn} must insert exactly one audit_events row, found ${auditCount}`,
    );
  }
});

test("Story 11.2's create_assessment/update_assessment only ever accept draft/scheduled status, with explicit NULL rejection", () => {
  for (const fn of ["create_assessment", "update_assessment"]) {
    const start = migration.indexOf(`create or replace function public.${fn}(`);
    const end = migration.indexOf("\n$$;", start);
    const body = migration.slice(start, end);
    assert(
      body.includes(
        "if v_status is null or v_status not in ('draft', 'scheduled') then",
      ),
      `${fn} must check "v_status is null" explicitly - "v_status not in (...)" alone evaluates to NULL when v_status is NULL, silently skipping validation`,
    );
    assert(body.includes("EXAMINATION_ASSESSMENT_INVALID_STATUS"));
  }
});

test("Story 11.2's create_assessment/update_assessment validate the schedule window both ways (scheduled requires window, opens <= closes)", () => {
  for (const fn of ["create_assessment", "update_assessment"]) {
    const start = migration.indexOf(`create or replace function public.${fn}(`);
    const end = migration.indexOf("\n$$;", start);
    const body = migration.slice(start, end);
    assert(body.includes("EXAMINATION_ASSESSMENT_SCHEDULE_REQUIRED"));
    assert(body.includes("EXAMINATION_ASSESSMENT_INVALID_SCHEDULE_WINDOW"));
  }
});

test("Story 11.2's delete_assessment only allows deletion while status is draft", () => {
  const start = migration.indexOf(
    "create or replace function public.delete_assessment(",
  );
  const end = migration.indexOf("\n$$;", start);
  const body = migration.slice(start, end);
  assert(body.includes("if v_existing.status <> 'draft' then"));
  assert(body.includes("EXAMINATION_ASSESSMENT_NOT_DELETABLE"));
});

test("Story 11.2's assessment_questions RPCs reject edits once the assessment leaves draft/scheduled", () => {
  for (const fn of [
    "add_assessment_question",
    "update_assessment_question",
    "remove_assessment_question",
  ]) {
    const start = migration.indexOf(`create or replace function public.${fn}(`);
    const end = migration.indexOf("\n$$;", start);
    const body = migration.slice(start, end);
    assert(
      body.includes("v_assessment.status not in ('draft', 'scheduled')"),
      `${fn} must reject edits once the parent assessment is no longer draft/scheduled`,
    );
    assert(body.includes("EXAMINATION_ASSESSMENT_NOT_EDITABLE"));
  }
});

test("Story 11.2's add_assessment_question checks the actor holds question-bank scope over the attached question, not just assessment.manage", () => {
  const start = migration.indexOf(
    "create or replace function public.add_assessment_question(",
  );
  const end = migration.indexOf("\n$$;", start);
  const body = migration.slice(start, end);
  assert(
    body.includes(
      "public.has_question_bank_scope(p_tenant_id, v_bank.academic_level_id, v_bank.department_id)",
    ),
    "attaching a question the actor cannot read via question_bank scope must be rejected even if they hold examinations.assessment.manage",
  );
});

test("Story 11.2's add_assessment_question/update_assessment_question distinguish duplicate-question vs sequence-collision unique violations", () => {
  for (const fn of ["add_assessment_question", "update_assessment_question"]) {
    const start = migration.indexOf(`create or replace function public.${fn}(`);
    const end = migration.indexOf("\n$$;", start);
    const body = migration.slice(start, end);
    assert(
      body.includes("get stacked diagnostics v_constraint = constraint_name"),
    );
    assert(body.includes("assessment_questions_assessment_sequence_key"));
    assert(body.includes("EXAMINATION_ASSESSMENT_QUESTION_SEQUENCE_TAKEN"));
    assert(body.includes("EXAMINATION_ASSESSMENT_QUESTION_DUPLICATE"));
  }
});

test("Story 11.2 closes out Story 11.1's Debug Log follow-up: delete_question/delete_question_bank now guard against assessment_questions references", () => {
  const deleteQuestionStart = questionBanksMigration.indexOf(
    "create or replace function public.delete_question(",
  );
  const deleteQuestionEnd = questionBanksMigration.indexOf(
    "\n$$;",
    deleteQuestionStart,
  );
  const deleteQuestionBody = questionBanksMigration.slice(
    deleteQuestionStart,
    deleteQuestionEnd,
  );
  assert(
    deleteQuestionBody.includes("EXAMINATION_QUESTION_HAS_ASSESSMENTS"),
    "delete_question must reject deleting a question still referenced by assessment_questions",
  );
  assert(deleteQuestionBody.includes("from public.assessment_questions aq"));

  const deleteBankStart = questionBanksMigration.indexOf(
    "create or replace function public.delete_question_bank(",
  );
  const deleteBankEnd = questionBanksMigration.indexOf(
    "\n$$;",
    deleteBankStart,
  );
  const deleteBankBody = questionBanksMigration.slice(
    deleteBankStart,
    deleteBankEnd,
  );
  assert(
    deleteBankBody.includes("EXAMINATION_QUESTION_BANK_HAS_ASSESSMENTS"),
    "delete_question_bank must reject deleting a bank whose questions are still referenced by assessment_questions - the cascade toward questions would otherwise surface a raw FK violation",
  );
  assert(
    deleteBankBody.includes("join public.questions q on q.id = aq.question_id"),
  );
});

test("Story 11.2 total points is computed at read time, never stored on assessments", () => {
  const start = migration.indexOf("create table public.assessments");
  const end = migration.indexOf(
    ");",
    migration.indexOf("assessments_scheduled_requires_window"),
  );
  const body = migration.slice(start, end);
  assert(
    !body.includes("total_points"),
    "assessments must not have a stored/denormalized total_points column",
  );

  const questionListQuery = read(
    "src/features/examinations/assessment-question-list-query.ts",
  );
  assert(questionListQuery.includes("export function computeTotalPoints"));
  assert(questionListQuery.includes("pointsOverride ?? row.questionPoints"));
});

test("Story 11.2 wires the TypeScript layer", () => {
  const schemas = read("src/features/examinations/examination-schemas.ts");
  const actions = read("src/features/examinations/assessment-actions.ts");
  const assessmentQuery = read(
    "src/features/examinations/assessment-list-query.ts",
  );
  const questionQuery = read(
    "src/features/examinations/assessment-question-list-query.ts",
  );

  assert(schemas.includes("export const createAssessmentSchema"));
  assert(schemas.includes("export const addAssessmentQuestionSchema"));
  assert(schemas.includes('ASSESSMENT_STATUSES = ["draft", "scheduled"]'));

  assert(actions.includes("export async function createAssessment"));
  assert(actions.includes("export async function addAssessmentQuestion"));
  assert(actions.includes("export async function removeAssessmentQuestion"));

  assert(
    !assessmentQuery.includes('import "server-only"'),
    "assessment-list-query.ts must be client-safe",
  );
  assert(
    !questionQuery.includes('import "server-only"'),
    "assessment-question-list-query.ts must be client-safe",
  );

  assert(!actions.includes('.rpc("list_assessments"'));
});

test("Story 11.2 reuses (and extends) a shared error mapper rather than duplicating one", () => {
  // The shared helpers (mapExaminationRpcError, rpcRow, formValue,
  // authorizeMutation) live in examination-action-helpers.ts, a plain
  // (non "use server") module - Next.js requires every export of a "use
  // server" file to itself be an async Server Action, so these couldn't
  // stay directly in examination-actions.ts once assessment-actions.ts
  // needed to import them too (a build-time-only failure: "use server"'s
  // export contract isn't enforced by tsc, only by the Next.js compiler).
  const actions = read("src/features/examinations/assessment-actions.ts");
  const examinationActions = read(
    "src/features/examinations/examination-actions.ts",
  );
  const helpers = read(
    "src/features/examinations/examination-action-helpers.ts",
  );
  assert(!helpers.trimStart().startsWith('"use server"'));
  assert(helpers.includes("export function mapExaminationRpcError"));
  assert(
    actions.includes(
      'from "@/features/examinations/examination-action-helpers"',
    ),
    "assessment-actions.ts must import shared helpers from examination-action-helpers.ts",
  );
  assert(
    examinationActions.includes(
      'from "@/features/examinations/examination-action-helpers"',
    ),
    "examination-actions.ts must import shared helpers from examination-action-helpers.ts too, not redefine them",
  );
  assert(
    !actions.includes("function mapExaminationRpcError"),
    "assessment-actions.ts must not define its own second error mapper",
  );
  assert(
    !examinationActions.includes("function mapExaminationRpcError"),
    "examination-actions.ts must not redefine mapExaminationRpcError locally",
  );
});

test("Story 11.2 UI wiring: assessments page, workspace, dialogs, question-picker page", () => {
  const page = read(
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/page.tsx",
  );
  const workspace = read(
    "src/features/examinations/components/assessment-workspace.tsx",
  );
  const dialogs = read(
    "src/features/examinations/components/assessment-dialogs.tsx",
  );
  const picker = read(
    "src/features/examinations/components/assessment-question-picker.tsx",
  );

  assert(page.includes("examinations.assessment.read"));
  assert(page.includes("ModuleDisabledState"));
  assert(workspace.includes("AdminRowActions"));
  assert(picker.includes("Total points"));
  assert(picker.includes("fetchQuestionsForBanks"));

  // No confirmation ceremony on create/edit (Resolved Decision 12/14) -
  // AssessmentCreateDialog/AssessmentEditDialog must not require a
  // confirmation checkbox; the archive/delete dialogs (checked separately
  // below) do.
  const createStart = dialogs.indexOf("export function AssessmentCreateDialog");
  const createEnd = dialogs.indexOf("export function AssessmentEditDialog");
  const createBody = dialogs.slice(createStart, createEnd);
  assert(!createBody.includes('name="confirmation"'));

  assert(
    !picker.includes('name="confirmation"'),
    "adding questions to an assessment must not require a confirmation checkbox",
  );
});

test("Story 11.2 archive/delete dialogs require a typed confirmation, matching the question-bank precedent", () => {
  const dialogs = read(
    "src/features/examinations/components/assessment-dialogs.tsx",
  );
  assert(dialogs.includes("confirm-assessment-archive"));
  assert(dialogs.includes("confirm-assessment-delete"));
});

test("Story 11.2 the UI only allows deleting draft assessments", () => {
  const workspace = read(
    "src/features/examinations/components/assessment-workspace.tsx",
  );
  const deleteActionStart = workspace.indexOf('label: "Delete"');
  const deleteActionBlock = workspace.slice(
    deleteActionStart,
    deleteActionStart + 400,
  );
  assert(
    deleteActionBlock.includes('assessment.status === "draft"'),
    "the delete row action must only be available while status is draft",
  );
});

test("Story 11.2 remove-question has no confirmation ceremony but still carries optimistic concurrency fields", () => {
  const row = read(
    "src/features/examinations/components/assessment-question-row.tsx",
  );
  assert(!row.includes('name="confirmation"'));
  assert(row.includes('name="expectedUpdatedAt"'));
});

test("Story 11.2 shares TenantAccessUnavailable/TenantSuspendedState/ModuleDisabledState between the question-banks and assessments pages", () => {
  const shared = read(
    "src/features/examinations/components/examinations-page-states.tsx",
  );
  const bankPage = read(
    "src/app/(tenant)/[tenantSlug]/examinations/question-banks/page.tsx",
  );
  const assessmentPage = read(
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/page.tsx",
  );
  assert(shared.includes("export function TenantAccessUnavailable"));
  assert(shared.includes("export function TenantSuspendedState"));
  assert(shared.includes("export function ModuleDisabledState"));
  assert(
    bankPage.includes(
      'from "@/features/examinations/components/examinations-page-states"',
    ),
  );
  assert(
    assessmentPage.includes(
      'from "@/features/examinations/components/examinations-page-states"',
    ),
  );
});

// ---------------------------------------------------------------------------
// Code review follow-up regression tests (2026-08-02)
// ---------------------------------------------------------------------------

test("Code review: update_assessment rejects editing an assessment that isn't draft/scheduled (was silently un-archivable)", () => {
  const start = migration.indexOf(
    "create or replace function public.update_assessment(",
  );
  const end = migration.indexOf("\n$$;", start);
  const body = migration.slice(start, end);
  assert(
    body.includes("if v_existing.status not in ('draft', 'scheduled') then"),
    "update_assessment must reject edits unless the existing row is draft/scheduled",
  );
  assert(body.includes("EXAMINATION_ASSESSMENT_NOT_EDITABLE"));
});

test("Code review: the assessment workspace only offers Edit for draft/scheduled assessments", () => {
  const workspace = read(
    "src/features/examinations/components/assessment-workspace.tsx",
  );
  const editActionStart = workspace.indexOf('label: "Edit"');
  const editActionBlock = workspace.slice(
    editActionStart,
    editActionStart + 400,
  );
  assert(
    editActionBlock.includes("isAssessmentEditable(assessment.status)"),
    "the Edit row action must gate on isAssessmentEditable, not merely status !== 'archived'",
  );
});

test("Code review: ASSESSMENT_STATUS_LABELS has a single shared source of truth, not duplicated per file", () => {
  const listQuery = read("src/features/examinations/assessment-list-query.ts");
  const dialogs = read(
    "src/features/examinations/components/assessment-dialogs.tsx",
  );
  const workspace = read(
    "src/features/examinations/components/assessment-workspace.tsx",
  );
  assert(listQuery.includes("export const ASSESSMENT_STATUS_LABELS"));
  assert(listQuery.includes("export function isAssessmentEditable"));
  assert(!dialogs.includes("const STATUS_LABELS"));
  assert(!workspace.includes("const STATUS_LABELS"));
  assert(dialogs.includes("ASSESSMENT_STATUS_LABELS"));
  assert(workspace.includes("ASSESSMENT_STATUS_LABELS"));
});

test("Code review: add_assessment_question null-checks the question bank lookup before using its scope", () => {
  const start = migration.indexOf(
    "create or replace function public.add_assessment_question(",
  );
  const end = migration.indexOf("\n$$;", start);
  const body = migration.slice(start, end);
  assert(body.includes("if v_bank.id is null then"));
  assert(body.includes("EXAMINATION_QUESTION_BANK_NOT_FOUND"));
});

test("Code review: the hidden schedule-window inputs only submit a value while status is scheduled", () => {
  const dialogs = read(
    "src/features/examinations/components/assessment-dialogs.tsx",
  );
  assert(
    dialogs.includes(
      'value={status === "scheduled" ? toIsoFromLocal(scheduledOpensAt) : ""}',
    ),
    "scheduledOpensAt hidden input must not resubmit a stale value once status is switched away from scheduled",
  );
  assert(
    dialogs.includes(
      'status === "scheduled" ? toIsoFromLocal(scheduledClosesAt) : ""',
    ),
  );
});

test("Code review: schedule-window ordering is compared chronologically, not lexicographically", () => {
  const schemas = read("src/features/examinations/examination-schemas.ts");
  assert(
    schemas.includes(
      "new Date(value.scheduledOpensAt).getTime() >\n      new Date(value.scheduledClosesAt).getTime()",
    ),
    "checkAssessmentSchedule must compare real Date instants, not raw ISO strings",
  );
});

test("Code review: assessment_questions.sequence has an upper bound, and both write RPCs enforce it", () => {
  const start = migration.indexOf("create table public.assessment_questions");
  const end = migration.indexOf(");", start);
  const body = migration.slice(start, end);
  assert(
    body.includes("check (sequence > 0 and sequence <= 1000)"),
    "assessment_questions.sequence must have an upper bound, not just > 0",
  );
  for (const fn of ["add_assessment_question", "update_assessment_question"]) {
    const fnStart = migration.indexOf(
      `create or replace function public.${fn}(`,
    );
    const fnEnd = migration.indexOf("\n$$;", fnStart);
    const fnBody = migration.slice(fnStart, fnEnd);
    assert(
      fnBody.includes("v_sequence > 1000"),
      `${fn} must reject a sequence value beyond the schema's own upper bound with a clean error`,
    );
  }
});

test("Code review: update_assessment_question and remove_assessment_question lock the parent assessment row (race with concurrent archive)", () => {
  for (const fn of [
    "update_assessment_question",
    "remove_assessment_question",
  ]) {
    const start = migration.indexOf(`create or replace function public.${fn}(`);
    const end = migration.indexOf("\n$$;", start);
    const body = migration.slice(start, end);
    const assessmentLookupStart = body.indexOf(
      "from public.assessments a\n  where a.id = v_existing.assessment_id",
    );
    assert(
      assessmentLookupStart !== -1,
      `${fn} must look up the parent assessment`,
    );
    const lookupSnippet = body.slice(
      assessmentLookupStart,
      assessmentLookupStart + 150,
    );
    assert(
      lookupSnippet.includes("for update"),
      `${fn} must lock the parent assessment row (for update) before reading its status, matching add_assessment_question's existing pattern`,
    );
  }
});

test("Code review: add_assessment_question rejects attaching an archived question or an archived question bank", () => {
  const start = migration.indexOf(
    "create or replace function public.add_assessment_question(",
  );
  const end = migration.indexOf("\n$$;", start);
  const body = migration.slice(start, end);
  assert(body.includes("EXAMINATION_QUESTION_NOT_ACTIVE"));
  assert(body.includes("EXAMINATION_QUESTION_BANK_NOT_ACTIVE"));
});

test("Code review: add_assessment_question rejects a question whose bank scope doesn't match the assessment's own scope", () => {
  const start = migration.indexOf(
    "create or replace function public.add_assessment_question(",
  );
  const end = migration.indexOf("\n$$;", start);
  const body = migration.slice(start, end);
  assert(body.includes("EXAMINATION_ASSESSMENT_QUESTION_SCOPE_MISMATCH"));
  assert(
    body.includes("v_bank.academic_level_id <> v_assessment.academic_level_id"),
  );
  assert(body.includes("v_bank.department_id <> v_assessment.department_id"));

  const picker = read(
    "src/features/examinations/components/assessment-question-picker.tsx",
  );
  assert(picker.includes("function isBankCompatible"));
  assert(picker.includes("compatibleBanks"));
});

test("Code review: total points are computed via a scoped security-definer RPC, not solely from the RLS-joined rows", () => {
  const start = migration.indexOf(
    "create or replace function public.get_assessment_total_points(",
  );
  assert(start !== -1, "get_assessment_total_points must exist");
  const end = migration.indexOf("\n$$;", start);
  const body = migration.slice(start, end);
  assert(body.includes("'examinations.assessment.read'"));
  assert(body.includes("has_assessment_scope"));
  assert(body.includes("coalesce(aq.points_override, q.points)"));
  assert(
    migration.includes(
      "grant execute on function public.get_assessment_total_points(uuid, text, uuid) to authenticated;",
    ),
  );

  const questionListQuery = read(
    "src/features/examinations/assessment-question-list-query.ts",
  );
  assert(
    questionListQuery.includes(
      "export async function fetchAssessmentTotalPoints",
    ),
  );
  assert(questionListQuery.includes('"get_assessment_total_points"'));

  const picker = read(
    "src/features/examinations/components/assessment-question-picker.tsx",
  );
  assert(picker.includes("fetchAssessmentTotalPoints"));
  assert(
    !picker.includes("computeTotalPoints(rows)"),
    "the displayed total must come from the scoped RPC, not the RLS-dependent client computation",
  );
});

test("Code review: new error codes are mapped end-to-end through the shared error mapper", () => {
  const helpers = read(
    "src/features/examinations/examination-action-helpers.ts",
  );
  for (const token of [
    "QUESTION_BANK_NOT_ACTIVE",
    "QUESTION_NOT_ACTIVE",
    "SCOPE_MISMATCH",
  ]) {
    assert(helpers.includes(token), `mapExaminationRpcError missing: ${token}`);
  }
});

test("Post-review follow-up: /examinations has a landing page linking to both question-banks and assessments", () => {
  const landing = read("src/app/(tenant)/[tenantSlug]/examinations/page.tsx");
  assert(landing.includes("examinations.question_bank.read"));
  assert(landing.includes("examinations.assessment.read"));
  assert(
    landing.includes("href={`/${tenantSlug}/examinations/question-banks`}"),
  );
  assert(landing.includes("href={`/${tenantSlug}/examinations/assessments`}"));
  assert(landing.includes("ModuleDisabledState"));

  const navGroups = read("src/components/app-shell/tenant-nav-groups.ts");
  assert(
    navGroups.includes("href: `/${tenantSlug}/examinations`"),
    "the sidebar Examinations link must resolve to a route that actually exists",
  );
});
