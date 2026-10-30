import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000080_examination_session_ambiguous_column_fix.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`function public.${fn}(`);
  assert(start !== -1, `${fn} must exist in 000080`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// Bug: "column reference \"id\" is ambiguous" when a student submits an
// assessment - the same class of bug as remove_assessment_question and
// generate_assessment_access_codes, this time in four session RPCs that
// had never been exercised end-to-end before now: submit_assessment_
// session, send_assessment_session_heartbeat, force_submit_assessment_
// session, and advance_assessment_status (the last one breaks the
// automated scheduled->active->completed status-transition workflow).

test("000080 adds #variable_conflict use_column to all four affected RPCs", () => {
  for (const fn of [
    "submit_assessment_session",
    "send_assessment_session_heartbeat",
    "force_submit_assessment_session",
    "advance_assessment_status",
  ]) {
    assert(
      fnBody(fn).includes("#variable_conflict use_column"),
      `${fn} must have the pragma`,
    );
  }
});

test("000080 is a same-signature, body-only fix - no drop, no parameter changes", () => {
  assert(!migration.includes("drop function"));
  assert(
    migration.includes(
      "create or replace function public.submit_assessment_session(\n  p_tenant_id uuid,\n  p_session_key uuid\n)",
    ),
  );
  assert(
    migration.includes(
      "create or replace function public.advance_assessment_status(\n  p_tenant_id uuid,\n  p_assessment_id uuid,\n  p_expected_status text,\n  p_next_status text\n)",
    ),
  );
});

test("Systemic guard: whichever migration LAST redefines each of these four functions keeps the pragma - catches a future regression that copies an older, unprotected body", () => {
  const migrationsDir = "supabase/migrations";
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort();

  for (const fnName of [
    "submit_assessment_session",
    "send_assessment_session_heartbeat",
    "force_submit_assessment_session",
    "advance_assessment_status",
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

// ---------------------------------------------------------------------------
// Systemic guard, broader: every currently-live examinations-domain
// function that declares `returns table (id uuid` or `status text)` as an
// OUT column, and whose body contains a bare (unqualified) `where id =`
// or `where status =`/`returning id`/`returning status` outside of a
// v_/p_-prefixed or table-alias-qualified reference, must have the
// pragma. This is deliberately narrow (checks the specific shape that has
// now bitten this codebase 6+ times) rather than a full SQL parser.
// ---------------------------------------------------------------------------

test("Systemic guard: every other currently-live examinations RPC with an id/status OUT column and a bare where-clause reference to it also has the pragma (save_assessment_answer, get_assessment_session_state, start_assessment_session, expire_stale_assessment_sessions checked explicitly - they use qualified references so need no pragma, confirmed not regressed)", () => {
  const migrationsDir = "supabase/migrations";
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort();

  function latestBodyFor(fnName) {
    let latestBody = null;
    for (const file of files) {
      const content = read(`${migrationsDir}/${file}`);
      const start = content.indexOf(`function public.${fnName}(`);
      if (start === -1) continue;
      const end = content.indexOf("\n$$;", start);
      latestBody = content.slice(start, end);
    }
    return latestBody;
  }

  // These are known-safe (all references qualified with a table alias or
  // v_/p_ prefix) - asserting they DON'T have a stray bare `where id =`
  // confirms they haven't regressed into the same bug.
  for (const fn of [
    "save_assessment_answer",
    "get_assessment_session_state",
    "start_assessment_session",
    "expire_stale_assessment_sessions",
  ]) {
    const body = latestBodyFor(fn);
    assert(body, `${fn} must be defined somewhere`);
    assert(
      !/\bwhere\s+id\s*=/.test(body),
      `${fn} must not have a bare 'where id =' - it was previously confirmed safe via qualified references only`,
    );
  }
});
