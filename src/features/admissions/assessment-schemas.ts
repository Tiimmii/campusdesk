import { z } from "zod";

const optionalUuid = z.union([z.literal(""), z.uuid()]).optional();
const optionalNumber = (positive = false) =>
  z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    (positive ? z.coerce.number().positive() : z.coerce.number().nonnegative())
      .finite()
      .optional(),
  );
const optionalDateTime = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === "" ? undefined : value,
  z.string().datetime({ offset: true }).optional(),
);

export const saveAssessmentSchema = z
  .object({
    tenantId: z.uuid(),
    tenantSlug: z.string().trim().min(1),
    id: optionalUuid,
    expectedUpdatedAt: optionalDateTime,
    prospectId: z.uuid(),
    title: z.string().trim().min(1).max(160),
    scheduledAt: optionalDateTime,
    status: z.enum(["scheduled", "completed"]),
    score: optionalNumber(),
    maximumScore: optionalNumber(true),
    outcomeReference: z.string().trim().max(500).optional(),
    notes: z.string().trim().max(2000).optional(),
    academicSessionId: optionalUuid,
    academicTermId: optionalUuid,
    academicLevelId: optionalUuid,
  })
  .superRefine((value, context) => {
    if (value.id && !value.expectedUpdatedAt)
      context.addIssue({
        code: "custom",
        path: ["expectedUpdatedAt"],
        message: "Refresh this assessment before editing it.",
      });
    if (value.academicTermId && !value.academicSessionId)
      context.addIssue({
        code: "custom",
        path: ["academicTermId"],
        message: "Choose the academic session for this term.",
      });
    if (
      value.status === "completed" &&
      typeof value.score !== "number" &&
      !value.outcomeReference
    )
      context.addIssue({
        code: "custom",
        path: ["outcomeReference"],
        message: "Completed assessments need a score or outcome reference.",
      });
    if (
      typeof value.score === "number" &&
      typeof value.maximumScore === "number" &&
      value.score > value.maximumScore
    )
      context.addIssue({
        code: "custom",
        path: ["score"],
        message: "Score cannot exceed the maximum score.",
      });
  });
