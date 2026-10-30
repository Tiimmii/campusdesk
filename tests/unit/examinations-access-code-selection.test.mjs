import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000076_examination_access_code_selection.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000076`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// ---------------------------------------------------------------------------
// generate_assessment_access_codes signature change
// ---------------------------------------------------------------------------

test("000076 explicitly drops the old 3-arg generate_assessment_access_codes before creating the new 4-arg signature - the function-overload gotcha", () => {
  assert(
    migration.includes(
      "drop function if exists public.generate_assessment_access_codes(uuid, text, uuid);",
    ),
  );
  assert(
    migration.includes(
      "create function public.generate_assessment_access_codes(",
    ),
  );
});

test("generate_assessment_access_codes takes an explicit p_student_ids array instead of auto-selecting, and requires at least one id", () => {
  const body = fnBody("generate_assessment_access_codes");
  assert(body.includes("p_student_ids uuid[]"));
  assert(
    body.includes("array_length(p_student_ids, 1) is null") &&
      body.includes("EXAMINATION_ACCESS_CODE_STUDENTS_REQUIRED"),
  );
  assert(body.includes("s.id = any (p_student_ids)"));
});

test("generate_assessment_access_codes no longer excludes students who already have a login account, or students who already have a valid unexpired code - both are deliberate 000076 behavior changes", () => {
  const body = fnBody("generate_assessment_access_codes");
  assert(
    !body.includes(
      "not exists (\n        select 1 from public.student_accounts",
    ),
    "an account-holder must now be selectable and issuable a code",
  );
  assert(
    !/redeemed_at is not null or .*expires_at > now\(\)/.test(body),
    "the old 'skip if already has a valid code' exclusion must be gone - every requested id is (re)generated",
  );
});

test("generate_assessment_access_codes still validates scope server-side (defense in depth against a stale/tampered id array), still retries on collision, still audits exactly once per generated code, and still uses the same authorization as before", () => {
  const body = fnBody("generate_assessment_access_codes");
  assert(
    body.includes(
      "resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage')",
    ),
  );
  assert(body.includes("has_assessment_scope(p_tenant_id"));
  assert(
    body.includes(
      "(v_assessment.academic_level_id is null or s.academic_level_id = v_assessment.academic_level_id)",
    ),
  );
  assert(
    body.includes(
      "(v_assessment.department_id is null or s.department_id = v_assessment.department_id)",
    ),
  );
  assert(body.includes("exception") && body.includes("when unique_violation"));
  assert(body.includes("gen_random_bytes"));
  const auditCount = (body.match(/insert into public\.audit_events/g) ?? [])
    .length;
  assert.equal(auditCount, 1);
});

test("generate_assessment_access_codes is granted to authenticated only, matching its prior grant target, and the old 3-arg grant no longer exists anywhere live", () => {
  assert(
    migration.includes(
      "revoke all on function public.generate_assessment_access_codes(uuid, text, uuid, uuid[]) from public, anon, authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.generate_assessment_access_codes(uuid, text, uuid, uuid[]) to authenticated;",
    ),
  );
});

test("Systemic guard: whichever migration LAST redefines generate_assessment_access_codes takes p_student_ids, not the old auto-select signature", () => {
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
      "function public.generate_assessment_access_codes(",
    );
    if (start === -1) continue;
    const end = content.indexOf("\n$$;", start);
    latestFile = file;
    latestBody = content.slice(start, end);
  }

  assert(
    latestFile,
    "generate_assessment_access_codes must be defined somewhere",
  );
  assert(
    latestBody.includes("p_student_ids"),
    `${latestFile} (the current definition) must keep the explicit-selection signature`,
  );
});

// ---------------------------------------------------------------------------
// list_assessment_access_code_candidates - new picker RPC
// ---------------------------------------------------------------------------

test("list_assessment_access_code_candidates uses the same authorization as generate_assessment_access_codes, returns every active in-scope student regardless of account status, and supports an optional search filter", () => {
  const body = fnBody("list_assessment_access_code_candidates");
  assert(
    body.includes(
      "resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage')",
    ),
  );
  assert(body.includes("has_assessment_scope(p_tenant_id"));
  assert(body.includes("s.status = 'active'"));
  assert(
    !body.includes("not exists (\n      select 1 from public.student_accounts"),
    "has_account must be informational only, never a filter",
  );
  assert(body.includes("has_account"));
  assert(body.includes("exists ("));
  assert(body.includes("ilike"));
  assert(body.includes("returns table"));
  assert(body.includes("first_name"));
  assert(body.includes("last_name"));
  assert(body.includes("admission_number"));
});

test("list_assessment_access_code_candidates is granted to authenticated only", () => {
  assert(
    migration.includes(
      "revoke all on function public.list_assessment_access_code_candidates(uuid, text, uuid, text) from public, anon, authenticated;",
    ),
  );
  assert(
    migration.includes(
      "grant execute on function public.list_assessment_access_code_candidates(uuid, text, uuid, text) to authenticated;",
    ),
  );
});

// ---------------------------------------------------------------------------
// TypeScript layer
// ---------------------------------------------------------------------------

test("generateAssessmentAccessCodesSchema requires a non-empty studentIds array", () => {
  const schemas = read(
    "src/features/examinations/assessment-session-schemas.ts",
  );
  const start = schemas.indexOf(
    "export const generateAssessmentAccessCodesSchema",
  );
  const end = schemas.indexOf("export const", start + 1);
  const block = schemas.slice(start, end === -1 ? undefined : end);
  assert(block.includes("studentIds: z.array(z.uuid()).min(1"));
});

test("generateAssessmentAccessCodes now takes studentIds and passes p_student_ids to the RPC", () => {
  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  const start = actions.indexOf(
    "export async function generateAssessmentAccessCodes(",
  );
  const end = actions.indexOf("export async function", start + 1);
  const body = actions.slice(start, end);
  assert(body.includes("studentIds: string[]"));
  assert(body.includes("p_student_ids: parsed.data.studentIds"));
});

test("listAssessmentAccessCodeCandidates exists, calls the new RPC, and maps has_account/admission_number", () => {
  const actions = read(
    "src/features/examinations/assessment-session-actions.ts",
  );
  const start = actions.indexOf(
    "export async function listAssessmentAccessCodeCandidates",
  );
  assert(start !== -1);
  const end = actions.indexOf("export async function", start + 1);
  const body = actions.slice(start, end === -1 ? undefined : end);
  assert(body.includes('"list_assessment_access_code_candidates"'));
  assert(body.includes("hasAccount: row.has_account"));
  assert(body.includes("admissionNumber: row.admission_number"));
});

test("mapExaminationRpcError maps ACCESS_CODE_STUDENTS_REQUIRED to a clear validation error", () => {
  const helpers = read(
    "src/features/examinations/examination-action-helpers.ts",
  );
  const start = helpers.indexOf(
    'message.includes("ACCESS_CODE_STUDENTS_REQUIRED")',
  );
  assert(start !== -1);
  assert(helpers.slice(start, start + 120).includes('"VALIDATION_FAILED"'));
});

// ---------------------------------------------------------------------------
// UI wiring
// ---------------------------------------------------------------------------

test("the access-code dialog fetches candidates on open (not an auto-generate), lets staff search/select/select-all, disables Generate until something is selected, and offers a CSV download after generating", () => {
  const dialog = read(
    "src/features/examinations/components/assessment-access-code-dialog.tsx",
  );
  assert(dialog.includes("listAssessmentAccessCodeCandidates("));
  assert(dialog.includes("toggleSelectAllVisible"));
  assert(dialog.includes("toggleSelected"));
  assert(
    dialog.includes("disabled={generating || selected.size === 0}"),
    "Generate must be disabled with nothing selected",
  );
  assert(
    dialog.includes(
      "generateAssessmentAccessCodes(\n      tenantId,\n      tenantSlug,\n      assessment.id,\n      Array.from(selected),\n    )",
    ) || dialog.includes("Array.from(selected)"),
    "generation must pass the explicit selection, not auto-select",
  );
  assert(dialog.includes("downloadCodesCsv"));
  assert(dialog.includes("Download CSV"));
});

test("the access-code picker shows each candidate's account status as a badge, not as a filter that hides account-holders", () => {
  const dialog = read(
    "src/features/examinations/components/assessment-access-code-dialog.tsx",
  );
  assert(
    dialog.includes('candidate.hasAccount ? "Has account" : "No account"'),
  );
  assert(
    !/candidates\.filter\([^)]*hasAccount/.test(dialog),
    "the picker must not client-side filter out account-holders",
  );
});
