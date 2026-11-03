import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000064_examination_performance.sql",
);
const roleMigration = read(
  "supabase/migrations/000060_examination_assessments.sql",
);

function fnBody(fn) {
  const start = migration.indexOf(`create or replace function public.${fn}(`);
  assert(start !== -1, `${fn} must exist`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

test("Story 11.6 does not introduce a new permission - reuses examinations.assessment.read (Resolved Decision 1)", () => {
  assert(
    !migration.includes("insert into public.role_permissions"),
    "must not grant any new role/permission row - the whole point is reusing an existing permission",
  );
  assert(
    !migration
      .match(/'examinations\.assessment\.[a-z_]+'/g)
      ?.some((match) => match !== "'examinations.assessment.read'"),
    "must reference only the existing examinations.assessment.read permission code, never a new one",
  );
  assert(
    roleMigration.includes(
      "('teacher', 'examinations.assessment.read', true)",
    ) &&
      roleMigration.includes("('hod', 'examinations.assessment.read', true)") &&
      roleMigration.includes(
        "('school_administrator', 'examinations.assessment.read', true)",
      ),
    "confirms .read is already granted to teacher/hod/school_administrator in 000060 - nothing new needed here",
  );
});

test("Story 11.6's get_assessment_performance_overview gates on examinations.assessment.read and replicates has_assessment_scope, since security definer bypasses RLS", () => {
  const body = fnBody("get_assessment_performance_overview");
  assert(body.includes("'examinations.assessment.read'"));
  assert(
    body.includes("public.has_assessment_scope("),
    "must explicitly replicate the RLS scope filter - security definer functions bypass RLS entirely",
  );
});

test("Story 11.6 is one overview RPC, not four separate breakdown RPCs - no other examination_performance function exists in the migration", () => {
  const fnCount = (
    migration.match(/create or replace function public\./g) ?? []
  ).length;
  assert.equal(
    fnCount,
    1,
    "class/department breakdowns must be client-side filters over this one dataset, not separate RPCs",
  );
});

test("Story 11.6's metrics are computed over grading_status = 'graded' sessions regardless of results_published_at (Resolved Decision 3)", () => {
  const body = fnBody("get_assessment_performance_overview");
  assert(
    body.includes("s.grading_status = 'graded'"),
    "average/pass-rate must only count graded sessions",
  );

  const statsStart = body.indexOf("left join lateral (");
  const statsEnd = body.indexOf(") stats on true");
  const statsBody = body.slice(statsStart, statsEnd);
  assert(
    !statsBody.includes("results_published_at"),
    "publication gates what a STUDENT sees (000063) - the stats subquery must never filter on it, even though the top-level select surfaces it separately as the 'published' display column",
  );
});

test("Story 11.6's average_percentage is the primary comparison metric, computed from an inline points total (Resolved Decision 4)", () => {
  const body = fnBody("get_assessment_performance_overview");
  assert(body.includes("average_score / points.total_points * 100"));
  assert(
    !body.includes("get_assessment_total_points"),
    "must not call the .read-gated get_assessment_total_points - this RPC already resolved its own actor and would be redundantly self-gating",
  );
});

test("Story 11.6 performs no mutation and no audit - a pure read matching every other read-only RPC in this domain", () => {
  assert(
    !migration.includes("insert into public.audit_events"),
    "a pure read must not be audited",
  );
  assert(!migration.includes("update public."));
  assert(!migration.includes("insert into public.assessments"));
});

test("Story 11.6 never touches finance, Platform, or platform-domain tables or strings (AC2)", () => {
  const lowered = migration.toLowerCase();
  for (const term of [
    "payment",
    "invoice",
    "finance",
    "platform",
    "platform_",
  ]) {
    assert(
      !lowered.includes(term),
      `migration must not reference '${term}' - performance reporting is scoped strictly to the examinations domain`,
    );
  }

  const queries = read(
    "src/features/examinations/assessment-performance-queries.ts",
  ).toLowerCase();
  for (const term of ["payment", "invoice", "finance", "platform"]) {
    assert(!queries.includes(term));
  }
});

test("Code review: structurally, the RPC's from/join list is exactly the examinations-domain tables it needs - a keyword grep alone wouldn't catch a differently-named leak", () => {
  const body = fnBody("get_assessment_performance_overview");
  const referencedTables = [
    ...body.matchAll(/\b(?:from|join)\s+public\.([a-z_]+)(\()?/g),
  ]
    .filter((match) => match[2] === undefined)
    .map((match) => match[1]);
  assert(referencedTables.length > 0, "must reference at least one table");

  const allowedTables = new Set([
    "assessments",
    "subjects",
    "academic_levels",
    "departments",
    "assessment_sessions",
    "assessment_questions",
    "questions",
  ]);
  for (const table of referencedTables) {
    assert(
      allowedTables.has(table),
      `unexpected table '${table}' referenced - every from/join target must be an explicitly allow-listed examinations-domain table`,
    );
  }
});

test("Story 11.6's TypeScript query layer is wired with the expected export and reuses mapExaminationRpcError without new branches", () => {
  const queries = read(
    "src/features/examinations/assessment-performance-queries.ts",
  );
  assert(queries.includes('import "server-only"'));
  assert(
    queries.includes("export async function getAssessmentPerformanceOverview"),
  );
  assert(queries.includes("createServerSupabaseClient"));
  assert(!queries.includes("createServiceRoleSupabaseClient"));
  assert(queries.includes("mapExaminationRpcError"));
});

test("Story 11.6 introduces no chart or graph dependency anywhere in the new files (Resolved Decision 8)", () => {
  const table = read(
    "src/features/examinations/components/assessment-performance-table.tsx",
  );
  const page = read(
    "src/app/(tenant)/[tenantSlug]/examinations/performance/page.tsx",
  );
  for (const source of [table, page]) {
    for (const term of ["recharts", "chart.js", "d3", "victory", "<svg"]) {
      assert(
        !source.toLowerCase().includes(term),
        `must not introduce a chart/graph dependency ('${term}') - AC3 explicitly excludes advanced analytics`,
      );
    }
  }
});

test("Story 11.6's performance page links each row into the existing grading queue rather than duplicating a per-student view", () => {
  const table = read(
    "src/features/examinations/components/assessment-performance-table.tsx",
  );
  assert(
    table.includes("/examinations/assessments/${row.assessmentId}/grading"),
    "by-student breakdown is NOT rebuilt - it links into 7.4's existing grading queue page",
  );
});

test("Story 11.6's performance page is gated on examinations.assessment.read and the examinations module being active", () => {
  const page = read(
    "src/app/(tenant)/[tenantSlug]/examinations/performance/page.tsx",
  );
  assert(page.includes('"examinations.assessment.read"'));
  assert(page.includes("examinationsModuleActive"));
  assert(page.includes("getAssessmentPerformanceOverview"));
});

test("Story 11.6 adds a third 'Performance' card to the examinations landing page, gated on the same canReadAssessments check", () => {
  const landingPage = read(
    "src/app/(tenant)/[tenantSlug]/examinations/page.tsx",
  );
  assert(landingPage.includes("examinations/performance"));
  const performanceCardIndex = landingPage.indexOf(
    "href={`/${tenantSlug}/examinations/performance`}",
  );
  assert(performanceCardIndex !== -1);
  const precedingSlice = landingPage.slice(0, performanceCardIndex);
  const lastGateIndex = precedingSlice.lastIndexOf("canReadAssessments ?");
  assert(
    lastGateIndex !== -1 && lastGateIndex < performanceCardIndex,
    "the Performance card must be gated on the existing canReadAssessments check, not a new permission",
  );
});

test("Story 11.6's RPC is granted to authenticated, not service_role - a real authenticated staff actor calls this directly", () => {
  assert(
    migration.includes(
      "grant execute on function public.get_assessment_performance_overview(uuid, text) to authenticated;",
    ),
  );
  assert(
    !migration.includes(
      "grant execute on function public.get_assessment_performance_overview(uuid, text) to service_role;",
    ),
  );
});
