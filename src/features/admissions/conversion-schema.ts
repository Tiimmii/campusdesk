import { z } from "zod";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => value || null);
const optionalUuid = z
  .preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.uuid().optional(),
  )
  .transform((value) => value ?? null);
const optionalEmail = z
  .preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.email().max(320).optional(),
  )
  .transform((value) => value?.toLowerCase() ?? null);

export const convertProspectSchema = z
  .object({
    tenantId: z.uuid(),
    tenantSlug: z.string().trim().min(1),
    prospectId: z.uuid(),
    expectedUpdatedAt: z.string().datetime({ offset: true }),
    admissionNumber: optionalText(60),
    gender: optionalText(30),
    academicLevelId: z.uuid("Choose a class or academic level."),
    departmentId: optionalUuid,
    requestAccount: z.stringbool().default(false),
    accountEmail: optionalEmail,
    confirmation: z.literal("confirm-prospect-conversion"),
  })
  .strict();

export type ConvertProspectInput = z.infer<typeof convertProspectSchema>;
