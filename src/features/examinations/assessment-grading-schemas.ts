import { z } from "zod";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

// score has no upper bound here - the RPC validates it against the
// question's own max_score server-side (that value isn't known to the
// schema layer). feedback gets an explicit .max() bound from the start -
// Story 7.3's original schema had no server-side bound on its free-text
// field, a gap its own code review had to fix; not repeating it here.
// score is validated as a non-empty string FIRST, then piped into a
// coerced number (code review fix) - z.coerce.number() alone coerces
// Number("") to 0 in JS, so a blank/cleared input previously saved
// silently as a score of 0 instead of failing validation.
export const gradeAssessmentSessionAnswerSchema = z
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
