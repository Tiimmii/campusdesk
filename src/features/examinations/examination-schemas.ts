import { z } from "zod";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

const nameField = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(120, "Keep the name under 120 characters.");

const descriptionField = z
  .string()
  .trim()
  .max(2000)
  .optional()
  .transform((value) => value || undefined);

const optionalUuid = z
  .preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.uuid().optional(),
  )
  .transform((value) => value ?? null);

const expectedUpdatedAtField = z.iso.datetime({
  offset: true,
  error: "Refresh and try again.",
});

export const createQuestionBankSchema = z
  .object({
    ...tenantFields,
    name: nameField,
    description: descriptionField,
    subjectId: z.uuid("Choose a subject."),
    academicLevelId: optionalUuid,
    departmentId: optionalUuid,
  })
  .strict();

export const updateQuestionBankSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid question bank."),
    expectedUpdatedAt: expectedUpdatedAtField,
    name: nameField,
    description: descriptionField,
    subjectId: z.uuid("Choose a subject."),
    academicLevelId: optionalUuid,
    departmentId: optionalUuid,
  })
  .strict();

export const archiveQuestionBankSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid question bank."),
    expectedUpdatedAt: expectedUpdatedAtField,
    confirmation: z.literal("confirm-question-bank-archive"),
  })
  .strict();

export const deleteQuestionBankSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid question bank."),
    expectedUpdatedAt: expectedUpdatedAtField,
    confirmation: z.literal("confirm-question-bank-delete"),
  })
  .strict();

export const QUESTION_TYPES = [
  "single_choice",
  "multiple_choice",
  "true_false",
  "short_answer",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const QUESTION_DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type QuestionDifficulty = (typeof QUESTION_DIFFICULTIES)[number];

const questionOptionSchema = z.object({
  id: z.string().trim().min(1),
  text: z.string().trim().min(1, "Enter option text.").max(500),
  mediaPath: z.string().trim().max(2000).optional(),
});

const optionsField = z
  .array(questionOptionSchema)
  .min(2, "Add at least two options.")
  .max(6, "A question can have at most 6 options.")
  .refine(
    (options) =>
      new Set(options.map((option) => option.id)).size === options.length,
    "Options must have unique ids.",
  );

// type-conditional shape matches the DB RPC's own conditional validation
// (Resolved Decision 9) — single_choice/multiple_choice both need >=2
// options; single_choice's correctAnswer is one option id, multiple_choice's
// is an array of >=2 option ids (all-or-nothing scoring); true_false needs
// a boolean correctAnswer and no options; short_answer needs neither
// (always manually graded).
const questionFieldsBase = {
  ...tenantFields,
  questionBankId: z.uuid("Choose a valid question bank."),
  prompt: z
    .string()
    .trim()
    .min(1, "Enter the question prompt.")
    .max(4000, "Keep the prompt under 4000 characters."),
  mediaPath: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .transform((value) => value || undefined),
  points: z.coerce
    .number({ error: "Enter a valid point value." })
    .positive("Points must be greater than zero.")
    .default(1),
  difficulty: z.enum(QUESTION_DIFFICULTIES).default("medium"),
};

export const createQuestionSchema = z.discriminatedUnion("type", [
  z
    .object({
      ...questionFieldsBase,
      type: z.literal("single_choice"),
      options: optionsField,
      correctAnswer: z.string().trim().min(1, "Choose the correct option."),
    })
    .strict()
    .superRefine((value, ctx) => {
      if (!value.options.some((option) => option.id === value.correctAnswer)) {
        ctx.addIssue({
          code: "custom",
          path: ["correctAnswer"],
          message: "The correct answer must match one of the options.",
        });
      }
    }),
  z
    .object({
      ...questionFieldsBase,
      type: z.literal("multiple_choice"),
      options: optionsField,
      correctAnswer: z
        .array(z.string().trim().min(1))
        .min(2, "Choose at least two correct options."),
    })
    .strict()
    .superRefine((value, ctx) => {
      const optionIds = new Set(value.options.map((option) => option.id));
      if (!value.correctAnswer.every((id) => optionIds.has(id))) {
        ctx.addIssue({
          code: "custom",
          path: ["correctAnswer"],
          message: "Every correct answer must match one of the options.",
        });
      }
      if (new Set(value.correctAnswer).size !== value.correctAnswer.length) {
        ctx.addIssue({
          code: "custom",
          path: ["correctAnswer"],
          message: "Correct answers must be unique.",
        });
      }
    }),
  z
    .object({
      ...questionFieldsBase,
      type: z.literal("true_false"),
      correctAnswer: z.boolean(),
    })
    .strict(),
  z
    .object({
      ...questionFieldsBase,
      type: z.literal("short_answer"),
    })
    .strict(),
]);

export const updateQuestionSchema = z.discriminatedUnion("type", [
  z
    .object({
      ...questionFieldsBase,
      id: z.uuid("Choose a valid question."),
      expectedUpdatedAt: expectedUpdatedAtField,
      type: z.literal("single_choice"),
      options: optionsField,
      correctAnswer: z.string().trim().min(1, "Choose the correct option."),
    })
    .strict()
    .superRefine((value, ctx) => {
      if (!value.options.some((option) => option.id === value.correctAnswer)) {
        ctx.addIssue({
          code: "custom",
          path: ["correctAnswer"],
          message: "The correct answer must match one of the options.",
        });
      }
    }),
  z
    .object({
      ...questionFieldsBase,
      id: z.uuid("Choose a valid question."),
      expectedUpdatedAt: expectedUpdatedAtField,
      type: z.literal("multiple_choice"),
      options: optionsField,
      correctAnswer: z
        .array(z.string().trim().min(1))
        .min(2, "Choose at least two correct options."),
    })
    .strict()
    .superRefine((value, ctx) => {
      const optionIds = new Set(value.options.map((option) => option.id));
      if (!value.correctAnswer.every((id) => optionIds.has(id))) {
        ctx.addIssue({
          code: "custom",
          path: ["correctAnswer"],
          message: "Every correct answer must match one of the options.",
        });
      }
      if (new Set(value.correctAnswer).size !== value.correctAnswer.length) {
        ctx.addIssue({
          code: "custom",
          path: ["correctAnswer"],
          message: "Correct answers must be unique.",
        });
      }
    }),
  z
    .object({
      ...questionFieldsBase,
      id: z.uuid("Choose a valid question."),
      expectedUpdatedAt: expectedUpdatedAtField,
      type: z.literal("true_false"),
      correctAnswer: z.boolean(),
    })
    .strict(),
  z
    .object({
      ...questionFieldsBase,
      id: z.uuid("Choose a valid question."),
      expectedUpdatedAt: expectedUpdatedAtField,
      type: z.literal("short_answer"),
    })
    .strict(),
]);

export const archiveQuestionSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid question."),
    expectedUpdatedAt: expectedUpdatedAtField,
    confirmation: z.literal("confirm-question-archive"),
  })
  .strict();

export const deleteQuestionSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid question."),
    expectedUpdatedAt: expectedUpdatedAtField,
    confirmation: z.literal("confirm-question-delete"),
  })
  .strict();

// ---------------------------------------------------------------------------
// Assessments (Story 7.2)
// ---------------------------------------------------------------------------

export const ASSESSMENT_STATUSES = ["draft", "scheduled"] as const;
export type AssessmentStatus = (typeof ASSESSMENT_STATUSES)[number];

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
// FormData entirely when unchecked - there is no existing real
// feature-toggle checkbox in this codebase to mirror (only
// z.literal("on") required-confirmation gates), so this establishes the
// pattern fresh: absent/anything-else -> false, "on" -> true.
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

const assessmentFieldsBase = {
  ...tenantFields,
  title: titleField,
  subjectId: z.uuid("Choose a subject."),
  academicLevelId: optionalUuid,
  departmentId: optionalUuid,
  durationMinutes: durationMinutesField,
  status: z.enum(ASSESSMENT_STATUSES, { error: "Choose a valid status." }),
  scheduledOpensAt: optionalDateTimeField,
  scheduledClosesAt: optionalDateTimeField,
  passingScore: passingScoreField,
  randomizeQuestions: checkboxField,
  randomizeOptions: checkboxField,
  questionPickCount: questionPickCountField,
  enableProctoring: checkboxField,
  revealResultsImmediately: checkboxField,
  // Live feedback: forces this assessment out of a logged-in student's own
  // "open assessments" dashboard list and blocks starting it via the
  // authenticated path server-side (start_assessment_session itself
  // rejects it, not just this list) - it can only be sat via a staff-
  // issued access code + PIN, e.g. for an ICT-lab-controlled sitting.
  accessCodeOnly: checkboxField,
};

function checkAssessmentSchedule(
  value: {
    status: AssessmentStatus;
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
      message: "A scheduled assessment needs both an opens and closes date.",
    });
  }
  if (
    value.scheduledOpensAt &&
    value.scheduledClosesAt &&
    // Code review follow-up: compare as actual instants, not ISO strings -
    // z.iso.datetime({ offset: true }) permits any valid UTC offset, and
    // two differently-offset (but both valid) timestamps don't necessarily
    // sort correctly under plain string comparison.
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

export const createAssessmentSchema = z
  .object(assessmentFieldsBase)
  .strict()
  .superRefine(checkAssessmentSchedule);

export const updateAssessmentSchema = z
  .object({
    ...assessmentFieldsBase,
    id: z.uuid("Choose a valid assessment."),
    expectedUpdatedAt: expectedUpdatedAtField,
  })
  .strict()
  .superRefine(checkAssessmentSchedule);

export const archiveAssessmentSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid assessment."),
    expectedUpdatedAt: expectedUpdatedAtField,
    confirmation: z.literal("confirm-assessment-archive"),
  })
  .strict();

export const deleteAssessmentSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid assessment."),
    expectedUpdatedAt: expectedUpdatedAtField,
    confirmation: z.literal("confirm-assessment-delete"),
  })
  .strict();

// No confirmation literal - submitting for review is a low-stakes, easily
// reversible action (the HOD can send it back), mirroring remove_
// assessment_question's "no confirmation ceremony" precedent rather than
// archive/delete's typed-confirmation pattern.
export const submitAssessmentForReviewSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid assessment."),
    expectedUpdatedAt: expectedUpdatedAtField,
  })
  .strict();

export const REVIEW_DECISIONS = ["approved", "changes_requested"] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export const reviewAssessmentSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid assessment."),
    expectedUpdatedAt: expectedUpdatedAtField,
    decision: z.enum(REVIEW_DECISIONS, { error: "Choose a valid decision." }),
    notes: z
      .string()
      .trim()
      .max(2000)
      .optional()
      .transform((value) => value || undefined),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.decision === "changes_requested" && !value.notes) {
      ctx.addIssue({
        code: "custom",
        path: ["notes"],
        message: "Explain what needs to change.",
      });
    }
  });

const assessmentQuestionSequenceField = z.coerce
  .number({ error: "Enter a valid position." })
  .int("Position must be a whole number.")
  .positive("Position must be greater than zero.");

// Required, not optional - a question's own points always defaults to 1
// internally now, so every assessment_questions row must carry its own
// explicit, real point value rather than silently falling back to that
// meaningless default.
const assessmentQuestionPointsOverrideField = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === "" ? undefined : value,
  z.coerce
    .number({ error: "Enter the points this question is worth." })
    .positive("Points must be greater than zero."),
);

export const addAssessmentQuestionSchema = z
  .object({
    ...tenantFields,
    assessmentId: z.uuid("Choose a valid assessment."),
    questionId: z.uuid("Choose a valid question."),
    sequence: assessmentQuestionSequenceField,
    pointsOverride: assessmentQuestionPointsOverrideField,
  })
  .strict();

// Batch variant for the question-picker page - sequence is assigned
// server-side (add_assessment_questions computes max+1 per item under the
// assessment row's own lock), so it's deliberately absent here, unlike the
// single-add schema above.
export const addAssessmentQuestionsSchema = z
  .object({
    ...tenantFields,
    assessmentId: z.uuid("Choose a valid assessment."),
    questions: z
      .array(
        z.object({
          questionId: z.uuid("Choose a valid question."),
          pointsOverride: assessmentQuestionPointsOverrideField,
        }),
      )
      .min(1, "Select at least one question."),
  })
  .strict();

export const updateAssessmentQuestionSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid assessment question."),
    expectedUpdatedAt: expectedUpdatedAtField,
    sequence: assessmentQuestionSequenceField,
    pointsOverride: assessmentQuestionPointsOverrideField,
  })
  .strict();

export const removeAssessmentQuestionSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid assessment question."),
    expectedUpdatedAt: expectedUpdatedAtField,
  })
  .strict();
