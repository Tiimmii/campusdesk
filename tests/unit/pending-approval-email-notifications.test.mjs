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

// Post-launch enhancement: "deliver mails to the persons whose approval is
// required" for both pending-approval sources on the Unified Approvals
// Worklist. Reuses the already-shipped email pipeline (notification-send.ts
// / NotificationEmail) end to end - no new Inngest function, no new email
// template. Guards the properties a live code review would otherwise have
// to re-derive by reading the source.

const triggerSource = read("src/features/notifications/trigger.ts");
const customRoleActionsSource = read(
  "src/features/custom-roles/custom-roles-actions.ts",
);
const assessmentActionsSource = read(
  "src/features/examinations/assessment-actions.ts",
);
const notificationsMigrationSource = read(
  "supabase/migrations/000165_assessment_review_notifications.sql",
);

assert(
  // S17-6 (Story 13.6) widened this union with a trailing "attendance"
  // member, which pushed Prettier to reformat it onto multiple lines
  // with a leading `|` before every member (including the first) - the
  // `\|?` here tolerates that formatting without caring which category
  // comes last in the union.
  /category:\s*\|?\s*"examination"\s*\|\s*"payment"\s*\|\s*"admissions"\s*\|\s*"role_approval"/.test(
    triggerSource,
  ),
  "triggerPendingNotificationEmails' category union includes role_approval (000161 already made it a valid notifications.category)",
);

// All three role-template propose paths (create/edit/delete) share the same
// propose_role_template_change RPC and the same 'role_approval' in-app
// notification (000161) - the email trigger must fire from all three, not
// just proposeCustomRole.
for (const fn of [
  "export async function proposeCustomRole",
  "export async function proposeRoleEdit",
  "export async function proposeRoleDelete",
]) {
  const body = customRoleActionsSource.slice(
    customRoleActionsSource.indexOf(fn),
  );
  const nextExport = body.indexOf("\nexport async function", 1);
  const scoped = nextExport === -1 ? body : body.slice(0, nextExport);

  assert(
    scoped.includes("triggerPendingNotificationEmails(") &&
      scoped.includes('"role_approval"'),
    `${fn} triggers the role_approval notification email after its RPC succeeds`,
  );
}

// Live user follow-up (2026-09-05): resolve_role_template_change (000164)
// already creates an in-app 'role_approval' notification for the PROPOSER
// on both approve and reject - it just never had its email half wired.
// Same category + relatedEntityId shape as the propose-side calls above.
const resolveBody = customRoleActionsSource.slice(
  customRoleActionsSource.indexOf(
    "export async function resolveRoleTemplateChange",
  ),
  customRoleActionsSource.indexOf("export async function proposeRoleEdit"),
);

assert(
  resolveBody.includes("triggerPendingNotificationEmails(") &&
    resolveBody.includes('"role_approval"') &&
    /triggerPendingNotificationEmails\(\s*supabase,\s*parsed\.data\.tenantId,\s*"role_approval",\s*row\.approval_request_id,?\s*\)/.test(
      resolveBody,
    ),
  "resolveRoleTemplateChange (approve/reject) triggers the role_approval notification email too, so the PROPOSER is told the outcome by email, not just in-app",
);

assert(
  assessmentActionsSource.includes("triggerPendingNotificationEmails(") &&
    /triggerPendingNotificationEmails\(\s*supabase,\s*parsed\.data\.tenantId,\s*"examination",\s*row\.id,?\s*\)/.test(
      assessmentActionsSource,
    ),
  "submitAssessmentForReview triggers the examination notification email after submit_assessment_for_review succeeds",
);

// submit_assessment_for_review (000165) previously had NO notification of
// any kind - the migration must actually create one per reviewer, excluding
// the submitter, reusing the already-valid 'examination' category (no
// notifications_category_check change needed).
assert(
  notificationsMigrationSource.includes("create_notification(") &&
    notificationsMigrationSource.includes("'examination'") &&
    notificationsMigrationSource.includes(
      "and up.id is distinct from v_actor.actor_profile_id",
    ) &&
    notificationsMigrationSource.includes(
      "rt.slug in ('school_administrator', 'hod')",
    ),
  "submit_assessment_for_review notifies every OTHER school_administrator/hod, reusing the existing 'examination' category",
);

assert(
  !notificationsMigrationSource.includes("add constraint") &&
    !notificationsMigrationSource.includes("drop constraint"),
  "no notifications_category_check change was needed - 'examination' was already a valid category (000139)",
);

// Live user follow-up (2026-09-05): review_assessment (000167) now also
// notifies the assessment's CREATOR on both outcomes (approved and
// changes_requested), mirroring resolve_role_template_change's own
// already-shipped pattern - reviewAssessment must trigger its email half
// too, scoped to its own function body (not the submit-time one above,
// which shares the same "examination"/row.id call shape).
const reviewAssessmentBody = assessmentActionsSource.slice(
  assessmentActionsSource.indexOf("export async function reviewAssessment"),
  assessmentActionsSource.indexOf(
    "\nexport async function",
    assessmentActionsSource.indexOf("export async function reviewAssessment") +
      1,
  ),
);

assert(
  reviewAssessmentBody.includes("triggerPendingNotificationEmails(") &&
    /triggerPendingNotificationEmails\(\s*supabase,\s*parsed\.data\.tenantId,\s*"examination",\s*row\.id,?\s*\)/.test(
      reviewAssessmentBody,
    ),
  "reviewAssessment triggers the examination notification email after review_assessment succeeds",
);

const resolutionNotificationsMigrationSource = read(
  "supabase/migrations/000167_assessment_review_resolution_notifications.sql",
);

assert(
  resolutionNotificationsMigrationSource.includes("create_notification(") &&
    resolutionNotificationsMigrationSource.includes(
      "v_existing.created_by_profile_id is distinct from v_actor.actor_profile_id",
    ) &&
    resolutionNotificationsMigrationSource.includes(
      "'Your assessment was approved'",
    ) &&
    resolutionNotificationsMigrationSource.includes(
      "'Your assessment needs changes'",
    ),
  "review_assessment notifies the assessment's creator on both outcomes, but never notifies a reviewer resolving their own assessment",
);

assert(
  !resolutionNotificationsMigrationSource.includes("add constraint") &&
    !resolutionNotificationsMigrationSource.includes("drop constraint"),
  "no notifications_category_check change was needed for the resolution notification either - 'examination' was already valid",
);

console.log("Pending-approval email notifications wiring verified.");
