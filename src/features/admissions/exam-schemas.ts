import { z } from "zod";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

const expectedUpdatedAtField = z.iso.datetime({
  offset: true,
  error: "Refresh and try again.",
});

// Only "draft"/"scheduled" are ever accepted as input - "active"/
// "completed"/"archived" are system-driven transitions the RPC layer
// controls, mirroring ASSESSMENT_STATUSES' exact same restriction.
export const ADMISSIONS_EXAM_STATUSES = ["draft", "scheduled"] as const;
export type AdmissionsExamFormStatus =
  (typeof ADMISSIONS_EXAM_STATUSES)[number];

const titleField = z
  .string()
  .trim()
  .min(1, "Enter a title.")
  .max(120, "Keep the title under 120 characters.");

const durationMinutesField = z.coerce
  .number({ error: "Enter a valid duration." })
  .int("Duration must be a whole number of minutes.")
  .positive("Duration must be greater than zero.");

const passingScoreField = z
  .preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.coerce
      .number({ error: "Enter a valid passing score." })
      .min(0, "Passing score cannot be negative.")
      .optional(),
  )
  .transform((value) => value ?? undefined);

const optionalDateTimeField = z
  .preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.iso
      .datetime({ offset: true, error: "Choose a valid date and time." })
      .optional(),
  )
  .transform((value) => value ?? undefined);

// Native HTML checkboxes submit "on" when checked and are absent from
// FormData entirely when unchecked, mirroring examination-schemas.ts's
// checkboxField exactly.
const checkboxField = z.preprocess((value) => value === "on", z.boolean());

const questionPickCountField = z
  .preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.coerce
      .number({ error: "Enter a valid number of questions." })
      .int("Must be a whole number.")
      .positive("Must be greater than zero.")
      .optional(),
  )
  .transform((value) => value ?? undefined);

// No subjectId/academicLevelId/departmentId - admissions_exams carries no
// scope fields (prospects have no current academic placement to scope
// against), unlike assessmentFieldsBase.
const admissionsExamFieldsBase = {
  ...tenantFields,
  title: titleField,
  durationMinutes: durationMinutesField,
  status: z.enum(ADMISSIONS_EXAM_STATUSES, { error: "Choose a valid status." }),
  scheduledOpensAt: optionalDateTimeField,
  scheduledClosesAt: optionalDateTimeField,
  passingScore: passingScoreField,
  randomizeQuestions: checkboxField,
  randomizeOptions: checkboxField,
  questionPickCount: questionPickCountField,
  enableProctoring: checkboxField,
  revealResultsImmediately: checkboxField,
};

function checkAdmissionsExamSchedule(
  value: {
    status: AdmissionsExamFormStatus;
    scheduledOpensAt?: string;
    scheduledClosesAt?: string;
  },
  ctx: z.RefinementCtx,
) {
  if (
    value.status === "scheduled" &&
    (!value.scheduledOpensAt || !value.scheduledClosesAt)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["scheduledOpensAt"],
      message: "A scheduled exam needs both an opens and closes date.",
    });
  }
  if (
    value.scheduledOpensAt &&
    value.scheduledClosesAt &&
    new Date(value.scheduledOpensAt).getTime() >
      new Date(value.scheduledClosesAt).getTime()
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["scheduledClosesAt"],
      message: "The closing date must be on or after the opening date.",
    });
  }
}

export const createAdmissionsExamSchema = z
  .object(admissionsExamFieldsBase)
  .strict()
  .superRefine(checkAdmissionsExamSchedule);

export const updateAdmissionsExamSchema = z
  .object({
    ...admissionsExamFieldsBase,
    id: z.uuid("Choose a valid exam."),
    expectedUpdatedAt: expectedUpdatedAtField,
  })
  .strict()
  .superRefine(checkAdmissionsExamSchedule);

export const archiveAdmissionsExamSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid exam."),
    expectedUpdatedAt: expectedUpdatedAtField,
    confirmation: z.literal("confirm-admissions-exam-archive"),
  })
  .strict();

// Required, not optional - mirrors assessmentQuestionPointsOverrideField:
// every admissions_exam_questions row must carry its own explicit point
// value rather than silently falling back to the question's own default.
const admissionsExamQuestionPointsOverrideField = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === "" ? undefined : value,
  z.coerce
    .number({ error: "Enter the points this question is worth." })
    .positive("Points must be greater than zero."),
);

// Batch-only - the exam question picker (a Sheet, not a dedicated page)
// always attaches through add_admissions_exam_questions in one call, and
// there is no single-question-add RPC to mirror addAssessmentQuestionSchema
// against.
export const addAdmissionsExamQuestionsSchema = z
  .object({
    ...tenantFields,
    admissionsExamId: z.uuid("Choose a valid exam."),
    questions: z
      .array(
        z.object({
          questionId: z.uuid("Choose a valid question."),
          pointsOverride: admissionsExamQuestionPointsOverrideField,
        }),
      )
      .min(1, "Select at least one question."),
  })
  .strict();

export const removeAdmissionsExamQuestionSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid exam question."),
    expectedUpdatedAt: expectedUpdatedAtField,
  })
  .strict();
