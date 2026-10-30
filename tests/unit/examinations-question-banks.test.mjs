import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000059_examination_question_banks.sql",
);

test("Story 11.1 flips the examinations module live and grants the expected permissions", () => {
  for (const token of [
    "update public.modules",
    "set is_future_domain = false",
    "where slug = 'examinations'",
    "examinations.question_bank.read",
    "examinations.question_bank.manage",
    "'school_administrator', 'examinations.question_bank.manage', true",
    "'hod', 'examinations.question_bank.manage', true",
    "'teacher', 'examinations.question_bank.manage', true",
  ]) {
    assert(migration.includes(token), `missing migration token: ${token}`);
  }
});

test("Story 11.1 does not grant ict_administrator, parent_guardian, or student any question_bank permission", () => {
  for (const forbiddenRole of [
    "ict_administrator",
    "parent_guardian",
    "student",
  ]) {
    assert(
      !migration.includes(`'${forbiddenRole}', 'examinations.question_bank`),
      `${forbiddenRole} must not be granted any examinations.question_bank permission - no answer-key-stripped projection exists yet`,
    );
  }
});

test("Story 11.1's resolve_examination_actor takes permission code as a mandatory 3rd parameter with no default - regression test for the resolve_finance_actor overload-collision incident", () => {
  const start = migration.indexOf(
    "create or replace function public.resolve_examination_actor(",
  );
  assert(start !== -1, "resolve_examination_actor must exist");
  const signatureEnd = migration.indexOf("returns table", start);
  const signature = migration.slice(start, signatureEnd);

  assert(
    signature.includes("p_permission_code text") &&
      !signature.includes("p_permission_code text default"),
    "p_permission_code must be a required parameter with no default value - a defaulted 3rd parameter is exactly what caused the resolve_finance_actor overload collision last sprint",
  );

  // Every call site in this migration must pass all three arguments
  // explicitly - there must be no 2-arg call site that could ever collide
  // with a future overload.
  const callSites =
    migration.match(/resolve_examination_actor\([^)]*\)/g) ?? [];
  const definitionCallSites = callSites.filter(
    (site) => !site.includes("p_tenant_id uuid"),
  );
  assert(definitionCallSites.length > 0, "expected at least one call site");
  for (const site of definitionCallSites) {
    const argCount = site.split(",").length;
    assert.equal(
      argCount,
      3,
      `resolve_examination_actor call site must pass exactly 3 arguments, got: ${site}`,
    );
  }
});

test("Story 11.1's has_question_bank_scope mirrors has_student_scope's unrestricted-only-with-manage-permission logic", () => {
  const start = migration.indexOf(
    "create or replace function public.has_question_bank_scope(",
  );
  const end = migration.indexOf("$$;", start);
  const body = migration.slice(start, end);

  for (const token of [
    "m.scope -> 'academicLevelIds' is null",
    "m.scope -> 'departmentIds' is null",
    "p.code = 'examinations.question_bank.manage'",
    "target_academic_level_id is not null",
    "m.scope -> 'academicLevelIds' ? target_academic_level_id::text",
    "target_department_id is not null",
    "m.scope -> 'departmentIds' ? target_department_id::text",
  ]) {
    assert(body.includes(token), `has_question_bank_scope missing: ${token}`);
  }
});

test("Story 11.1's question_banks and questions tables have no direct DML grants - all writes RPC-mediated", () => {
  for (const table of ["question_banks", "questions"]) {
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
    !migration.includes("grant insert on public.question_banks") &&
      !migration.includes("grant update on public.question_banks") &&
      !migration.includes("grant delete on public.question_banks"),
    "question_banks must never receive a direct insert/update/delete grant",
  );
});

test("Story 11.1's question_banks/questions RLS select policies are permission- and scope-gated", () => {
  const bankPolicyStart = migration.indexOf(
    "create policy question_banks_select_permitted",
  );
  const bankPolicyEnd = migration.indexOf(
    ";",
    migration.indexOf("grant select on public.question_banks"),
  );
  const bankPolicy = migration.slice(bankPolicyStart, bankPolicyEnd);
  assert(
    bankPolicy.includes("has_active_tenant_module(tenant_id, 'examinations')"),
  );
  assert(
    bankPolicy.includes(
      "has_tenant_permission(tenant_id, 'examinations.question_bank.read')",
    ),
  );
  assert(
    bankPolicy.includes(
      "has_question_bank_scope(tenant_id, academic_level_id, department_id)",
    ),
  );

  const questionPolicyStart = migration.indexOf(
    "create policy questions_select_permitted",
  );
  const questionPolicyEnd = migration.indexOf(
    ";",
    migration.indexOf("grant select on public.questions"),
  );
  const questionPolicy = migration.slice(
    questionPolicyStart,
    questionPolicyEnd,
  );
  assert(
    questionPolicy.includes(
      "has_question_bank_scope(qb.tenant_id, qb.academic_level_id, qb.department_id)",
    ),
  );
});

test("Story 11.1's write RPCs each insert exactly one audit_events row", () => {
  for (const fn of [
    "create_question_bank",
    "update_question_bank",
    "archive_question_bank",
    "delete_question_bank",
    "create_question",
    "update_question",
    "archive_question",
    "delete_question",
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

test("Story 11.1's question audit inserts omit the answer key from the audited payload", () => {
  for (const fn of ["create_question", "update_question"]) {
    const start = migration.indexOf(`create or replace function public.${fn}(`);
    const end = migration.indexOf("\n$$;", start);
    const body = migration.slice(start, end);
    const auditStart = body.indexOf("insert into public.audit_events");
    const auditBlock = body.slice(auditStart);
    assert(
      !auditBlock.includes("v_correct_answer") &&
        !auditBlock.includes("correctAnswer"),
      `${fn}'s audit insert must not include the answer key`,
    );
  }
});

test("Story 11.1's question_banks schema matches the resolved decisions", () => {
  const start = migration.indexOf("create table public.question_banks");
  const end = migration.indexOf(");", start);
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
});

test("Story 11.1's questions schema matches the resolved decisions (type constraint, cascade delete)", () => {
  const start = migration.indexOf("create table public.questions");
  const end = migration.indexOf(");", start);
  const body = migration.slice(start, end);
  assert(
    body.includes(
      "question_bank_id uuid not null references public.question_banks(id) on delete cascade",
    ),
  );
  assert(
    body.includes("type in ('multiple_choice', 'true_false', 'short_answer')"),
  );
});

test("Story 11.1's create_question/update_question validate options/correct_answer shape conditionally on type", () => {
  for (const fn of ["create_question", "update_question"]) {
    const start = migration.indexOf(`create or replace function public.${fn}(`);
    const end = migration.indexOf("\n$$;", start);
    const body = migration.slice(start, end);
    assert(body.includes("EXAMINATION_QUESTION_INVALID_OPTIONS"));
    assert(body.includes("EXAMINATION_QUESTION_INVALID_ANSWER"));
    assert(body.includes("jsonb_array_length(v_options) < 2"));
  }
});

test("Story 11.1 follow-up: multiple_choice options may carry their own image, validated against the tenant/bank storage prefix", () => {
  for (const fn of ["create_question", "update_question"]) {
    const start = migration.indexOf(`create or replace function public.${fn}(`);
    const end = migration.indexOf("\n$$;", start);
    const body = migration.slice(start, end);
    assert(
      body.includes("EXAMINATION_QUESTION_INVALID_OPTION_MEDIA_PATH"),
      `${fn} must validate each option's optional mediaPath against the tenant/bank storage prefix`,
    );
    assert(
      body.includes("o->>'mediaPath'"),
      `${fn} must read the option's mediaPath key (camelCase, matching the client payload shape)`,
    );
  }

  const helpers = read(
    "src/features/examinations/examination-action-helpers.ts",
  );
  assert(helpers.includes("INVALID_OPTION_MEDIA_PATH"));

  const formDialog = read(
    "src/features/examinations/components/question-form-dialog.tsx",
  );
  assert(formDialog.includes("handleOptionFileChange"));
  assert(
    (formDialog.match(/type="file"/g) ?? []).length >= 2,
    "expected both a question-stem media upload and a per-option media upload input",
  );
});

test("Story 11.1 adds the examination-media storage bucket with private, size/type-limited RLS", () => {
  assert(migration.includes("'examination-media'"));
  assert(migration.includes("false,\n  5242880,"));
  assert(migration.includes("'{image/png,image/jpeg}'"));
  for (const policy of [
    "examination_media_select_tenant_member",
    "examination_media_insert_permitted",
    "examination_media_update_permitted",
    "examination_media_delete_permitted",
  ]) {
    assert(migration.includes(policy), `missing storage policy: ${policy}`);
  }
  // Write policies must check question-bank scope, not just a flat
  // permission (Resolved Decision 6) - a flat-permission-only check would
  // let a Teacher upload into a colleague's out-of-scope bank.
  const insertStart = migration.indexOf(
    "create policy examination_media_insert_permitted",
  );
  const insertEnd = migration.indexOf(");", insertStart);
  const insertPolicy = migration.slice(insertStart, insertEnd);
  assert(insertPolicy.includes("has_question_bank_scope"));
});

test("Story 11.1 wires the TypeScript layer", () => {
  const schemas = read("src/features/examinations/examination-schemas.ts");
  const actions = read("src/features/examinations/examination-actions.ts");
  const bankQuery = read(
    "src/features/examinations/question-bank-list-query.ts",
  );
  const questionQuery = read(
    "src/features/examinations/question-list-query.ts",
  );

  assert(schemas.includes("export const createQuestionBankSchema"));
  assert(schemas.includes("export const createQuestionSchema"));
  assert(schemas.includes("discriminatedUnion"));

  assert(actions.includes("export async function createQuestionBank"));
  assert(actions.includes("export async function createQuestion"));
  assert(
    !actions.includes("makeCreateCategoryAction"),
    "must not reuse the finance category-factory (Resolved Decision 10)",
  );

  assert(
    !bankQuery.includes('import "server-only"'),
    "question-bank-list-query.ts must be client-safe",
  );
  assert(
    !questionQuery.includes('import "server-only"'),
    "question-list-query.ts must be client-safe",
  );

  assert(!actions.includes('.rpc("list_question_banks"'));
  assert(!actions.includes('.rpc("list_questions"'));
});

test("Story 11.1 UI wiring: page, workspace, question editor, AdminRowActions", () => {
  const page = read(
    "src/app/(tenant)/[tenantSlug]/examinations/question-banks/page.tsx",
  );
  const workspace = read(
    "src/features/examinations/components/question-bank-workspace.tsx",
  );
  const editorSheet = read(
    "src/features/examinations/components/question-editor-sheet.tsx",
  );
  const formDialog = read(
    "src/features/examinations/components/question-form-dialog.tsx",
  );

  assert(page.includes("examinations.question_bank.read"));
  assert(page.includes("ModuleDisabledState"));
  assert(workspace.includes("AdminRowActions"));
  assert(editorSheet.includes("AdminRowActions"));
  assert(formDialog.includes("multiple_choice"));
  assert(formDialog.includes("true_false"));
  assert(formDialog.includes("short_answer"));
  assert(formDialog.includes("uploadExaminationMedia"));

  // No confirmation ceremony on the create/edit form specifically
  // (Resolved Decision 12) - question-form-dialog.tsx also contains the
  // archive/delete dialogs (which DO require confirmation), so this
  // checks only the QuestionFormDialog function's own body.
  const createEditStart = formDialog.indexOf(
    "export function QuestionFormDialog",
  );
  const createEditEnd = formDialog.indexOf(
    "export function QuestionArchiveDialog",
  );
  const createEditBody = formDialog.slice(createEditStart, createEditEnd);
  assert(!createEditBody.includes('name="confirmation"'));
});

test("Story 11.1 archive/delete dialogs require a typed confirmation, matching the finance precedent", () => {
  const bankDialogs = read(
    "src/features/examinations/components/question-bank-dialogs.tsx",
  );
  const formDialog = read(
    "src/features/examinations/components/question-form-dialog.tsx",
  );
  assert(bankDialogs.includes("confirm-question-bank-archive"));
  assert(bankDialogs.includes("confirm-question-bank-delete"));
  assert(formDialog.includes("confirm-question-archive"));
  assert(formDialog.includes("confirm-question-delete"));
});

test("Story 11.1 code review: storage RLS policies use path segment [5] for question_bank_id, not [4]", () => {
  // Regression test for a bug all three review layers independently caught:
  // the documented path is tenants/{tenant_id}/examinations/question-banks/{question_bank_id}/{file_id}.{ext}
  // - storage.foldername(name) strips only the filename, leaving 5
  // segments, so question_bank_id is at [5] ([4] is the literal string
  // "question-banks"). A [4] index would cast that literal to uuid and
  // raise on every write.
  assert(
    !migration.includes("(storage.foldername(name))[4]::uuid"),
    "no storage policy may reference path segment [4] as a uuid - that's the literal 'question-banks' segment, not the bank id",
  );
  const writePolicyCount = (
    migration.match(/qb\.id = \(storage\.foldername\(name\)\)\[5\]::uuid/g) ??
    []
  ).length;
  assert.equal(
    writePolicyCount,
    4,
    "expected all qb.id scope checks (insert, update's using + with check, delete) to check path segment [5]",
  );
});

test("Story 11.1 code review: media_path is validated against the tenant/bank's own storage prefix", () => {
  for (const fn of ["create_question", "update_question"]) {
    const start = migration.indexOf(`create or replace function public.${fn}(`);
    const end = migration.indexOf("\n$$;", start);
    const body = migration.slice(start, end);
    assert(
      body.includes("EXAMINATION_QUESTION_INVALID_MEDIA_PATH"),
      `${fn} must reject a media_path outside its own tenant/bank storage prefix`,
    );
    assert(body.includes("not like"));
  }
});

test("Story 11.1 code review: v_type NULL is rejected explicitly (Postgres 3-valued-logic gap)", () => {
  for (const fn of ["create_question", "update_question"]) {
    const start = migration.indexOf(`create or replace function public.${fn}(`);
    const end = migration.indexOf("\n$$;", start);
    const body = migration.slice(start, end);
    assert(
      body.includes("if v_type is null or v_type not in"),
      `${fn} must check "v_type is null" explicitly - "v_type not in (...)" alone evaluates to NULL (falsy) when v_type is NULL, silently skipping validation`,
    );
  }
});

test("Story 11.1 code review: multiple_choice options reject duplicate ids and empty text, at both the DB and Zod layers", () => {
  for (const fn of ["create_question", "update_question"]) {
    const start = migration.indexOf(`create or replace function public.${fn}(`);
    const end = migration.indexOf("\n$$;", start);
    const body = migration.slice(start, end);
    assert(body.includes("count(distinct o->>'id')"));
  }
  const schemas = read("src/features/examinations/examination-schemas.ts");
  assert(schemas.includes("Options must have unique ids."));
});

test("Story 11.1 code review: question audit payloads include content fields, not just type/points", () => {
  for (const fn of ["create_question", "update_question"]) {
    const start = migration.indexOf(`create or replace function public.${fn}(`);
    const end = migration.indexOf("\n$$;", start);
    const body = migration.slice(start, end);
    const auditStart = body.indexOf("insert into public.audit_events");
    const auditBlock = body.slice(auditStart);
    assert(
      auditBlock.includes("'prompt'"),
      `${fn}'s audit payload must include prompt`,
    );
    assert(
      auditBlock.includes("'media_path'"),
      `${fn}'s audit payload must include media_path`,
    );
    assert(
      !auditBlock.includes("v_correct_answer") &&
        !auditBlock.includes("correctAnswer"),
      `${fn}'s audit insert must still never include the answer key`,
    );
  }
});

test("Story 11.1 code review: update_question_bank's audit previous/new values have symmetric shapes", () => {
  const start = migration.indexOf(
    "create or replace function public.update_question_bank(",
  );
  const end = migration.indexOf("\n$$;", start);
  const body = migration.slice(start, end);
  assert(
    !body.includes("to_jsonb(v_existing)"),
    "update_question_bank must not audit the full existing row as previous_values while new_values is a hand-built partial object",
  );
});

test("Bug fix: createQuestion/updateQuestion never set a literal options/correct_answer null in the RPC payload for true_false/short_answer - a jsonb null stored under a key is not SQL NULL to the '->' operator the RPC reads it with, so this previously made every true_false/short_answer question fail EXAMINATION_QUESTION_INVALID_OPTIONS unconditionally", () => {
  const actions = read("src/features/examinations/examination-actions.ts");
  assert(
    !actions.includes("options: null,"),
    "options must be omitted from the payload object entirely for types that don't use it, never set to a literal null",
  );
  assert(
    !actions.includes("correct_answer: null,"),
    "correct_answer must be omitted from the payload object entirely for types that don't use it, never set to a literal null",
  );

  const createStart = actions.indexOf("export async function createQuestion(");
  const createEnd = actions.indexOf("export async function updateQuestion(");
  const createBody = actions.slice(createStart, createEnd);
  assert(
    !createBody.includes("options:") ||
      createBody.includes("payload.options ="),
    "options must only ever be assigned inside the single_choice/multiple_choice branch",
  );
});

test("examination-media-upload.ts exposes a single MAX_UPLOAD_MB source of truth, reused for both the size guard and its error message", () => {
  const upload = read("src/features/examinations/examination-media-upload.ts");
  assert(upload.includes("export const MAX_UPLOAD_MB"));
  assert(upload.includes("MAX_UPLOAD_MB * 1_048_576"));
  assert(
    upload.includes("`File must be under ${MAX_UPLOAD_MB} MB.`"),
    "the error message must reference the same constant, not a hardcoded number that could drift",
  );
});

test("question-form-dialog.tsx shows the max upload size in the UI and toasts on every upload failure, question-level and per-option", () => {
  const dialog = read(
    "src/features/examinations/components/question-form-dialog.tsx",
  );
  assert(dialog.includes("MAX_UPLOAD_MB"));
  assert(dialog.includes("PNG or JPG, up to"));

  const handleFileStart = dialog.indexOf("async function handleFileChange");
  const handleFileEnd = dialog.indexOf("async function handleOptionFileChange");
  const handleFileBody = dialog.slice(handleFileStart, handleFileEnd);
  assert(
    handleFileBody.includes("toast.error(result.error)"),
    "a failed question-level upload must toast, not only show inline text easy to miss",
  );

  const handleOptionFileStart = handleFileEnd;
  const handleOptionFileEnd = dialog.indexOf(
    "const anyOptionUploading",
    handleOptionFileStart,
  );
  const handleOptionFileBody = dialog.slice(
    handleOptionFileStart,
    handleOptionFileEnd,
  );
  assert(
    handleOptionFileBody.includes("toast.error(result.error)"),
    "a failed per-option upload must also toast",
  );
});

test("Bug fix (000067): the storage INSERT/UPDATE/DELETE policies' unqualified 'name' reference inside the question_banks-joined EXISTS subquery is fixed to objects.name - unqualified 'name' silently resolved to qb.name (question_banks.name, the bank's own display name) instead of the actual storage object path, unconditionally denying every upload since Story 7.1", () => {
  const fix = read(
    "supabase/migrations/000067_examination_media_storage_policy_fix.sql",
  );
  for (const policy of [
    "examination_media_insert_permitted",
    "examination_media_update_permitted",
    "examination_media_delete_permitted",
  ]) {
    const start = fix.indexOf(`alter policy ${policy}`);
    assert(start !== -1, `${policy} must be altered`);
    const end = fix.indexOf(";", start);
    const body = fix.slice(start, end);
    assert(
      body.includes("storage.foldername(objects.name)"),
      `${policy} must reference the qualified objects.name, not a bare name that shadows into question_banks.name`,
    );
    assert(
      !/foldername\(name\)/.test(body),
      `${policy} must not contain an unqualified storage.foldername(name) reference`,
    );
  }
});

test("question-form-dialog.tsx shows an immediate local image preview for both the question's own media and each option's media, mirroring branding-form.tsx's established createObjectURL pattern", () => {
  const dialog = read(
    "src/features/examinations/components/question-form-dialog.tsx",
  );
  assert(dialog.includes("mediaPreviewUrl"));
  assert(dialog.includes("URL.createObjectURL(file)"));
  assert(dialog.includes("URL.revokeObjectURL"));
  assert(dialog.includes("previewUrl"));
  assert(dialog.includes('alt="Question media preview"'));
  assert(dialog.includes('alt="Option media preview"'));
});

test("examination-media-upload.ts exposes a batched signed-URL helper, since the bucket is private and an already-saved path can't be linked to directly", () => {
  const upload = read("src/features/examinations/examination-media-upload.ts");
  assert(
    upload.includes("export async function getExaminationMediaSignedUrls"),
  );
  assert(upload.includes(".createSignedUrls("));
});

test("question-form-dialog.tsx fetches signed URLs for an existing question's and its options' media when editing, so the preview isn't blank on open", () => {
  const dialog = read(
    "src/features/examinations/components/question-form-dialog.tsx",
  );
  assert(dialog.includes("getExaminationMediaSignedUrls"));
  const editEffectStart = dialog.indexOf("if (!existing) return;");
  assert(editEffectStart !== -1, "must have an existing-only effect");
  const editEffectEnd = dialog.indexOf(
    "async function handleFileChange",
    editEffectStart,
  );
  const editEffectBody = dialog.slice(editEffectStart, editEffectEnd);
  assert(
    editEffectBody.includes("existing.mediaPath") &&
      editEffectBody.includes("existing.options"),
    "must fetch signed URLs for both the question's own media and every option's media",
  );
  assert(
    editEffectBody.includes("cancelled"),
    "must guard against a stale response after the dialog closes",
  );
});

test("question-editor-sheet.tsx shows an inline thumbnail per question in the list, fetched via signed URLs alongside the question list itself", () => {
  const sheet = read(
    "src/features/examinations/components/question-editor-sheet.tsx",
  );
  assert(sheet.includes("getExaminationMediaSignedUrls"));
  assert(sheet.includes("mediaUrls"));
  assert(sheet.includes("mediaUrls[question.mediaPath]"));
});
