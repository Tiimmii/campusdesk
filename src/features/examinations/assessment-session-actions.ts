"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { mapExaminationRpcError } from "@/features/examinations/examination-action-helpers";
import {
  readAssessmentSessionCookie,
  setAssessmentSessionCookie,
} from "@/features/examinations/assessment-session-cookie";
import {
  generateAssessmentAccessCodesSchema,
  listAssessmentAccessCodeCandidatesSchema,
  redeemAssessmentAccessCodeSchema,
  saveAssessmentAnswerSchema,
  recordAssessmentSessionExitSchema,
  sendAssessmentSessionHeartbeatSchema,
  startAssessmentSessionSchema,
  submitAssessmentSessionSchema,
} from "@/features/examinations/assessment-session-schemas";

export type AssessmentResultPreview = {
  scoreSoFar: number;
  maxPossibleScore: number;
  fullyGraded: boolean;
  pendingQuestionCount: number;
};

type SessionActionData = {
  status: string;
  resultPreview?: AssessmentResultPreview | null;
};
export type AssessmentSessionActionState = ActionResult<SessionActionData>;

type AssessmentActionData = { assessmentId: string; status: string };
export type AssessmentEntryActionState = ActionResult<AssessmentActionData>;

function formValue(formData: FormData, key: string) {
  return formData.get(key);
}

function validationFailure<T>(
  fieldErrors: Record<string, string[]>,
): ActionResult<T> {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

async function requireSessionKey(
  assessmentId: string,
): Promise<{ ok: true; sessionKey: string } | { ok: false }> {
  const sessionKey = await readAssessmentSessionCookie(assessmentId);
  if (!sessionKey) return { ok: false };
  return { ok: true, sessionKey };
}

export type AssessmentSessionQuestion = {
  assessmentQuestionId: string;
  sequence: number;
  type: "single_choice" | "multiple_choice" | "true_false" | "short_answer";
  prompt: string;
  mediaPath: string | null;
  options: { id: string; text: string; mediaPath?: string }[] | null;
  answer: string | boolean | string[] | null;
};

export type AssessmentSessionState = {
  sessionId: string;
  status: string;
  entryMethod: "authenticated" | "access_code";
  expectedEndsAt: string | null;
  assessmentTitle: string;
  durationMinutes: number;
  passingScore: number | null;
  questions: AssessmentSessionQuestion[];
};

// service_role-only, like every other session RPC (Resolved Decision 1) -
// a plain (non-useActionState) Server Action, called directly from the
// client both for the initial session-runtime load and periodic
// timer-resync polling against expected_ends_at.
export async function getAssessmentSessionState(
  tenantId: string,
  assessmentId: string,
): Promise<ActionResult<AssessmentSessionState>> {
  const session = await requireSessionKey(assessmentId);
  if (!session.ok)
    return fail("FORBIDDEN", "Your assessment session could not be found.");

  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase.rpc("get_assessment_session_state", {
    p_tenant_id: tenantId,
    p_session_key: session.sessionKey,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment session"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  if (!row)
    return fail(
      "INTERNAL_ERROR",
      "The assessment session could not be loaded.",
    );

  return ok({
    sessionId: row.session_id,
    status: row.status,
    entryMethod: row.entry_method,
    expectedEndsAt: row.expected_ends_at,
    assessmentTitle: row.assessment_title,
    durationMinutes: row.duration_minutes,
    passingScore: row.passing_score,
    questions: (row.questions ?? []) as AssessmentSessionQuestion[],
  });
}

// ---------------------------------------------------------------------------
// Entry - the only two RPCs that diverge (Resolved Decision 1)
// ---------------------------------------------------------------------------

export async function startAssessmentSession(
  _previousState: AssessmentEntryActionState,
  formData: FormData,
): Promise<AssessmentEntryActionState> {
  const parsed = startAssessmentSessionSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    assessmentId: formValue(formData, "assessmentId"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  // Needs the caller's own auth session to resolve auth.uid() ->
  // student_accounts -> students.id - this is the one RPC in this file
  // that must NOT use the service-role client.
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("start_assessment_session", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_assessment_id: parsed.data.assessmentId,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment session"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.session_key)
    return fail(
      "INTERNAL_ERROR",
      "The assessment session could not be started.",
    );

  await setAssessmentSessionCookie(parsed.data.assessmentId, row.session_key);

  return ok(
    { assessmentId: parsed.data.assessmentId, status: row.status },
    "Assessment session started.",
  );
}

export async function redeemAssessmentAccessCode(
  _previousState: AssessmentEntryActionState,
  formData: FormData,
): Promise<AssessmentEntryActionState> {
  const parsed = redeemAssessmentAccessCodeSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    code: formValue(formData, "code"),
    pin: formValue(formData, "pin"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase.rpc("redeem_assessment_access_code", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_code: parsed.data.code,
    p_pin: parsed.data.pin,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment session"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.session_key || !row?.assessment_id)
    return fail("INTERNAL_ERROR", "The access code could not be redeemed.");

  await setAssessmentSessionCookie(row.assessment_id, row.session_key);

  return ok(
    { assessmentId: row.assessment_id, status: row.status },
    "Access code redeemed.",
  );
}

export type StudentOpenAssessment = {
  id: string;
  title: string;
  durationMinutes: number;
  scheduledOpensAt: string | null;
  scheduledClosesAt: string | null;
};

// Tenant landing page (000074) - authenticated branch: called directly from
// the server component (not through useActionState/a form), same shape as
// getAssessmentSessionState above. Uses the caller's own session (like
// startAssessmentSession, not the service-role client) so
// list_student_open_assessments can resolve auth.uid() itself.
export async function listStudentOpenAssessments(
  tenantId: string,
  tenantSlug: string,
): Promise<ActionResult<{ assessments: StudentOpenAssessment[] }>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("list_student_open_assessments", {
    p_tenant_id: tenantId,
    p_tenant_slug: tenantSlug,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment"),
      error.message,
    );

  const rows = (data ?? []) as {
    id: string;
    title: string;
    duration_minutes: number;
    scheduled_opens_at: string | null;
    scheduled_closes_at: string | null;
  }[];

  return ok({
    assessments: rows.map((row) => ({
      id: row.id,
      title: row.title,
      durationMinutes: row.duration_minutes,
      scheduledOpensAt: row.scheduled_opens_at,
      scheduledClosesAt: row.scheduled_closes_at,
    })),
  });
}

// ---------------------------------------------------------------------------
// In-session - identical for both entry paths (Resolved Decision 1), all
// via the service-role client, session_key read server-side from the
// httpOnly cookie, never trusted from client-supplied form state.
// ---------------------------------------------------------------------------

export async function saveAssessmentAnswer(
  _previousState: AssessmentSessionActionState,
  formData: FormData,
): Promise<AssessmentSessionActionState> {
  const assessmentId = formValue(formData, "assessmentId");
  const questionType = formValue(formData, "questionType");
  const parsed = saveAssessmentAnswerSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    assessmentQuestionId: formValue(formData, "assessmentQuestionId"),
    questionType,
    answer: (() => {
      const raw = formValue(formData, "answer");
      if (raw === "" || raw === null) return null;
      if (typeof raw !== "string") return null;
      // multiple_choice submits its selected option ids as a JSON array
      // (mirrors how optionsJson is parsed on the authoring side) - never
      // reaches the true_false/plain-string branches below.
      if (questionType === "multiple_choice") {
        try {
          const value: unknown = JSON.parse(raw);
          return Array.isArray(value) ? value : null;
        } catch {
          return null;
        }
      }
      // Only coerce "true"/"false" to a boolean for an actual true_false
      // question (code review fix) - this previously ran unconditionally
      // before the question type was even known, so a short_answer
      // question whose legitimate text answer is literally "true" or
      // "false" was silently stored as a JSON boolean instead of the
      // string the student typed.
      if (questionType === "true_false") {
        if (raw === "true") return true;
        if (raw === "false") return false;
      }
      return raw;
    })(),
  });
  if (!parsed.success || typeof assessmentId !== "string")
    return validationFailure(
      parsed.success ? {} : parsed.error.flatten().fieldErrors,
    );

  const session = await requireSessionKey(assessmentId);
  if (!session.ok)
    return fail("FORBIDDEN", "Your assessment session could not be found.");

  const supabase = createServiceRoleSupabaseClient();
  const { error } = await supabase.rpc("save_assessment_answer", {
    p_tenant_id: parsed.data.tenantId,
    p_session_key: session.sessionKey,
    p_assessment_question_id: parsed.data.assessmentQuestionId,
    p_answer: parsed.data.answer,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment session"),
      error.message,
    );

  return ok({ status: "in_progress" });
}

export async function sendAssessmentSessionHeartbeat(
  _previousState: AssessmentSessionActionState,
  formData: FormData,
): Promise<AssessmentSessionActionState> {
  const assessmentId = formValue(formData, "assessmentId");
  const parsed = sendAssessmentSessionHeartbeatSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
  });
  if (!parsed.success || typeof assessmentId !== "string")
    return validationFailure(
      parsed.success ? {} : parsed.error.flatten().fieldErrors,
    );

  const session = await requireSessionKey(assessmentId);
  if (!session.ok)
    return fail("FORBIDDEN", "Your assessment session could not be found.");

  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase.rpc(
    "send_assessment_session_heartbeat",
    {
      p_tenant_id: parsed.data.tenantId,
      p_session_key: session.sessionKey,
    },
  );
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment session"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  return ok({ status: row?.status ?? "in_progress" });
}

// User feedback: staff with support access had no way to tell a student had
// deliberately left mid-exam (vs. just idle with the tab open) - this marks
// exited_at the moment a student confirms "Exit without submitting", purely
// informational for the ICT-support recovery view (never affects session
// status/eligibility).
export async function recordAssessmentSessionExit(
  _previousState: AssessmentSessionActionState,
  formData: FormData,
): Promise<AssessmentSessionActionState> {
  const assessmentId = formValue(formData, "assessmentId");
  const parsed = recordAssessmentSessionExitSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
  });
  if (!parsed.success || typeof assessmentId !== "string")
    return validationFailure(
      parsed.success ? {} : parsed.error.flatten().fieldErrors,
    );

  const session = await requireSessionKey(assessmentId);
  if (!session.ok)
    return fail("FORBIDDEN", "Your assessment session could not be found.");

  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase.rpc("record_assessment_session_exit", {
    p_tenant_id: parsed.data.tenantId,
    p_session_key: session.sessionKey,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment session"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  return ok({ status: row?.status ?? "in_progress" });
}

export async function submitAssessmentSession(
  _previousState: AssessmentSessionActionState,
  formData: FormData,
): Promise<AssessmentSessionActionState> {
  const assessmentId = formValue(formData, "assessmentId");
  const parsed = submitAssessmentSessionSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    confirmation: formValue(formData, "confirmation") ?? undefined,
  });
  if (!parsed.success || typeof assessmentId !== "string")
    return validationFailure(
      parsed.success ? {} : parsed.error.flatten().fieldErrors,
    );

  const session = await requireSessionKey(assessmentId);
  if (!session.ok)
    return fail("FORBIDDEN", "Your assessment session could not be found.");

  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase.rpc("submit_assessment_session", {
    p_tenant_id: parsed.data.tenantId,
    p_session_key: session.sessionKey,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment session"),
      error.message,
    );

  // Story 7.4: auto-grade objective questions right after a successful
  // submit. Best-effort - the student's submission already succeeded
  // regardless of whether this follow-up call does; a failure here must
  // never change this function's own return value (Resolved Decision 4).
  // If it fails, grade_assessment_session_answer already covers the
  // fallback (it accepts a score for any question type, not just
  // short_answer) - no retry mechanism is added here on purpose.
  const submittedRow = Array.isArray(data) ? data[0] : data;
  if (submittedRow?.id) {
    const { error: gradingError } = await supabase.rpc(
      "auto_grade_assessment_session_answers",
      { p_tenant_id: parsed.data.tenantId, p_session_id: submittedRow.id },
    );
    if (gradingError) {
      console.error(
        "auto_grade_assessment_session_answers failed after submit:",
        gradingError.message,
      );
    }
  }

  // User request: show a result preview right on this same confirmation
  // screen when the assessment's author opted in (reveal_results_
  // immediately) - computed here, using the session_key already resolved
  // above, before the cookie is cleared below. Returns zero rows (null
  // here) when the flag is off - the client falls back to the existing
  // generic "results pending" message in that case. Best-effort, same
  // reasoning as the auto-grade call above - a failure here must never
  // change this function's own success return value.
  let resultPreview: AssessmentResultPreview | null = null;
  const { data: previewData, error: previewError } = await supabase.rpc(
    "get_own_assessment_session_result",
    { p_tenant_id: parsed.data.tenantId, p_session_key: session.sessionKey },
  );
  if (previewError) {
    console.error(
      "get_own_assessment_session_result failed after submit:",
      previewError.message,
    );
  } else {
    const previewRow = Array.isArray(previewData)
      ? previewData[0]
      : previewData;
    if (previewRow) {
      resultPreview = {
        scoreSoFar: Number(previewRow.score_so_far),
        maxPossibleScore: Number(previewRow.max_possible_score),
        fullyGraded: previewRow.fully_graded,
        pendingQuestionCount: previewRow.pending_question_count,
      };
    }
  }

  // Code review fix (000096): previously cleared the session cookie here
  // immediately on submit, which defeated the entry page's own "render the
  // runtime for ANY resolvable status, including submitted" reload/revisit
  // handling (exam/[tenantSlug]/[assessmentId]/page.tsx) - a student who
  // reloaded right after submitting had no cookie left to resolve against
  // and fell through to the bare entry form, looking like they'd been
  // logged out. The cookie's own 6-hour maxAge already bounds its
  // lifetime, and a fresh start/redeem call overwrites it at the same
  // cookie key regardless (e.g. after a granted retake).

  return ok({ status: "submitted", resultPreview }, "Assessment submitted.");
}

// ---------------------------------------------------------------------------
// Staff-facing - access-code issuance
// ---------------------------------------------------------------------------

export type GeneratedAccessCode = {
  studentId: string;
  code: string;
  pin: string;
};

export async function generateAssessmentAccessCodes(
  tenantId: string,
  tenantSlug: string,
  assessmentId: string,
  studentIds: string[],
): Promise<ActionResult<{ codes: GeneratedAccessCode[] }>> {
  const parsed = generateAssessmentAccessCodesSchema.safeParse({
    tenantId,
    tenantSlug,
    assessmentId,
    studentIds,
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "generate_assessment_access_codes",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_assessment_id: parsed.data.assessmentId,
      p_student_ids: parsed.data.studentIds,
    },
  );
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment"),
      error.message,
    );

  const rows = (data ?? []) as {
    student_id: string;
    code: string;
    pin: string;
  }[];

  return ok({
    codes: rows.map((row) => ({
      studentId: row.student_id,
      code: row.code,
      pin: row.pin,
    })),
  });
}

export type AssessmentAccessCodeCandidate = {
  studentId: string;
  firstName: string;
  lastName: string;
  admissionNumber: string | null;
  hasAccount: boolean;
};

// Backs the access-code generation picker (000076) - lists every active
// student within the assessment's own academic scope, account status
// included but never filtered out (an account-holder can still be issued
// a code). Kept inside the examinations domain (resolve_examination_actor
// + has_assessment_scope) rather than reusing the Records module's
// student query - a Teacher with exam-manage rights may hold no
// records.student.read permission at all.
export async function listAssessmentAccessCodeCandidates(
  tenantId: string,
  tenantSlug: string,
  assessmentId: string,
  search?: string,
): Promise<ActionResult<{ candidates: AssessmentAccessCodeCandidate[] }>> {
  const parsed = listAssessmentAccessCodeCandidatesSchema.safeParse({
    tenantId,
    tenantSlug,
    assessmentId,
    search,
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "list_assessment_access_code_candidates",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_assessment_id: parsed.data.assessmentId,
      p_search: parsed.data.search ?? null,
    },
  );
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment"),
      error.message,
    );

  const rows = (data ?? []) as {
    student_id: string;
    first_name: string;
    last_name: string;
    admission_number: string | null;
    has_account: boolean;
  }[];

  return ok({
    candidates: rows.map((row) => ({
      studentId: row.student_id,
      firstName: row.first_name,
      lastName: row.last_name,
      admissionNumber: row.admission_number,
      hasAccount: row.has_account,
    })),
  });
}

// ---------------------------------------------------------------------------
// Staff-facing - ICT support recovery view. Status/timestamps only, never
// assessment_session_answers content (Resolved Decision 9) - satisfies
// AC3's "without granting ICT grading authority" literally.
// ---------------------------------------------------------------------------

export type AssessmentSessionSupportView = {
  id: string;
  assessmentId: string;
  studentId: string;
  studentName: string;
  academicLevelId: string | null;
  academicLevelName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  entryMethod: string;
  status: string;
  startedAt: string | null;
  submittedAt: string | null;
  lastSeenAt: string | null;
  exitedAt: string | null;
  expectedEndsAt: string | null;
  attemptNumber: number;
  supersededAt: string | null;
};

export async function getAssessmentSessionSupportView(
  tenantId: string,
  tenantSlug: string,
  sessionId: string,
): Promise<ActionResult<AssessmentSessionSupportView>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_assessment_session_support_view",
    {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
      p_session_id: sessionId,
    },
  );
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment session"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  if (!row)
    return fail("VALIDATION_FAILED", "Choose a valid assessment session.");

  return ok({
    id: row.id,
    assessmentId: row.assessment_id,
    studentId: row.student_id,
    studentName: row.student_name,
    academicLevelId: row.academic_level_id,
    academicLevelName: row.academic_level_name,
    departmentId: row.department_id,
    departmentName: row.department_name,
    entryMethod: row.entry_method,
    status: row.status,
    startedAt: row.started_at,
    submittedAt: row.submitted_at,
    lastSeenAt: row.last_seen_at,
    exitedAt: row.exited_at,
    expectedEndsAt: row.expected_ends_at,
    attemptNumber: row.attempt_number,
    supersededAt: row.superseded_at,
  });
}

// Browsable counterpart to getAssessmentSessionSupportView - an ICT
// support actor needs to see every session under an assessment to find the
// one they're recovering, not just look one up by an id they'd have no way
// to already know.
export async function listAssessmentSessionsForSupport(
  tenantId: string,
  tenantSlug: string,
  assessmentId: string,
): Promise<ActionResult<{ sessions: AssessmentSessionSupportView[] }>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "list_assessment_sessions_for_support",
    {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
      p_assessment_id: assessmentId,
    },
  );
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment session"),
      error.message,
    );

  const rows = (data ?? []) as {
    id: string;
    assessment_id: string;
    student_id: string;
    student_name: string;
    academic_level_id: string | null;
    academic_level_name: string | null;
    department_id: string | null;
    department_name: string | null;
    entry_method: string;
    status: string;
    started_at: string | null;
    submitted_at: string | null;
    last_seen_at: string | null;
    exited_at: string | null;
    expected_ends_at: string | null;
    attempt_number: number;
    superseded_at: string | null;
  }[];

  return ok({
    sessions: rows.map((row) => ({
      id: row.id,
      assessmentId: row.assessment_id,
      studentId: row.student_id,
      studentName: row.student_name,
      academicLevelId: row.academic_level_id,
      academicLevelName: row.academic_level_name,
      departmentId: row.department_id,
      departmentName: row.department_name,
      entryMethod: row.entry_method,
      status: row.status,
      startedAt: row.started_at,
      submittedAt: row.submitted_at,
      lastSeenAt: row.last_seen_at,
      exitedAt: row.exited_at,
      expectedEndsAt: row.expected_ends_at,
      attemptNumber: row.attempt_number,
      supersededAt: row.superseded_at,
    })),
  });
}

// Code review fix (pairs with expire_stale_assessment_sessions): a session
// that misses the submit grace window had no recovery path at all - every
// future submit_assessment_session call would raise
// EXAMINATION_SESSION_TIME_EXPIRED forever, and the unique
// (tenant_id, assessment_id, student_id) constraint means the student
// could never start a fresh attempt either. Same
// examinations.assessment_session.support gate as the read-only support
// view - a deliberate human override, not exposed to the participant.
export async function forceSubmitAssessmentSession(
  tenantId: string,
  tenantSlug: string,
  sessionId: string,
): Promise<ActionResult<{ id: string; status: string }>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "force_submit_assessment_session",
    {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
      p_session_id: sessionId,
    },
  );
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment session"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id)
    return fail(
      "INTERNAL_ERROR",
      "The assessment session could not be submitted.",
    );

  // Story 7.4: a force-submitted session reaches status = 'submitted'
  // exactly like a normal submit and must be auto-graded the same way.
  // auto_grade_assessment_session_answers is service_role-only (system-
  // triggered), so this needs its own service-role client - the RPC
  // above intentionally used the caller's own authenticated client so
  // force_submit_assessment_session could resolve the ICT actor via
  // resolve_examination_actor. Best-effort, same reasoning as
  // submitAssessmentSession above.
  const serviceRoleSupabase = createServiceRoleSupabaseClient();
  const { error: gradingError } = await serviceRoleSupabase.rpc(
    "auto_grade_assessment_session_answers",
    { p_tenant_id: tenantId, p_session_id: row.id },
  );
  if (gradingError) {
    console.error(
      "auto_grade_assessment_session_answers failed after force-submit:",
      gradingError.message,
    );
  }

  return ok(
    { id: row.id, status: row.status },
    "Assessment session was force-submitted.",
  );
}

// User request: allow a student to retake an assessment even after
// submission - grantable by an HOD/School Admin (examinations.assessment.
// approve) or ICT support (examinations.assessment_session.support), same
// authority tier as force-submit. Only supersedes the old attempt; the
// student's next Start/redeem call creates the fresh attempt on its own
// (see migration 000085's header).
export async function grantAssessmentSessionRetake(
  tenantId: string,
  tenantSlug: string,
  sessionId: string,
): Promise<ActionResult<{ id: string; attemptNumber: number }>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "grant_assessment_session_retake",
    {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
      p_session_id: sessionId,
    },
  );
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment session"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id)
    return fail("INTERNAL_ERROR", "The retake could not be granted.");

  return ok(
    { id: row.id, attemptNumber: row.attempt_number },
    "Retake granted. The student can start a new attempt.",
  );
}
