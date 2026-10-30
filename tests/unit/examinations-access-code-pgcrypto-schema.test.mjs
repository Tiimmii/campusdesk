import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000077_examination_access_code_pgcrypto_schema_fix.sql",
);

// Bug: pgcrypto was installed into the `extensions` schema (000001:
// `create extension if not exists pgcrypto with schema extensions;`), but
// every security-definer function in this codebase sets
// `search_path = public` - an unqualified call to a pgcrypto function
// (gen_random_bytes/crypt/gen_salt) inside one of these can never
// resolve. Confirmed live: "function gen_random_bytes(integer) does not
// exist" when generating an access code. Fixed by schema-qualifying the
// three call sites rather than widening search_path.

test("000077 schema-qualifies every pgcrypto call as extensions.*, and no unqualified call remains in the fixed functions", () => {
  assert(migration.includes("extensions.crypt("));
  assert(migration.includes("extensions.gen_random_bytes("));
  assert(migration.includes("extensions.gen_salt("));
  assert(
    !/[^.]crypt\(/.test(migration.replace(/extensions\.crypt\(/g, "")),
    "no bare crypt( call should remain once extensions.crypt( occurrences are excluded",
  );
});

test("000077 redefines redeem_assessment_access_code and generate_assessment_access_codes with create or replace, same signatures as the currently-live definitions (000074/000076) - no drop needed, this is a body-only fix", () => {
  assert(
    migration.includes(
      "create or replace function public.redeem_assessment_access_code(\n  p_tenant_id uuid,\n  p_tenant_slug text,\n  p_code text,\n  p_pin text\n)",
    ),
  );
  assert(
    migration.includes(
      "create or replace function public.generate_assessment_access_codes(\n  p_tenant_id uuid,\n  p_tenant_slug text,\n  p_assessment_id uuid,\n  p_student_ids uuid[]\n)",
    ),
  );
  assert(!migration.includes("drop function"));
});

test("Systemic guard: whichever migration LAST redefines redeem_assessment_access_code or generate_assessment_access_codes schema-qualifies every pgcrypto call - catches a future regression that copies an old unqualified body", () => {
  const migrationsDir = "supabase/migrations";
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort();

  for (const fnName of [
    "redeem_assessment_access_code",
    "generate_assessment_access_codes",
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

    const usesPgcrypto = /\b(crypt|gen_random_bytes|gen_salt)\(/.test(
      latestBody,
    );
    if (!usesPgcrypto) continue;

    for (const pgcryptoFn of ["crypt", "gen_random_bytes", "gen_salt"]) {
      const bareCallCount = (
        latestBody.match(
          new RegExp(`(?<!extensions\\.)\\b${pgcryptoFn}\\(`, "g"),
        ) ?? []
      ).length;
      assert.equal(
        bareCallCount,
        0,
        `${latestFile} (the current definition of ${fnName}) must call extensions.${pgcryptoFn}(), not a bare ${pgcryptoFn}() - search_path is forced to just 'public' inside this function`,
      );
    }
  }
});
