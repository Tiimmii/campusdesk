import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000074_examination_tenant_landing_entry.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000074`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// ---------------------------------------------------------------------------
// redeem_assessment_access_code signature change
// ---------------------------------------------------------------------------

test("000074 explicitly drops the old 5-arg redeem_assessment_access_code before creating the new 4-arg signature - the function-overload gotcha", () => {
  assert(
    migration.includes(
      "drop function if exists public.redeem_assessment_access_code(uuid, text, uuid, text, text);",
    ),
    "must explicitly drop the old signature - create or replace with a different arg list creates a new overload instead of replacing it",
  );
  assert(
    migration.includes("create function public.redeem_assessment_access_code("),
  );
});

test("redeem_assessment_access_code no longer takes p_assessment_id and no longer rejects a code/assessment mismatch", () => {
  const body = fnBody("redeem_assessment_access_code");
  assert(
    !body.includes("p_assessment_id"),
    "the parameter is gone entirely - the assessment is derived from the code",
  );
  assert(
    !body.includes("v_access_code.assessment_id <> p_assessment_id"),
    "there is no longer a caller-supplied assessment to mismatch against",
  );
  assert(
    body.includes(
      "returns table (session_key uuid, status text, assessment_id uuid)",
    ),
    "the resolved assessment_id must still come back to the caller so it knows where to route",
  );
});

test("redeem_assessment_access_code still enforces every existing guard after the signature change: lockout, PIN hashing, unique_violation handling, audit, and generic invalid-code messaging", () => {
  const body = fnBody("redeem_assessment_access_code");
  assert(body.includes("EXAMINATION_ACCESS_CODE_LOCKED"));
  assert(body.includes("crypt(p_pin, v_access_code.pin_hash)"));
  assert(body.includes("failed_pin_attempts + 1 >= v_max_pin_attempts"));
  assert(body.includes("exception") && body.includes("when unique_violation"));
  assert(
    (body.match(/EXAMINATION_ACCESS_CODE_INVALID/g) ?? []).length >= 2,
    "both the code-lookup failure and the student-lookup failure must raise the same generic error",
  );
  const auditCount = (body.match(/insert into public\.audit_events/g) ?? [])
    .length;
  assert.equal(auditCount, 1);
  assert(body.includes("initialize_assessment_session_questions"));
});

test("redeem_assessment_access_code is still service_role-only, never granted to authenticated/anon", () => {
  assert(
    migration.includes(
      "revoke all on function public.redeem_assessment_access_code(uuid, text, text, text) from public, anon, authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.redeem_assessment_access_code(uuid, text, text, text) to service_role;",
    ),
  );
  assert(
    !migration.includes(
      "grant execute on function public.redeem_assessment_access_code(uuid, text, text, text) to authenticated;",
    ),
  );
});

// ---------------------------------------------------------------------------
// Systemic guard: whichever migration LAST redefines
// redeem_assessment_access_code must have the new 4-arg signature. Mirrors
// this session's own established pattern (see
// examinations-batch-assessment-questions.test.mjs's guard for
// remove_assessment_question) - a future migration editing this function
// again must not silently reintroduce p_assessment_id.
// ---------------------------------------------------------------------------

test("Systemic guard: whichever migration LAST redefines redeem_assessment_access_code has the 4-arg signature, not the old 5-arg one", () => {
  const migrationsDir = "supabase/migrations";
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort();

  let latestFile = null;
  let latestBody = null;
  for (const file of files) {
    const content = read(`${migrationsDir}/${file}`);
    const start = content.indexOf(
      "function public.redeem_assessment_access_code(",
    );
    if (start === -1) continue;
    const end = content.indexOf("\n$$;", start);
    latestFile = file;
    latestBody = content.slice(start, end);
  }

  assert(latestFile, "redeem_assessment_access_code must be defined somewhere");
  assert(
    !latestBody.includes("p_assessment_id"),
    `${latestFile} (the current definition) must not reintroduce p_assessment_id`,
  );
});

// ---------------------------------------------------------------------------
// list_student_open_assessments - new RPC
// ---------------------------------------------------------------------------

test("list_student_open_assessments resolves auth.uid() itself, is security definer, and is granted to authenticated only (like start_assessment_session, not service_role)", () => {
  const body = fnBody("list_student_open_assessments");
  assert(body.includes("v_auth_user_id uuid := auth.uid()"));
  assert(body.includes("EXAMINATION_SESSION_AUTH_REQUIRED"));
  assert(body.includes("security definer"));

  assert(
    migration.includes(
      "revoke all on function public.list_student_open_assessments(uuid, text) from public, anon, authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.list_student_open_assessments(uuid, text) to authenticated;",
    ),
  );
  assert(
    !migration.includes(
      "grant execute on function public.list_student_open_assessments(uuid, text) to service_role;",
    ),
  );
});

test("list_student_open_assessments reuses start_assessment_session's exact eligibility resolution: active student_accounts, active student, academic_level/department scope match", () => {
  const body = fnBody("list_student_open_assessments");
  assert(body.includes("from public.student_accounts sa"));
  assert(body.includes("EXAMINATION_SESSION_NO_STUDENT_ACCOUNT"));
  assert(body.includes("s.status = 'active'"));
  assert(
    body.includes(
      "(a.academic_level_id is null or a.academic_level_id = v_student.academic_level_id)",
    ),
  );
  assert(
    body.includes(
      "(a.department_id is null or a.department_id = v_student.department_id)",
    ),
  );
});

test("list_student_open_assessments filters to the real open window (status + opens/closes) and excludes only fully-submitted assessments, not in-progress ones (resume must still be listed)", () => {
  const body = fnBody("list_student_open_assessments");
  assert(body.includes("a.status in ('scheduled', 'active')"));
  assert(
    body.includes(
      "now() between a.scheduled_opens_at and a.scheduled_closes_at",
    ),
  );
  assert(body.includes("ases.status = 'submitted'"));
  assert(
    !/status\s*<>\s*'in_progress'/.test(body),
    "an existing in_progress session must still be listed so the student can resume it",
  );
});

// ---------------------------------------------------------------------------
// TypeScript layer
// ---------------------------------------------------------------------------

test("redeemAssessmentAccessCodeSchema no longer requires assessmentId", () => {
  const schemas = read(
    "src/features/examinations/assessment-session-schemas.ts",
  );
  const start = schemas.indexOf(
    "export const redeemAssessmentAccessCodeSchema",
  );
  const end = schemas.indexOf("export const", start + 1);
  const block = schemas.slice(start, end === -1 ? undefined : end);
  assert(
    !block.includes("assessmentId"),
    "the schema for code redemption must not require an assessment id anymore",
  );
  assert(block.includes("code:"));
  assert(block.includes("pin:"));
});

test("redeemAssessmentAccessCode's RPC call no longer sends p_assessment_id, and reads the resolved assessment_id back from the RPC response", () => {
  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  const start = actions.indexOf(
    "export async function redeemAssessmentAccessCode",
  );
  const end = actions.indexOf("export async function", start + 1);
  const body = actions.slice(start, end);
  assert(!body.includes("p_assessment_id"));
  assert(body.includes('rpc("redeem_assessment_access_code"'));
  assert(body.includes("row.assessment_id"));
  assert(body.includes("setAssessmentSessionCookie(row.assessment_id"));
});

test("listStudentOpenAssessments uses the caller's own session (createServerSupabaseClient), not the service-role client, to resolve auth.uid()", () => {
  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  const start = actions.indexOf(
    "export async function listStudentOpenAssessments",
  );
  const end = actions.indexOf("export async function", start + 1);
  const body = actions.slice(start, end);
  assert(body.includes("await createServerSupabaseClient()"));
  assert(!body.includes("createServiceRoleSupabaseClient()"));
  assert(body.includes('rpc("list_student_open_assessments"'));
});

test("AccessCodeForm is a single shared component with an optional knownAssessmentId, used by both the per-assessment entry form and the tenant landing page", () => {
  const form = read(
    "src/features/examinations/components/access-code-form.tsx",
  );
  assert(form.includes("export function AccessCodeForm"));
  assert(form.includes("knownAssessmentId?: string"));
  assert(
    form.includes(
      "if (knownAssessmentId && state.data.assessmentId === knownAssessmentId) {",
    ),
    "must refresh in place only when the redeemed code matches the page's own assessment",
  );
  assert(
    form.includes(
      "router.push(`/exam/${tenantSlug}/${state.data.assessmentId}`)",
    ),
    "any other case (landing page, or a code for a different assessment) must navigate to the resolved assessment",
  );

  const entryForm = read(
    "src/features/examinations/components/assessment-entry-form.tsx",
  );
  assert(
    entryForm.includes(
      'import { AccessCodeForm } from "@/features/examinations/components/access-code-form";',
    ),
  );
  assert(entryForm.includes("knownAssessmentId={assessmentId}"));
  assert(
    !entryForm.includes("function AccessCodeForm("),
    "the per-assessment entry form must no longer define its own local copy",
  );
});

test("public-assessment-entry-queries.ts shares one tenant/module-resolution helper between resolvePublicAssessmentEntry and the new resolvePublicExamLanding", () => {
  const queries = read(
    "src/features/examinations/public-assessment-entry-queries.ts",
  );
  assert(queries.includes("async function resolvePublicExaminationsTenant("));
  const resolveEntryStart = queries.indexOf(
    "export async function resolvePublicAssessmentEntry",
  );
  const resolveLandingStart = queries.indexOf(
    "export async function resolvePublicExamLanding",
  );
  assert(resolveEntryStart !== -1 && resolveLandingStart !== -1);
  assert(
    queries
      .slice(resolveEntryStart, resolveEntryStart + 400)
      .includes("resolvePublicExaminationsTenant(tenantSlug)"),
  );
  assert(
    queries
      .slice(resolveLandingStart, resolveLandingStart + 400)
      .includes("resolvePublicExaminationsTenant(tenantSlug)"),
  );
  // Only one copy of the module is_active / tenant-status gate should exist now.
  assert.equal((queries.match(/modules\.is_active === true/g) ?? []).length, 1);
});

test("resolvePublicExamLanding's orientation list is filtered to the real open window, tenant-wide, and carries no student data", () => {
  const queries = read(
    "src/features/examinations/public-assessment-entry-queries.ts",
  );
  const start = queries.indexOf(
    "export async function resolvePublicExamLanding",
  );
  const body = queries.slice(start);
  assert(body.includes('.in("status", ["scheduled", "active"])'));
  assert(body.includes('.lte("scheduled_opens_at", nowIso)'));
  assert(body.includes('.gte("scheduled_closes_at", nowIso)'));
  assert(
    !/student/i.test(body.replace(/resolvePublicExamLanding/g, "")),
    "the tenant-wide landing query must not reference students at all",
  );
});

// ---------------------------------------------------------------------------
// New tenant landing page
// ---------------------------------------------------------------------------

test("the tenant landing page resolves the tenant, 404s generically, auto-redirects an authenticated student with exactly one open assessment, and otherwise renders a picker/access-code page", () => {
  const page = read("src/app/(public)/exam/[tenantSlug]/page.tsx");
  assert(page.includes("resolvePublicExamLanding"));
  assert(page.includes("notFound()"));
  assert(page.includes("listStudentOpenAssessments"));
  assert(
    page.includes("personalAssessments.length === 1") &&
      page.includes(
        "redirect(`/exam/${tenantSlug}/${personalAssessments[0].id}`)",
      ),
    "exactly one open eligible assessment must skip the picker and go straight in",
  );
  assert(page.includes("<ExamLandingAccessTabs"));
  assert(
    page.includes("href={`/sign-in?redirect=/exam/${tenantSlug}`}"),
    "the sign-in link from the landing page must not reference an assessment id - none is known yet",
  );
});

test("the tenant landing page does not require code entry to go through a picker step first - ExamLandingAccessTabs is rendered directly, unconditionally, for an unauthenticated visitor", () => {
  const page = read("src/app/(public)/exam/[tenantSlug]/page.tsx");
  const unauthStart = page.indexOf("function UnauthenticatedLanding(");
  const unauthEnd = page.indexOf("function AuthenticatedLanding(");
  const unauthBody = page.slice(unauthStart, unauthEnd);
  assert(
    unauthBody.includes("<ExamLandingAccessTabs"),
    "the code+PIN box must be reachable with no assessment selection step",
  );
});

// Student/Prospect tabs (this session's own follow-up: a prospect trying
// their access code at the plain /exam/:tenantSlug URL - the same page a
// student uses - found no way in, since AccessCodeForm always assumed
// student-only redemption). AccessCodeForm itself is unconditionally
// reachable either way - ExamLandingAccessTabs only decides whether it's
// alone or alongside a second "Prospect" tab, never gates it.
test("ExamLandingAccessTabs renders AccessCodeForm unconditionally (bare when Admissions is inactive, as the 'Student' tab when both modules are active) and only ever adds the 'Prospect' tab, never removes the student path", () => {
  const component = read(
    "src/features/examinations/components/exam-landing-access-tabs.tsx",
  );
  assert(component.includes("if (!admissionsModuleActive) {"));
  assert(
    component.includes(
      "return <AccessCodeForm tenantId={tenantId} tenantSlug={tenantSlug} />;",
    ),
  );
  assert(
    component.includes('<TabsTrigger value="student">Student</TabsTrigger>'),
  );
  assert(
    component.includes('<TabsTrigger value="prospect">Prospect</TabsTrigger>'),
  );
  assert(
    component.includes(
      'import { AdmissionsExamAccessCodeForm } from "@/features/admissions/components/admissions-exam-access-code-form";',
    ),
  );
});

test("resolvePublicExamLanding reports admissionsModuleActive using the same shared module-check helper as the examinations gate, not a duplicated query", () => {
  const query = read(
    "src/features/examinations/public-assessment-entry-queries.ts",
  );
  assert(query.includes("function checkTenantModuleActive("));
  assert(
    query.includes(
      'checkTenantModuleActive(supabase, tenant.id, "admissions")',
    ),
  );
  assert(
    query.includes(
      'checkTenantModuleActive(\n    supabase,\n    tenant.id,\n    "examinations",\n  )',
    ) ||
      query.includes(
        'checkTenantModuleActive(supabase, tenant.id, "examinations")',
      ),
  );
  assert(query.includes("admissionsModuleActive: boolean;"));
});

test("the landing page threads admissionsModuleActive from the query into UnauthenticatedLanding", () => {
  const page = read("src/app/(public)/exam/[tenantSlug]/page.tsx");
  assert(
    page.includes("admissionsModuleActive={landing.admissionsModuleActive}"),
  );
  assert(page.includes("admissionsModuleActive: boolean;"));
});
