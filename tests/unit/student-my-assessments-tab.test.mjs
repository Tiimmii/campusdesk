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
const navGroups = read("src/components/app-shell/tenant-nav-groups.ts");
const tenantPage = read("src/app/(tenant)/[tenantSlug]/page.tsx");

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

assert(
  navGroups.includes('label: "My Assessments"') &&
    navGroups.includes("href: `/${tenantSlug}/examinations/my-assessments`,"),
  "Sidebar must offer a My Assessments item pointing at the new page",
);
assert(
  navGroups.indexOf('label: "My Assessments"') <
    navGroups.indexOf('label: "My Results"'),
  "My Assessments (pre-exam) should be listed before My Results (post-exam)",
);

// --- Dashboard: summary card links through to the new page ------------------

assert(
  tenantPage.includes('title="Open assessments"') &&
    tenantPage.includes("href: `/${tenant.slug}/examinations/my-assessments`,"),
  "StudentDashboard must show an Open assessments summary card linking to the new page, mirroring the My results/My fee balance card precedent",
);

console.log("Student My Assessments tab verified.");
