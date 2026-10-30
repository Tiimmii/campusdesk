import { z } from "zod";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

export const startAssessmentSessionSchema = z
  .object({
    ...tenantFields,
    assessmentId: z.uuid("Choose a valid assessment."),
  })
  .strict();

// No sessionKey field - it never comes from the client. The redemption
// form only ever supplies code + PIN; the session_key the RPC returns is
// stored server-side in an httpOnly cookie by the Server Action itself
// (assessment-session-cookie.ts), never round-tripped through form state.
// No assessmentId field (000074): a code is unique per-tenant, and its row
// already carries assessment_id, so redeem_assessment_access_code derives
// the assessment from the code alone and returns it - the caller (the
// tenant landing page, or the per-assessment entry page) doesn't need to
// already know which assessment a code belongs to.
// code/pin get explicit server-side .max() bounds (code review fix - only
// client-side HTML maxLength existed before, trivially bypassed by
// calling the Server Action directly) matching the fixed 8-char code /
// 6-digit PIN shape generate_assessment_access_codes actually produces.
export const redeemAssessmentAccessCodeSchema = z
  .object({
    ...tenantFields,
    code: z
      .string()
      .trim()
      .toUpperCase()
      .min(1, "Enter the access code.")
      .max(8, "Enter a valid access code."),
    pin: z
      .string()
      .trim()
      .min(1, "Enter the PIN.")
      .max(6, "Enter a valid PIN."),
  })
  .strict();

// answer is intentionally loose (string | boolean | null) rather than a
// discriminated union keyed on question type - save_assessment_answer
// stores it as jsonb without shape validation at the DB layer either
// (Story 7.4 interprets it against correct_answer at grading time, not
// this story). Precise per-type shape enforcement belongs there, not here.
// The text branch gets an explicit .max() bound (code review fix - no
// server-side bound existed before, only client-side HTML maxLength).
// questionType (code review fix) tells the action how to interpret a
// literal "true"/"false" string answer - a short_answer question whose
// legitimate text answer IS "true" or "false" must not be silently
// coerced into a JSON boolean.
export const saveAssessmentAnswerSchema = z
  .object({
    ...tenantFields,
    assessmentQuestionId: z.uuid("Choose a valid question."),
    questionType: z.enum([
      "single_choice",
      "multiple_choice",
      "true_false",
      "short_answer",
    ]),
    answer: z.union([
      z.string().max(5000),
      z.boolean(),
      z.array(z.string().max(200)).max(6),
      z.null(),
    ]),
  })
  .strict();

export const sendAssessmentSessionHeartbeatSchema = z
  .object({
    ...tenantFields,
  })
  .strict();

export const recordAssessmentSessionExitSchema = z
  .object({
    ...tenantFields,
  })
  .strict();

// confirmation is a client-side UX gate only (the manual Submit button's
// dialog requires it, matching this codebase's archive/delete confirmation
// convention) - NOT server-enforced, because auto-submit-on-timeout calls
// this exact same action with no user interaction at all to gate (Resolved
// Decision 14: exactly one way a session becomes submitted, not two
// diverging code paths with different validation).
export const submitAssessmentSessionSchema = z
  .object({
    ...tenantFields,
    confirmation: z.string().optional(),
  })
  .strict();

// 000076 - studentIds is the explicit staff-driven selection from the new
// picker; the RPC no longer auto-selects every eligible account-less
// student on its own.
export const generateAssessmentAccessCodesSchema = z
  .object({
    ...tenantFields,
    assessmentId: z.uuid("Choose a valid assessment."),
    studentIds: z.array(z.uuid()).min(1, "Select at least one student."),
  })
  .strict();

export const listAssessmentAccessCodeCandidatesSchema = z
  .object({
    ...tenantFields,
    assessmentId: z.uuid("Choose a valid assessment."),
    search: z.string().trim().max(200).optional(),
  })
  .strict();
