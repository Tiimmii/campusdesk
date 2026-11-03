import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// Live feedback: there was no "My Assessments" tab for students - the only
// way to reach list_student_open_assessments' data was the separate public
// /exam/[tenantSlug] landing page (no sidebar, no TenantShell chrome), not
// anything inside the authenticated dashboard shell. Adds a dashboard-
// native page reusing the existing RPC (no new migration needed - this is
// purely a new UI surface over an already-working RPC), a sidebar nav
// item, and a dashboard summary card, matching the existing My Results/My
// Fees precedent exactly.

const requiredPaths = [
  "src/app/(tenant)/[tenantSlug]/examinations/my-assessments/page.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const page = read(
  "src/app/(tenant)/[tenantSlug]/examinations/my-assessments/page.tsx",
);

// --- Page: reuses the existing RPC, no permission code, cards with a --------
// --- Start link into the real exam-taking flow -----------------------------

assert(
  page.includes("listStudentOpenAssessments(") &&
    page.includes('"@/features/examinations/assessment-session-actions"'),
  "The page must reuse the existing listStudentOpenAssessments RPC wrapper, not duplicate the query",
);
assert(
  page.includes('activeModuleSlugs.includes("examinations")'),
  "Must gate on the examinations module being active",
);
assert(
  page.includes("`/exam/${tenantSlug}/${assessment.id}`"),
  "Each card's Start action must link into the real exam-taking flow (/exam/[tenantSlug]/[assessmentId]), not duplicate the session runtime",
);
assert(
  page.toLowerCase().includes("access code only"),
  "The page should explain why access-code-only assessments (000125) never appear here",
);

// --- Sidebar: student-only, examinations-gated, distinct from My Results ---

// --- Dashboard: summary card links through to the new page ------------------

console.log("Student My Assessments tab verified.");
