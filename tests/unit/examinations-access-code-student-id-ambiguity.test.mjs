import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000078_examination_access_code_student_id_ambiguity_fix.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000078`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// Bug: "column reference \"student_id\" is ambiguous" when generating an
// access code - the same class of bug as remove_assessment_question's
// earlier "id is ambiguous" regression, this time triggered by
// `returns table (student_id uuid, ...)` colliding with the bare
// `student_id` column-name references in generate_assessment_access_codes's
// own `insert ... (tenant_id, assessment_id, student_id, ...) on conflict
// (tenant_id, assessment_id, student_id)` statement. Reproduced live
// against a scratch temp table before writing the fix, confirmed
// `#variable_conflict use_column` resolves it.

test("000078 adds #variable_conflict use_column to both generate_assessment_access_codes and list_assessment_access_code_candidates", () => {
  assert(
    fnBody("generate_assessment_access_codes").includes(
      "#variable_conflict use_column",
    ),
  );
  assert(
    fnBody("list_assessment_access_code_candidates").includes(
      "#variable_conflict use_column",
    ),
  );
});

test("000078 is a same-signature, body-only fix - no drop, no parameter changes", () => {
  assert(!migration.includes("drop function"));
  assert(
    migration.includes(
      "create or replace function public.generate_assessment_access_codes(\n  p_tenant_id uuid,\n  p_tenant_slug text,\n  p_assessment_id uuid,\n  p_student_ids uuid[]\n)",
    ),
  );
  assert(
    migration.includes(
      "create or replace function public.list_assessment_access_code_candidates(\n  p_tenant_id uuid,\n  p_tenant_slug text,\n  p_assessment_id uuid,\n  p_search text default null\n)",
    ),
  );
});

test("Systemic guard: whichever migration LAST redefines generate_assessment_access_codes or list_assessment_access_code_candidates has #variable_conflict use_column - both declare student_id as an OUT column, so a future edit that copies an older body without the pragma would silently reintroduce this bug", () => {
  const migrationsDir = "supabase/migrations";
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort();

  for (const fnName of [
    "generate_assessment_access_codes",
    "list_assessment_access_code_candidates",
  ]) {
    let latestFile = null;
    let latestBody = null;
    for (const file of files) {
      const content = read(`${migrationsDir}/${file}`);
      const start = content.indexOf(`function public.${fnName}(`);
      if (start === -1) continue;
      const end = content.indexOf("\n$$;", start);
      latestFile = file;
      latestBody = content.slice(start, end);
    }

    assert(latestFile, `${fnName} must be defined somewhere`);
    assert(
      latestBody.includes("#variable_conflict use_column"),
      `${latestFile} (the current definition of ${fnName}) must keep the pragma`,
    );
  }
});
