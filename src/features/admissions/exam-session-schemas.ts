import { z } from "zod";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

// No sessionKey field - it never comes from the client. The redemption
// form only supplies code + PIN; the session_key the RPC returns is stored
// server-side in an httpOnly cookie (exam-session-cookie.ts), never
// round-tripped through form state. No admissionsExamId field - a code is
// unique per tenant and its row already carries admissions_exam_id, so
// redeem_admissions_exam_access_code derives the exam from the code alone
// and returns it. code/pin get explicit server-side .max() bounds matching
// the fixed 8-char code / 6-digit PIN shape assign_admissions_exam_package
// actually produces - mirrors redeemAssessmentAccessCodeSchema exactly.
export const redeemAdmissionsExamAccessCodeSchema = z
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

// answer is intentionally loose, mirroring saveAssessmentAnswerSchema
// exactly - save_admissions_exam_answer stores it as jsonb without shape
// validation at the DB layer either. questionType tells the action how to
// interpret a literal "true"/"false" string answer so a short_answer
// question whose legitimate text answer IS "true"/"false" is never
// silently coerced into a JSON boolean.
export const saveAdmissionsExamAnswerSchema = z
  .object({
    ...tenantFields,
    admissionsExamQuestionId: z.uuid("Choose a valid question."),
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

export const sendAdmissionsExamSessionHeartbeatSchema = z
  .object({
    ...tenantFields,
  })
  .strict();

export const recordAdmissionsExamSessionExitSchema = z
  .object({
    ...tenantFields,
  })
  .strict();

// confirmation is a client-side UX gate only, never server-enforced -
// auto-submit-on-timeout calls this exact same action with no user
// interaction to gate, mirrors submitAssessmentSessionSchema exactly.
export const submitAdmissionsExamSessionSchema = z
  .object({
    ...tenantFields,
    confirmation: z.string().optional(),
  })
  .strict();
