"use server";

import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { mapAdmissionsExamRpcError } from "@/features/admissions/exam-action-helpers";
import {
  readAdmissionsExamSessionCookie,
  setAdmissionsExamSessionCookie,
} from "@/features/admissions/exam-session-cookie";
import {
  redeemAdmissionsExamAccessCodeSchema,
  recordAdmissionsExamSessionExitSchema,
  saveAdmissionsExamAnswerSchema,
  sendAdmissionsExamSessionHeartbeatSchema,
  submitAdmissionsExamSessionSchema,
} from "@/features/admissions/exam-session-schemas";

// Mirrors examinations/assessment-session-actions.ts's exact mechanism
// (httpOnly session-key cookie read server-side, createServiceRoleSupabase
// Client for every in-session/participant call - the SQL functions
// themselves are the real authorization boundary) against the 000092/000093
// RPCs instead. Deliberately narrower than the student version in one way:
// no entry_method (prospects have exactly one entry path - access code
// only, no login until conversion - so no startAdmissionsExamSession/
// authenticated-entry equivalent exists).

export type AdmissionsExamResultPreview = {
  scoreSoFar: number;
  maxPossibleScore: number;
  fullyGraded: boolean;
  pendingQuestionCount: number;
};

type SessionActionData = {
  status: string;
  resultPreview?: AdmissionsExamResultPreview | null;
};
export type AdmissionsExamSessionActionState = ActionResult<SessionActionData>;

type EntryActionData = { admissionsExamId: string; status: string };
export type AdmissionsExamEntryActionState = ActionResult<EntryActionData>;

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
  admissionsExamId: string,
): Promise<{ ok: true; sessionKey: string } | { ok: false }> {
  const sessionKey = await readAdmissionsExamSessionCookie(admissionsExamId);
  if (!sessionKey) return { ok: false };
  return { ok: true, sessionKey };
}

export type AdmissionsExamSessionQuestion = {
  // Field kept as `assessmentQuestionId` deliberately, not renamed - the
  // live, already-pushed get_admissions_exam_session_state (000092) builds
  // this jsonb key verbatim from the assessment version it was mirrored
  // from, and it cannot be renamed without editing a migration that is
  // off-limits here. save_admissions_exam_answer's own parameter is named
  // p_admissions_exam_question_id - only the RPC's own SQL parameter name
  // differs, the value passed is identical either way.
  assessmentQuestionId: string;
  sequence: number;
  type: "single_choice" | "multiple_choice" | "true_false" | "short_answer";
  prompt: string;
  mediaPath: string | null;
  options: { id: string; text: string; mediaPath?: string }[] | null;
  answer: string | boolean | string[] | null;
};

export type AdmissionsExamSessionState = {
  sessionId: string;
  status: string;
  expectedEndsAt: string | null;
  examTitle: string;
  durationMinutes: number;
  passingScore: number | null;
  questions: AdmissionsExamSessionQuestion[];
};

// Plain (non-useActionState) Server Action, like getAssessmentSessionState -
// called directly from the client for the initial runtime load and for
// periodic timer-resync polling against expected_ends_at.
export async function getAdmissionsExamSessionState(
  tenantId: string,
  admissionsExamId: string,
): Promise<ActionResult<AdmissionsExamSessionState>> {
  const session = await requireSessionKey(admissionsExamId);
  if (!session.ok)
    return fail("FORBIDDEN", "Your assessment session could not be found.");

  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_admissions_exam_session_state",
    { p_tenant_id: tenantId, p_session_key: session.sessionKey },
  );
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam session"),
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
    expectedEndsAt: row.expected_ends_at,
    examTitle: row.exam_title,
    durationMinutes: row.duration_minutes,
    passingScore: row.passing_score,
    questions: (row.questions ?? []) as AdmissionsExamSessionQuestion[],
  });
}

// ---------------------------------------------------------------------------
// Entry - the sole participant path (see file header)
// ---------------------------------------------------------------------------

export async function redeemAdmissionsExamAccessCode(
  _previousState: AdmissionsExamEntryActionState,
  formData: FormData,
): Promise<AdmissionsExamEntryActionState> {
  const parsed = redeemAdmissionsExamAccessCodeSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    code: formValue(formData, "code"),
    pin: formValue(formData, "pin"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase.rpc(
    "redeem_admissions_exam_access_code",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_code: parsed.data.code,
      p_pin: parsed.data.pin,
    },
  );
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam session"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.session_key || !row?.admissions_exam_id)
    return fail("INTERNAL_ERROR", "The access code could not be redeemed.");

  await setAdmissionsExamSessionCookie(row.admissions_exam_id, row.session_key);

  return ok(
    { admissionsExamId: row.admissions_exam_id, status: row.status },
    "Access code redeemed.",
  );
}

// ---------------------------------------------------------------------------
// In-session - all via the service-role client, session_key read
// server-side from the httpOnly cookie, never trusted from client-supplied
// form state. Mirrors assessment-session-actions.ts's in-session block
// exactly.
// ---------------------------------------------------------------------------

export async function saveAdmissionsExamAnswer(
  _previousState: AdmissionsExamSessionActionState,
  formData: FormData,
): Promise<AdmissionsExamSessionActionState> {
  const admissionsExamId = formValue(formData, "admissionsExamId");
  const questionType = formValue(formData, "questionType");
  const parsed = saveAdmissionsExamAnswerSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    admissionsExamQuestionId: formValue(formData, "assessmentQuestionId"),
    questionType,
    answer: (() => {
      const raw = formValue(formData, "answer");
      if (raw === "" || raw === null) return null;
      if (typeof raw !== "string") return null;
      // multiple_choice submits its selected option ids as a JSON array.
      if (questionType === "multiple_choice") {
        try {
          const value: unknown = JSON.parse(raw);
          return Array.isArray(value) ? value : null;
        } catch {
          return null;
        }
      }
      // Only coerce "true"/"false" to a boolean for an actual true_false
      // question - a short_answer question whose legitimate text answer is
      // literally "true" or "false" must not be silently stored as a JSON
      // boolean instead of the string the prospect typed.
      if (questionType === "true_false") {
        if (raw === "true") return true;
        if (raw === "false") return false;
      }
      return raw;
    })(),
  });
  if (!parsed.success || typeof admissionsExamId !== "string")
    return validationFailure(
      parsed.success ? {} : parsed.error.flatten().fieldErrors,
    );

  const session = await requireSessionKey(admissionsExamId);
  if (!session.ok)
    return fail("FORBIDDEN", "Your assessment session could not be found.");

  const supabase = createServiceRoleSupabaseClient();
  const { error } = await supabase.rpc("save_admissions_exam_answer", {
    p_tenant_id: parsed.data.tenantId,
    p_session_key: session.sessionKey,
    p_admissions_exam_question_id: parsed.data.admissionsExamQuestionId,
    p_answer: parsed.data.answer,
  });
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam session"),
      error.message,
    );

  return ok({ status: "in_progress" });
}

export async function sendAdmissionsExamSessionHeartbeat(
  _previousState: AdmissionsExamSessionActionState,
  formData: FormData,
): Promise<AdmissionsExamSessionActionState> {
  const admissionsExamId = formValue(formData, "admissionsExamId");
  const parsed = sendAdmissionsExamSessionHeartbeatSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
  });
  if (!parsed.success || typeof admissionsExamId !== "string")
    return validationFailure(
      parsed.success ? {} : parsed.error.flatten().fieldErrors,
    );

  const session = await requireSessionKey(admissionsExamId);
  if (!session.ok)
    return fail("FORBIDDEN", "Your assessment session could not be found.");

  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase.rpc(
    "send_admissions_exam_session_heartbeat",
    { p_tenant_id: parsed.data.tenantId, p_session_key: session.sessionKey },
  );
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam session"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  return ok({ status: row?.status ?? "in_progress" });
}

// Mirrors recordAssessmentSessionExit - marks exited_at the moment a
// prospect confirms "Exit without submitting", purely informational (never
// affects session status/eligibility).
export async function recordAdmissionsExamSessionExit(
  _previousState: AdmissionsExamSessionActionState,
  formData: FormData,
): Promise<AdmissionsExamSessionActionState> {
  const admissionsExamId = formValue(formData, "admissionsExamId");
  const parsed = recordAdmissionsExamSessionExitSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
  });
  if (!parsed.success || typeof admissionsExamId !== "string")
    return validationFailure(
      parsed.success ? {} : parsed.error.flatten().fieldErrors,
    );

  const session = await requireSessionKey(admissionsExamId);
  if (!session.ok)
    return fail("FORBIDDEN", "Your assessment session could not be found.");

  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase.rpc(
    "record_admissions_exam_session_exit",
    { p_tenant_id: parsed.data.tenantId, p_session_key: session.sessionKey },
  );
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam session"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  return ok({ status: row?.status ?? "in_progress" });
}

export async function submitAdmissionsExamSession(
  _previousState: AdmissionsExamSessionActionState,
  formData: FormData,
): Promise<AdmissionsExamSessionActionState> {
  const admissionsExamId = formValue(formData, "admissionsExamId");
  const parsed = submitAdmissionsExamSessionSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    confirmation: formValue(formData, "confirmation") ?? undefined,
  });
  if (!parsed.success || typeof admissionsExamId !== "string")
    return validationFailure(
      parsed.success ? {} : parsed.error.flatten().fieldErrors,
    );

  const session = await requireSessionKey(admissionsExamId);
  if (!session.ok)
    return fail("FORBIDDEN", "Your assessment session could not be found.");

  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase.rpc("submit_admissions_exam_session", {
    p_tenant_id: parsed.data.tenantId,
    p_session_key: session.sessionKey,
  });
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam session"),
      error.message,
    );

  // Best-effort auto-grade of objective questions right after a successful
  // submit, mirrors submitAssessmentSession exactly - the prospect's
  // submission already succeeded regardless of whether this follow-up call
  // does, so a failure here must never change this function's own return
  // value.
  const submittedRow = Array.isArray(data) ? data[0] : data;
  if (submittedRow?.id) {
    const { error: gradingError } = await supabase.rpc(
      "auto_grade_admissions_exam_session_answers",
      { p_tenant_id: parsed.data.tenantId, p_session_id: submittedRow.id },
    );
    if (gradingError) {
      console.error(
        "auto_grade_admissions_exam_session_answers failed after submit:",
        gradingError.message,
      );
    }
  }

  // User request: show a result preview right on the confirmation screen
  // when the exam's author opted in (reveal_results_immediately) - mirrors
  // submitAssessmentSession's identical addition exactly (000096). Computed
  // here, using the session_key already resolved above. Returns zero rows
  // (null here) when the flag is off - the client falls back to the
  // existing generic "results pending" message. Best-effort, same reasoning
  // as the auto-grade call above.
  let resultPreview: AdmissionsExamResultPreview | null = null;
  const { data: previewData, error: previewError } = await supabase.rpc(
    "get_own_admissions_exam_session_result",
    { p_tenant_id: parsed.data.tenantId, p_session_key: session.sessionKey },
  );
  if (previewError) {
    console.error(
      "get_own_admissions_exam_session_result failed after submit:",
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

  // Deliberately NOT clearing the session cookie here anymore (code review
  // fix - see 000096's migration header). The entry page
  // (admissions-exam/[tenantSlug]/[examId]/page.tsx) already renders the
  // runtime's "submitted" confirmation for ANY reload/revisit as long as a
  // cookie resolves to a valid session; clearing it immediately on submit
  // defeated that entirely - a reload right after submitting fell through
  // to the bare access-code entry form, which looked exactly like being
  // logged out. The cookie's own 6-hour maxAge (see exam-session-cookie.ts)
  // already bounds how long this can live, and redeeming a fresh access
  // code (e.g. after a granted retake) overwrites it at the same cookie
  // key regardless.
  return ok({ status: "submitted", resultPreview }, "Assessment submitted.");
}
