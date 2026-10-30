import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// Admissions <-> Examinations integration, Phase 2 (delivery) UI: assigning
// a package to a batch of prospects, and a prospect sitting the exam via
// access code. Backend (000092/000093) is already live; these are static-
// guardrail assertions against file contents (grep-style), not live
// DB/rendering, mirroring
// tests/unit/admissions-exam-authoring-ui.test.mjs's established
// convention from Phase 1.

// ---------------------------------------------------------------------------
// Candidate picker + assignment
// ---------------------------------------------------------------------------

test("exam-assignment-actions.ts calls list_admissions_exam_candidate_prospects and assign_admissions_exam_package with the exact RPC names/params from 000092/000093, and both go through authorizeMutation", () => {
  const actions = read("src/features/admissions/exam-assignment-actions.ts");
  assert(actions.includes('"list_admissions_exam_candidate_prospects"'));
  assert(actions.includes('"assign_admissions_exam_package"'));
  assert(actions.includes("p_package_id: parsed.data.packageId"));
  assert(actions.includes("p_prospect_ids: parsed.data.prospectIds"));
  assert(
    (actions.match(/authorizeMutation\(parsed\.data\.tenantId\)/g) ?? [])
      .length === 2,
    "both listAdmissionsExamCandidateProspects and assignAdmissionsExamPackage must call authorizeMutation",
  );
  assert(actions.includes("mapAdmissionsExamRpcError"));
  assert(!actions.includes("function mapAdmissionsExamRpcError"));
});

test("listAdmissionsExamCandidateProspects sends no search param - filtering is entirely the assign dialog's client-side job, matching list_admissions_exam_candidate_prospects' own unfiltered design", () => {
  const actions = read("src/features/admissions/exam-assignment-actions.ts");
  assert(!actions.includes("p_search"));
});

test("exam-action-helpers.ts's mapAdmissionsExamRpcError covers the Phase 2 delivery error codes (package assignment + participant session codes), not just Phase 1 authoring codes", () => {
  const helpers = read("src/features/admissions/exam-action-helpers.ts");
  for (const fragment of [
    "PACKAGE_PROSPECTS_REQUIRED",
    "PACKAGE_HAS_NO_EXAMS",
    "ACCESS_CODE_GENERATION_FAILED",
    "ACCESS_CODE_INVALID",
    "ACCESS_CODE_LOCKED",
    "SESSION_NOT_FOUND",
    "SESSION_ALREADY_SUBMITTED",
    "SESSION_WINDOW_CLOSED",
    "SESSION_NOT_AVAILABLE",
    "SESSION_TIME_EXPIRED",
    "SESSION_NOT_IN_PROGRESS",
  ]) {
    assert(
      helpers.includes(fragment),
      `mapAdmissionsExamRpcError must handle ${fragment}`,
    );
  }
});

test("exam-package-assign-dialog.tsx defaults both optional filters (status, hide-incomplete) to off/unfiltered, matching the RPC's own not-enforced design, and shows a missing-required-items indicator", () => {
  const dialog = read(
    "src/features/admissions/components/exam-package-assign-dialog.tsx",
  );
  assert(
    dialog.includes("useState(ALL_VALUE)"),
    "statusFilter must default to the all-statuses sentinel",
  );
  assert(
    dialog.includes("useState(false)") && dialog.includes("hideIncomplete"),
    "hideIncomplete must default to false",
  );
  assert(dialog.includes("missingRequiredCount"));
  assert(dialog.includes("listAdmissionsExamCandidateProspects"));
  assert(dialog.includes("assignAdmissionsExamPackage"));
});

test("exam-package-workspace.tsx wires an 'Assign to prospects' row action to ExamPackageAssignDialog", () => {
  const workspace = read(
    "src/features/admissions/components/exam-package-workspace.tsx",
  );
  assert(workspace.includes("Assign to prospects"));
  assert(workspace.includes("ExamPackageAssignDialog"));
  assert(workspace.includes("assignTarget"));
});

// ---------------------------------------------------------------------------
// Public exam-taking route - session cookie, actions, forked components
// ---------------------------------------------------------------------------

test("exam-session-cookie.ts uses a distinctly-prefixed cookie name (admissions_exam_session_, not exam_session_) so a prospect's session and a student's session never collide in the same browser", () => {
  const cookie = read("src/features/admissions/exam-session-cookie.ts");
  assert(cookie.includes("`admissions_exam_session_${admissionsExamId}`"));
  assert(!cookie.includes("`exam_session_"));
  assert(cookie.includes("httpOnly: true"));
  assert(cookie.includes("secure: true"));
});

test("exam-session-actions.ts calls every participant-facing RPC from 000092 by its exact name, plus the best-effort auto-grade call after submit, all via the service-role client (never createServerSupabaseClient)", () => {
  const actions = read("src/features/admissions/exam-session-actions.ts");
  for (const rpcName of [
    "redeem_admissions_exam_access_code",
    "get_admissions_exam_session_state",
    "save_admissions_exam_answer",
    "send_admissions_exam_session_heartbeat",
    "record_admissions_exam_session_exit",
    "submit_admissions_exam_session",
    "auto_grade_admissions_exam_session_answers",
  ]) {
    assert(
      actions.includes(`"${rpcName}"`),
      `exam-session-actions.ts must call ${rpcName}`,
    );
  }
  assert(actions.includes("createServiceRoleSupabaseClient"));
  assert(!actions.includes("createServerSupabaseClient"));
});

test("exam-session-actions.ts has no authenticated/startAdmissionsExamSession entry path - access-code redemption is the prospect's only way in, unlike the student pipeline's two entry paths", () => {
  const actions = read("src/features/admissions/exam-session-actions.ts");
  assert(!actions.includes("export async function startAdmissionsExamSession"));
  assert(!actions.includes("entryMethod"));
  assert(
    actions.includes("export async function redeemAdmissionsExamAccessCode"),
  );
});

test("exam-session-actions.ts keeps the question wire field named assessmentQuestionId deliberately - get_admissions_exam_session_state (000092) jsonb-builds that exact key and cannot be renamed without editing an off-limits migration", () => {
  const actions = read("src/features/admissions/exam-session-actions.ts");
  assert(actions.includes("assessmentQuestionId: string;"));
  assert(
    actions.includes(
      "p_admissions_exam_question_id: parsed.data.admissionsExamQuestionId",
    ),
  );
});

test("admissions-exam-session-runtime.tsx, admissions-exam-access-code-form.tsx, and admissions-exam-entry-form.tsx are forked from Examinations - none of them import from the examinations feature domain", () => {
  for (const file of [
    "src/features/admissions/components/admissions-exam-session-runtime.tsx",
    "src/features/admissions/components/admissions-exam-access-code-form.tsx",
    "src/features/admissions/components/admissions-exam-entry-form.tsx",
  ]) {
    const contents = read(file);
    assert(
      !contents.includes("@/features/examinations/"),
      `${file} must not import from the examinations domain`,
    );
  }
});

test("admissions-exam-session-runtime.tsx imports its Server Actions from exam-session-actions.ts, not assessment-session-actions.ts", () => {
  const runtime = read(
    "src/features/admissions/components/admissions-exam-session-runtime.tsx",
  );
  assert(runtime.includes('from "@/features/admissions/exam-session-actions"'));
  for (const fn of [
    "getAdmissionsExamSessionState",
    "recordAdmissionsExamSessionExit",
    "saveAdmissionsExamAnswer",
    "sendAdmissionsExamSessionHeartbeat",
    "submitAdmissionsExamSession",
  ]) {
    assert(runtime.includes(fn), `runtime must use ${fn}`);
  }
});

test("public-admissions-exam-entry-queries.ts requires BOTH admissions and examinations modules active (unlike the Examinations entry page's single-module check), matching redeem_admissions_exam_access_code's own gate", () => {
  const queries = read(
    "src/features/admissions/public-admissions-exam-entry-queries.ts",
  );
  assert(queries.includes('target_module_slug: "admissions"'));
  assert(queries.includes('target_module_slug: "examinations"'));
  assert(queries.includes("createServiceRoleSupabaseClient"));
  assert(queries.includes('from("admissions_exams")'));
});

test("the public admissions exam entry route exists at admissions-exam/[tenantSlug]/[examId] and renders the entry form or session runtime, never the Examinations equivalents", () => {
  const page = read(
    "src/app/(public)/admissions-exam/[tenantSlug]/[examId]/page.tsx",
  );
  assert(page.includes("resolvePublicAdmissionsExamEntry"));
  assert(page.includes("AdmissionsExamEntryForm"));
  assert(page.includes("AdmissionsExamSessionRuntime"));
  assert(!page.includes("@/features/examinations/"));
});

test("exam-session-schemas.ts bounds the redemption code/pin to the exact 8-char/6-digit shape assign_admissions_exam_package actually generates", () => {
  const schemas = read("src/features/admissions/exam-session-schemas.ts");
  assert(schemas.includes(".max(8,"));
  assert(schemas.includes(".max(6,"));
});

// ---------------------------------------------------------------------------
// Follow-up: a prospect trying their code at the plain, shared
// /exam/:tenantSlug URL (the same one students use) had no way in, since
// admissions exams had no landing page of their own and nothing routed
// them into the "Prospect" tab once it existed. These back-links close
// that loop from every dead-end the prospect flow could land on.
// ---------------------------------------------------------------------------

test("the admissions exam entry form links back to the shared landing page ('Wrong assessment? Go back'), not a dead end with no way to correct a wrong code", () => {
  const form = read(
    "src/features/admissions/components/admissions-exam-entry-form.tsx",
  );
  assert(form.includes('import Link from "next/link";'));
  assert(form.includes("href={`/exam/${tenantSlug}`}"));
  assert(form.includes("Wrong assessment? Go back"));
});

test("the admissions exam session runtime's submitted AND expired screens both link back to the shared landing page, not just 'Exit without submitting'", () => {
  const runtime = read(
    "src/features/admissions/components/admissions-exam-session-runtime.tsx",
  );
  assert(runtime.includes('import Link from "next/link";'));
  const backLinks = runtime.match(/href=\{`\/exam\/\$\{tenantSlug\}`\}/g) ?? [];
  assert.equal(
    backLinks.length,
    2,
    "both the submitted and expired screens need their own back-link",
  );
  assert(runtime.includes("Back to assessment entry"));
});

test("the package assignment dialog's post-assignment copy tells the officer exactly where prospects enter their code (the shared landing page's Prospect tab), not just 'deliver outside the app' with no destination", () => {
  const dialog = read(
    "src/features/admissions/components/exam-package-assign-dialog.tsx",
  );
  assert(dialog.includes("/exam/${tenantSlug}"));
  assert(dialog.includes('"Prospect" tab'));
});
