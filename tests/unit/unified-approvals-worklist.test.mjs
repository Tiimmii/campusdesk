import { readFileSync } from "node:fs";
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

// Story 12.5: "As a School Administrator, I want to see everything
// currently awaiting my sign-off in one place". Guards the properties a
// live code review would otherwise have to re-derive by reading the
// source: this is a pure read-side aggregation (no new migration/RPC),
// each source is gated independently, and each row routes to that item's
// own existing approve/reject UI - never a merged data model or a new
// approval action on this page.

const queriesSource = read(
  "src/features/examinations/pending-assessment-reviews-query.ts",
);

assert(
  queriesSource.includes(
    "export async function listPendingAssessmentReviews",
  ) && queriesSource.includes('.eq("review_status", "pending_review")'),
  "listPendingAssessmentReviews queries assessments filtered to review_status = 'pending_review'",
);

assert(
  !queriesSource.includes(".rpc(") && !queriesSource.includes("supabase.rpc"),
  "the assessment-review read side is a plain table query, not a new RPC (Scope Decision #1 - no new migration)",
);

const pagePath = "src/app/(tenant)/[tenantSlug]/approvals/page.tsx";
const pageSource = read(pagePath);

assert(
  pageSource.includes("custom_role.manage") &&
    pageSource.includes("examinations.assessment.approve"),
  "the approvals page checks both source permissions independently",
);

assert(
  pageSource.includes("custom_role_templates") &&
    pageSource.includes('"examinations"'),
  "the approvals page checks both source modules (custom_role_templates, examinations) independently",
);

assert(
  /href:\s*`\/\$\{tenantSlug\}\/permissions`/.test(pageSource) &&
    /href:\s*`\/\$\{tenantSlug\}\/examinations\/assessments`/.test(pageSource),
  "role-proposal rows link to /permissions, assessment-review rows link to /examinations/assessments - each row routes to its own existing approve/reject UI (AC2). Scoped to actual href: assignments, not just any mention of the path (e.g. in a comment).",
);

// AC4 (missed in the original version of this story - corrected in review):
// a viewer eligible for NEITHER source doesn't get an empty state, the page
// isn't shown at all.
assert(
  pageSource.includes("examinations.assessment.read"),
  "the assessment-review gate requires .read alongside .approve, matching assessments_select_permitted's own RLS requirement - a custom role with .approve but not .read must not pass this gate",
);

assert(
  /if\s*\(\s*!canSeeRoleProposals\s*&&\s*!canSeeAssessmentReviews\s*\)\s*\{\s*return <TenantAccessUnavailable/.test(
    pageSource,
  ),
  "AC4: a viewer eligible for neither source gets TenantAccessUnavailable, not a friendly empty-state message - the page is not shown at all",
);

// AC3: resolved items disappear next view. Both underlying sources filter
// to pending-only status server-side, and the page does a fresh fetch on
// every view (no caching) - so this holds by construction. Guard that
// construction here rather than only asserting it in prose.
assert(
  queriesSource.includes('.eq("review_status", "pending_review")'),
  "AC3 (assessment side): the query itself filters to pending_review, so a resolved assessment can never appear on a later view",
);

assert(
  pageSource.includes("listPendingRoleApprovalRequests") &&
    !pageSource.includes("cache:") &&
    !pageSource.includes("unstable_cache"),
  "AC3 (role-proposal side): reuses the existing pending-only RPC with no additional caching layer that could serve a stale, already-resolved item",
);

assert(
  queriesSource.includes(
    "export async function listPendingAssessmentReviews",
  ) &&
    /Promise<PendingAssessmentReview\[\] \| null>/.test(queriesSource) &&
    queriesSource.includes("return null"),
  "listPendingAssessmentReviews returns null (not []) on a query error, so a real failure isn't indistinguishable from a genuinely empty worklist",
);

assert(
  pageSource.includes("assessmentReviewsFailed") &&
    pageSource.includes("pendingAssessmentReviewsResult === null"),
  "the page renders a distinct notice when the assessment-review source fails to load, rather than silently treating it as zero pending items",
);

// Scope reversal (user request, 2026-09-05): Story 12.5's original Scope
// Decision #2 said this page would "never perform the approval itself" -
// the user asked for exactly that after seeing the shipped page, so the
// worklist now ALSO composes each type's own resolution component inline
// (confirm-before-submit), alongside the existing "View" link to each
// source's native page (kept per explicit request, not replaced).
assert(
  pageSource.includes("CustomRoleResolutionControls") &&
    pageSource.includes("AssessmentReviewWorklistControls"),
  "the worklist page composes each type's own inline resolution component, not just a link out to it",
);

assert(
  pageSource.includes("isOwnProposal") &&
    pageSource.includes("Awaiting another admin"),
  "a role proposal's own proposer sees the same self-approval-blocked message /permissions shows, not working Approve/Reject buttons that would only fail server-side",
);

const resolutionControlsSource = read(
  "src/features/custom-roles/components/custom-role-resolution-controls.tsx",
);
const assessmentWorklistControlsSource = read(
  "src/features/examinations/components/assessment-review-worklist-controls.tsx",
);

assert(
  resolutionControlsSource.includes("router.refresh()"),
  "CustomRoleResolutionControls refreshes the current route after a successful resolution - its own Server Action only revalidates /permissions, so a caller rendering it elsewhere (the worklist) needs this to see the change",
);

assert(
  !/from "react"/.test(resolutionControlsSource) ||
    !resolutionControlsSource
      .slice(0, resolutionControlsSource.indexOf('from "react"'))
      .includes("useActionState"),
  "no longer imports useActionState - the toast fires synchronously in the submit handler instead",
);

assert(
  resolutionControlsSource.includes("toast.success(") &&
    !/\buseEffect\(/.test(resolutionControlsSource),
  "the toast fires synchronously in the submit handler, not via a useEffect reacting to returned action state - a successful resolution removes this exact row from the pending list, and driving the toast off post-render state lost that race (bug fix)",
);

assert(
  assessmentWorklistControlsSource.includes("router.refresh()") &&
    assessmentWorklistControlsSource.includes("toast.success(") &&
    !/\buseEffect\(/.test(assessmentWorklistControlsSource),
  "the new assessment-review worklist control follows the same direct-call, synchronous-toast, explicit-refresh pattern - reviewAssessment's own revalidatePath only targets /examinations/assessments",
);

const navGroupsSource = read("src/components/app-shell/tenant-nav-groups.ts");

const approvalsNavBlock = navGroupsSource.slice(
  navGroupsSource.indexOf('label: "Approvals"') - 400,
  navGroupsSource.indexOf('label: "Approvals"') + 50,
);

assert(
  approvalsNavBlock.includes("custom_role.manage") &&
    approvalsNavBlock.includes("examinations.assessment.approve") &&
    /\)\s*\|\|\s*\(/.test(approvalsNavBlock),
  "the Approvals nav entry's gate is an OR across the two source permissions, not an AND - either one alone must be enough to see it",
);

console.log("Unified approvals worklist wiring verified.");
