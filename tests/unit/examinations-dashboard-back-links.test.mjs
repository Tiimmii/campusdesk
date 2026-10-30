import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// User request: back buttons on the staff-facing examinations dashboard
// pages, matching the existing "← Back to assessments" convention already
// established on the questions sub-page (and the tenant dashboard's own
// records/admissions/branding pages) - a plain Link styled
// "text-sm text-muted-foreground underline-offset-4 hover:underline",
// placed just above the "Examinations" eyebrow label. The top-level
// /examinations dashboard itself is intentionally excluded - it's the
// module root, reachable from the sidebar, matching records/finance's own
// top-level pages which also have no back link.

const BASE = "src/app/(tenant)/[tenantSlug]/examinations";

test("assessments list links back to the examinations dashboard", () => {
  const page = read(`${BASE}/assessments/page.tsx`);
  assert(page.includes('import Link from "next/link";'));
  assert(page.includes("← Back to examinations"));
  assert(page.includes("href={`/${tenantSlug}/examinations`}"));
});

test("grading queue links back to assessments", () => {
  const page = read(`${BASE}/assessments/[assessmentId]/grading/page.tsx`);
  assert(page.includes("← Back to assessments"));
  assert(page.includes("href={`/${tenantSlug}/examinations/assessments`}"));
});

test("the per-session grading page links back to that assessment's grading queue (using assessmentId from params, not just tenantSlug)", () => {
  const page = read(
    `${BASE}/assessments/[assessmentId]/grading/[sessionId]/page.tsx`,
  );
  assert(page.includes('import Link from "next/link";'));
  assert(
    page.includes(
      "const { tenantSlug, assessmentId, sessionId } = await params;",
    ),
  );
  assert(page.includes("← Back to grading queue"));
  assert(
    page.includes(
      "href={`/${tenantSlug}/examinations/assessments/${assessmentId}/grading`}",
    ),
  );
});

test("the questions sub-page already had a back link (pre-existing) - unchanged", () => {
  const page = read(`${BASE}/assessments/[assessmentId]/questions/page.tsx`);
  assert(page.includes("← Back to assessments"));
  assert(page.includes("href={`/${tenantSlug}/examinations/assessments`}"));
});

test("performance links back to the examinations dashboard", () => {
  const page = read(`${BASE}/performance/page.tsx`);
  assert(page.includes('import Link from "next/link";'));
  assert(page.includes("← Back to examinations"));
  assert(page.includes("href={`/${tenantSlug}/examinations`}"));
});

test("question banks links back to the examinations dashboard", () => {
  const page = read(`${BASE}/question-banks/page.tsx`);
  assert(page.includes('import Link from "next/link";'));
  assert(page.includes("← Back to examinations"));
  assert(page.includes("href={`/${tenantSlug}/examinations`}"));
});

test("my results (list) links back to the examinations dashboard", () => {
  const page = read(`${BASE}/results/page.tsx`);
  assert(page.includes("← Back to examinations"));
  assert(page.includes("href={`/${tenantSlug}/examinations`}"));
});

test("a result detail page links back to my results, not the top-level dashboard", () => {
  const page = read(`${BASE}/results/[assessmentId]/page.tsx`);
  assert(page.includes('import Link from "next/link";'));
  assert(page.includes("← Back to my results"));
  assert(page.includes("href={`/${tenantSlug}/examinations/results`}"));
});

test("the top-level examinations dashboard has no back link - it's the module root, reachable from the sidebar (matches records/finance's own top-level pages)", () => {
  const page = read(`${BASE}/page.tsx`);
  assert(!page.includes("← Back to"));
});

test("every back link on a staff page uses the same styling convention", () => {
  const files = [
    `${BASE}/assessments/page.tsx`,
    `${BASE}/assessments/[assessmentId]/grading/page.tsx`,
    `${BASE}/assessments/[assessmentId]/grading/[sessionId]/page.tsx`,
    `${BASE}/performance/page.tsx`,
    `${BASE}/question-banks/page.tsx`,
    `${BASE}/results/page.tsx`,
    `${BASE}/results/[assessmentId]/page.tsx`,
  ];
  for (const file of files) {
    const page = read(file);
    assert(
      page.includes(
        'className="text-sm text-muted-foreground underline-offset-4 hover:underline"',
      ),
      `${file} must use the established back-link styling`,
    );
  }
});
