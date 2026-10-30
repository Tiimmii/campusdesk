import { z } from "zod";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

export const listAdmissionsExamSubmissionsForGradingSchema = z
  .object({
    ...tenantFields,
    admissionsExamId: z.uuid("Choose a valid exam."),
  })
  .strict();

export const getAdmissionsExamSessionForGradingSchema = z
  .object({
    ...tenantFields,
    sessionId: z.uuid("Choose a valid exam session."),
  })
  .strict();

// Mirrors examinations/assessment-grading-schemas.ts's
// gradeAssessmentSessionAnswerSchema exactly - score has no upper bound
// here since the RPC validates it against the question's own max_score
// server-side (ADMISSIONS_EXAM_SCORE_OUT_OF_RANGE), and score is validated
// as a non-empty string first, then piped into a coerced number: plain
// z.coerce.number() alone coerces Number("") to 0 in JS, which would let a
// blank/cleared input silently save as a score of 0 instead of failing
// validation.
export const gradeAdmissionsExamSessionAnswerSchema = z
  .object({
    ...tenantFields,
    answerId: z.uuid("Choose a valid answer."),
    score: z
      .string()
      .trim()
      .min(1, "Enter a score.")
      .transform((value) => Number(value))
      .refine(
        (value) => !Number.isNaN(value) && value >= 0,
        "Enter a valid score.",
      ),
    feedback: z.string().trim().max(2000).optional().default(""),
  })
  .strict();
