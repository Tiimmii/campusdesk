import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const migration = read(
  "supabase/migrations/000071_examination_assessment_review.sql",
);

function fnBody(name) {
  const start = migration.indexOf(`create or replace function public.${name}(`);
  assert(start !== -1, `${name} must exist`);
  const end = migration.indexOf("\n$$;", start);
  return migration.slice(start, end);
}

// ---------------------------------------------------------------------------
// 1. Permission
// ---------------------------------------------------------------------------

test("examinations.assessment.approve is granted to school_administrator/hod only - explicitly not teacher or ict_administrator", () => {
  assert(migration.includes("('examinations.assessment.approve'"));
  assert(
    migration.includes(
      "('school_administrator', 'examinations.assessment.approve', true)",
    ),
  );
  assert(
    migration.includes("('hod', 'examinations.assessment.approve', true)"),
  );
  assert(
    !migration.includes("('teacher', 'examinations.assessment.approve'"),
    "teacher must not hold .approve - they are the one being reviewed",
  );
  assert(
    !migration.includes(
      "('ict_administrator', 'examinations.assessment.approve'",
    ),
  );
});

// ---------------------------------------------------------------------------
// 2. New columns
// ---------------------------------------------------------------------------

test("assessments gains review_status/review_notes and a hard CHECK tying scheduled to approved", () => {
  const start = migration.indexOf("alter table public.assessments");
  const end = migration.indexOf(";", start);
  const body = migration.slice(start, end);
  assert(
    body.includes(
      "add column review_status text not null default 'not_submitted'",
    ),
  );
  assert(
    body.includes(
      "check (review_status in ('not_submitted', 'pending_review', 'approved', 'changes_requested'))",
    ),
  );
  assert(body.includes("add column review_notes text"));
  assert(
    body.includes(
      "add constraint assessments_scheduled_requires_review_approval\n    check (status <> 'scheduled' or review_status = 'approved')",
    ),
    "defense-in-depth CHECK constraint mirroring assessments_scheduled_requires_window",
  );
});

test("no reviewed_by/reviewed_at columns - matches this domain's minimalism (recoverable from audit_events alone)", () => {
  const start = migration.indexOf("alter table public.assessments");
  const end = migration.indexOf(";", start);
  const body = migration.slice(start, end);
  assert(!body.includes("reviewed_by"));
  assert(!body.includes("reviewed_at"));
});

// ---------------------------------------------------------------------------
// 3. create_assessment / update_assessment forward-fixes
// ---------------------------------------------------------------------------

test("create_assessment: a non-approver cannot create directly into 'scheduled'; an approver auto-approves", () => {
  const body = fnBody("create_assessment");
  assert(
    body.includes(
      "v_can_approve := public.has_tenant_permission(p_tenant_id, 'examinations.assessment.approve');",
    ),
  );
  const gateStart = body.indexOf("if v_status = 'scheduled' then");
  const gateEnd = body.indexOf("insert into public.assessments");
  const gate = body.slice(gateStart, gateEnd);
  assert(gate.includes("if not v_can_approve then"));
  assert(gate.includes("EXAMINATION_ASSESSMENT_REVIEW_REQUIRED"));
  assert(gate.includes("v_review_status := 'approved';"));
  assert(
    body.includes(
      "randomize_questions, randomize_options, question_pick_count, enable_proctoring,\n    review_status",
    ),
    "review_status must actually be inserted, not just computed",
  );
});

test("create_assessment: a draft assessment always starts 'not_submitted', no permission check needed", () => {
  const body = fnBody("create_assessment");
  assert(body.includes("v_review_status text := 'not_submitted';"));
});

test("update_assessment: non-approver scheduling an unapproved assessment is rejected with REVIEW_REQUIRED", () => {
  const body = fnBody("update_assessment");
  const scheduledBranchStart = body.indexOf("if v_status = 'scheduled' then");
  const scheduledBranchEnd = body.indexOf(
    "update public.assessments\n  set title",
  );
  const branch = body.slice(scheduledBranchStart, scheduledBranchEnd);
  assert(
    branch.includes(
      "raise exception 'EXAMINATION_ASSESSMENT_REVIEW_REQUIRED';",
    ),
  );
});

test("update_assessment: an approver scheduling their own unapproved assessment auto-approves it", () => {
  const body = fnBody("update_assessment");
  assert(
    body.includes(
      "elsif v_can_approve then\n      v_review_status := 'approved';\n      v_review_notes := null;",
    ),
  );
});

test("update_assessment: a non-approver editing an already-approved, still-scheduled assessment reverts it to draft + not_submitted", () => {
  const body = fnBody("update_assessment");
  const revertStart = body.indexOf(
    "if v_existing.review_status = 'approved' then",
  );
  const revertEnd = body.indexOf("elsif v_can_approve then");
  const revertBranch = body.slice(revertStart, revertEnd);
  assert(revertBranch.includes("if v_can_approve then"));
  assert(
    revertBranch.includes(
      "v_status := 'draft';\n        v_review_status := 'not_submitted';\n        v_review_notes := null;",
    ),
    "a non-approver's edit to an approved+scheduled assessment must force it back to draft, not silently keep it scheduled+approved",
  );
});

test("update_assessment: a non-approver editing a draft after a decision resets review_status to not_submitted; an approver's edits are left untouched", () => {
  const body = fnBody("update_assessment");
  const draftBranchStart = body.indexOf(
    "  else\n    if not v_can_approve and v_existing.review_status in",
  );
  assert(draftBranchStart !== -1);
  const draftBranchEnd = body.indexOf("update public.assessments\n  set title");
  const branch = body.slice(draftBranchStart, draftBranchEnd);
  assert(
    branch.includes(
      "if not v_can_approve and v_existing.review_status in ('approved', 'changes_requested') then",
    ),
  );
  assert(branch.includes("v_review_status := 'not_submitted';"));
  assert(
    branch.includes("v_review_status := v_existing.review_status;"),
    "an approver's own edits (or a non-approver editing a not_submitted/pending_review draft) must carry review state forward unchanged",
  );
});

test("update_assessment persists review_status/review_notes and includes them in both audit jsonb blocks", () => {
  const body = fnBody("update_assessment");
  assert(
    body.includes(
      "review_status = v_review_status,\n      review_notes = v_review_notes",
    ),
  );
  const auditCount = (
    body.match(/'review_status', v_existing\.review_status/g) ?? []
  ).length;
  assert.equal(
    auditCount,
    1,
    "previous_values must reflect the pre-update review_status",
  );
  assert(
    body.includes(
      "'review_status', v_review_status\n    ),\n    jsonb_build_object('description', 'Assessment was updated",
    ),
  );
});

test("has_tenant_permission is a non-blocking boolean check, not resolve_examination_actor - a .manage-only actor must still be able to call update_assessment", () => {
  const body = fnBody("update_assessment");
  assert(
    body.includes(
      "select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');",
    ),
    "the RPC's own gate stays .manage - .approve is only consulted for the scheduled-transition branch",
  );
});

// ---------------------------------------------------------------------------
// 4. submit_assessment_for_review / review_assessment
// ---------------------------------------------------------------------------

test("submit_assessment_for_review requires .manage, scope, status=draft, and rejects an already pending/approved assessment", () => {
  const body = fnBody("submit_assessment_for_review");
  assert(
    body.includes(
      "resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage')",
    ),
    "a Teacher must be able to submit their own draft - same permission every write RPC in this domain uses",
  );
  assert(
    body.includes(
      "has_assessment_scope(p_tenant_id, v_existing.academic_level_id",
    ),
  );
  assert(body.includes("if v_existing.status <> 'draft' then"));
  assert(body.includes("EXAMINATION_ASSESSMENT_NOT_DRAFT"));
  assert(body.includes("EXAMINATION_ASSESSMENT_ALREADY_PENDING_REVIEW"));
  assert(body.includes("EXAMINATION_ASSESSMENT_ALREADY_APPROVED"));
  assert(body.includes("set review_status = 'pending_review'"));
});

test("submit_assessment_for_review checks status=draft BEFORE review_status - an archived-while-pending_review assessment must not be resubmittable", () => {
  const body = fnBody("submit_assessment_for_review");
  const statusCheckIndex = body.indexOf("EXAMINATION_ASSESSMENT_NOT_DRAFT");
  const pendingCheckIndex = body.indexOf(
    "EXAMINATION_ASSESSMENT_ALREADY_PENDING_REVIEW",
  );
  assert(statusCheckIndex !== -1 && pendingCheckIndex !== -1);
  assert(statusCheckIndex < pendingCheckIndex);
});

test("submit_assessment_for_review inserts exactly one audit row, action review_submitted", () => {
  const body = fnBody("submit_assessment_for_review");
  const count = (body.match(/insert into public\.audit_events/g) ?? []).length;
  assert.equal(count, 1);
  assert(body.includes("'examinations.assessment.review_submitted'"));
});

test("review_assessment requires .approve (not .manage) via resolve_examination_actor - blocking, only an approver can call this at all", () => {
  const body = fnBody("review_assessment");
  assert(
    body.includes(
      "resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.approve')",
    ),
  );
  assert(
    body.includes(
      "has_assessment_scope(p_tenant_id, v_existing.academic_level_id",
    ),
  );
});

test("review_assessment checks status=draft before review_status=pending_review, mirroring submit_assessment_for_review's ordering", () => {
  const body = fnBody("review_assessment");
  const statusCheckIndex = body.indexOf("EXAMINATION_ASSESSMENT_NOT_DRAFT");
  const pendingCheckIndex = body.indexOf(
    "EXAMINATION_ASSESSMENT_NOT_PENDING_REVIEW",
  );
  assert(statusCheckIndex !== -1 && pendingCheckIndex !== -1);
  assert(statusCheckIndex < pendingCheckIndex);
});

test("review_assessment validates the decision value and requires non-blank notes only for changes_requested", () => {
  const body = fnBody("review_assessment");
  assert(
    body.includes(
      "if p_decision not in ('approved', 'changes_requested') then",
    ),
  );
  assert(body.includes("EXAMINATION_ASSESSMENT_INVALID_REVIEW_DECISION"));
  assert(
    body.includes(
      "if p_decision = 'changes_requested' and v_notes is null then",
    ),
  );
  assert(body.includes("EXAMINATION_ASSESSMENT_REVIEW_NOTES_REQUIRED"));
  assert(
    body.includes("v_notes text := nullif(trim(p_notes), '');"),
    "notes must be trimmed and blank-normalized to null, matching this codebase's established nullif(trim(...), '') convention",
  );
});

test("review_assessment clears review_notes on approval, stores them on changes_requested", () => {
  const body = fnBody("review_assessment");
  assert(
    body.includes(
      "review_notes = case when p_decision = 'changes_requested' then v_notes else null end",
    ),
  );
});

test("review_assessment inserts exactly one audit row per decision, action reviewed, with the decision recorded", () => {
  const body = fnBody("review_assessment");
  const count = (body.match(/insert into public\.audit_events/g) ?? []).length;
  assert.equal(count, 1);
  assert(body.includes("'examinations.assessment.reviewed'"));
  assert(body.includes("'decision', p_decision"));
});

test("both new RPCs are granted to authenticated only, revoked from public/anon", () => {
  for (const [name, signature] of [
    ["submit_assessment_for_review", "(uuid, text, uuid, timestamptz)"],
    ["review_assessment", "(uuid, text, uuid, timestamptz, text, text)"],
  ]) {
    assert(
      migration.includes(
        `revoke all on function public.${name}${signature} from public, anon, authenticated;`,
      ),
    );
    assert(
      migration.includes(
        `grant execute on function public.${name}${signature} to authenticated;`,
      ),
    );
  }
});

test("check:migrations passes with 71 files and no duplicate numbers", () => {
  const files = fs
    .readdirSync("supabase/migrations")
    .filter((name) => /^\d+_.*\.sql$/.test(name));
  assert(files.some((name) => name.startsWith("000071_")));
  const numbers = files.map((name) => name.split("_")[0]);
  assert.equal(new Set(numbers).size, numbers.length);
});

// ---------------------------------------------------------------------------
// TypeScript layer
// ---------------------------------------------------------------------------

test("examination-schemas.ts defines submitAssessmentForReviewSchema (no confirmation) and reviewAssessmentSchema (notes required for changes_requested)", () => {
  const schemas = read("src/features/examinations/examination-schemas.ts");
  assert(schemas.includes("export const submitAssessmentForReviewSchema"));
  const submitStart = schemas.indexOf(
    "export const submitAssessmentForReviewSchema",
  );
  const submitEnd = schemas.indexOf(".strict();", submitStart);
  assert(
    !schemas.slice(submitStart, submitEnd).includes("confirmation"),
    "submitting for review must not require a typed confirmation - low-stakes, reversible action",
  );

  assert(schemas.includes("export const REVIEW_DECISIONS"));
  assert(schemas.includes("export const reviewAssessmentSchema"));
  assert(schemas.includes('decision === "changes_requested" && !value.notes'));
});

test("assessment-actions.ts wires submitAssessmentForReview (shared PERMISSION_CODE) and reviewAssessment (explicit .approve permission)", () => {
  const actions = read("src/features/examinations/assessment-actions.ts");
  assert(actions.includes("export async function submitAssessmentForReview"));
  assert(actions.includes("export async function reviewAssessment"));
  assert(actions.includes('.rpc("submit_assessment_for_review"'));
  assert(actions.includes('.rpc("review_assessment"'));

  const reviewStart = actions.indexOf("export async function reviewAssessment");
  const reviewEnd = actions.indexOf("export async function", reviewStart + 1);
  const reviewBody = actions.slice(
    reviewStart,
    reviewEnd === -1 ? undefined : reviewEnd,
  );
  assert(
    reviewBody.includes('"examinations.assessment.approve"'),
    "reviewAssessment must authorize against .approve specifically, not the shared .manage PERMISSION_CODE const",
  );
});

test("examination-action-helpers.ts maps every new review error code to a clear message", () => {
  const helpers = read(
    "src/features/examinations/examination-action-helpers.ts",
  );
  for (const code of [
    "REVIEW_NOTES_REQUIRED",
    "INVALID_REVIEW_DECISION",
    "REVIEW_REQUIRED",
    "ALREADY_PENDING_REVIEW",
    "ALREADY_APPROVED",
    "NOT_PENDING_REVIEW",
    "NOT_DRAFT",
  ]) {
    assert(
      helpers.includes(`message.includes("${code}")`),
      `missing mapping for ${code}`,
    );
  }
});

test("assessment-list-query.ts exposes reviewStatus/reviewNotes and a shared REVIEW_STATUS_LABELS constant", () => {
  const query = read("src/features/examinations/assessment-list-query.ts");
  assert(query.includes("reviewStatus: AssessmentReviewStatus;"));
  assert(query.includes("reviewNotes: string | null;"));
  assert(query.includes("review_status, review_notes"));
  assert(query.includes("export const REVIEW_STATUS_LABELS"));
  assert(query.includes('not_submitted: "Not submitted"'));
  assert(query.includes('pending_review: "Pending review"'));
  assert(query.includes('changes_requested: "Changes requested"'));
});

test("assessment-review-dialog.tsx submits decision via the clicked button's name/value, not extra client state", () => {
  const dialog = read(
    "src/features/examinations/components/assessment-review-dialog.tsx",
  );
  assert(dialog.includes('name="decision"'));
  assert(dialog.includes('value="approved"'));
  assert(dialog.includes('value="changes_requested"'));
  assert(dialog.includes("reviewAssessment"));
});

test("assessment-workspace.tsx gates Submit-for-review/Review row actions correctly and wires canApprove end to end", () => {
  const workspace = read(
    "src/features/examinations/components/assessment-workspace.tsx",
  );
  assert(workspace.includes("canApprove: boolean;"));

  const submitActionStart = workspace.indexOf('label: "Submit for review"');
  const submitActionBlock = workspace.slice(
    submitActionStart,
    submitActionStart + 550,
  );
  assert(submitActionBlock.includes("canManage &&"));
  assert(submitActionBlock.includes("!canApprove &&"));
  assert(submitActionBlock.includes('assessment.status === "draft"'));
  assert(
    submitActionBlock.includes('assessment.reviewStatus !== "pending_review"'),
  );

  const reviewActionStart = workspace.indexOf('label: "Review"');
  const reviewActionBlock = workspace.slice(
    reviewActionStart,
    reviewActionStart + 300,
  );
  assert(reviewActionBlock.includes("canApprove &&"));
  assert(
    reviewActionBlock.includes('assessment.reviewStatus === "pending_review"'),
  );

  assert(workspace.includes("AssessmentReviewDialog"));
  assert(
    workspace.includes("assessment.reviewNotes"),
    "the HOD's changes-requested note must be surfaced to the Teacher somewhere in the table",
  );

  const page = read(
    "src/app/(tenant)/[tenantSlug]/examinations/assessments/page.tsx",
  );
  assert(page.includes('"examinations.assessment.approve"'));
  assert(page.includes("canApprove={canApprove}"));
});
