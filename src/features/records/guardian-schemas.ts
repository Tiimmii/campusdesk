import { z } from "zod";

import { NON_ARCHIVED_GUARDIAN_STATUS_VALUES } from "@/features/records/guardian-constants";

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
  .min(1, "This field is required.")
  .max(120, "Keep the name under 120 characters.");

const optionalEmailField = z
  .preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.email("Use a valid email address.").optional(),
  )
  .transform((value) => value ?? null);

const optionalTextField = (maxLength: number, message: string) =>
  z
    .string()
    .trim()
    .max(maxLength, message)
    .optional()
    .transform((value) => value || null);

// requestAccount reuses the guardian's own `email` field for the account
// login (unlike students, which have no contact-email concept at all and
// need a separate accountEmail field) - guardians.email is nullable, so the
// "request account" checkbox must stay disabled/rejected client- and
// server-side whenever no email is on file (Resolved Decision 4).
const requestAccountField = z
  .preprocess((value) => value === "on" || value === "true", z.boolean())
  .default(false);

export const createGuardianSchema = z
  .object({
    ...tenantFields,
    firstName: nameField,
    lastName: nameField,
    email: optionalEmailField,
    phone: optionalTextField(30, "Keep the phone number under 30 characters."),
    requestAccount: requestAccountField,
  })
  .strict();

export const updateGuardianSchema = createGuardianSchema.extend({
  id: z.uuid("Choose a valid guardian."),
  status: z.enum(NON_ARCHIVED_GUARDIAN_STATUS_VALUES, {
    message: "Choose a supported status.",
  }),
});

export const archiveGuardianSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid guardian."),
  })
  .strict();

export const bulkArchiveGuardianSchema = z
  .object({
    ...tenantFields,
    ids: z
      .array(z.uuid("Choose valid guardians."))
      .min(1, "Select at least one guardian.")
      .max(100, "Select 100 or fewer records at a time."),
  })
  .strict();

export const bulkCreateGuardianAccountsSchema = z
  .object({
    ...tenantFields,
    ids: z
      .array(z.uuid("Choose valid guardians."))
      .min(1, "Select at least one guardian.")
      .max(100, "Select 100 or fewer records at a time."),
  })
  .strict();

export const deleteGuardianSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid guardian."),
  })
  .strict();

export const linkStudentGuardianSchema = z
  .object({
    ...tenantFields,
    studentId: z.uuid("Choose a valid student."),
    guardianId: z.uuid("Choose a valid guardian."),
    relationshipLabel: z
      .string()
      .trim()
      .min(1, "Describe the relationship (e.g. Mother, Father, Guardian).")
      .max(60, "Keep the relationship label under 60 characters."),
    isPrimaryContact: z
      .preprocess((value) => value === "on" || value === "true", z.boolean())
      .default(false),
  })
  .strict();

export const unlinkStudentGuardianSchema = z
  .object({
    ...tenantFields,
    linkId: z.uuid("Choose a valid link."),
  })
  .strict();

export const possibleGuardianMatchQuerySchema = z
  .object({
    ...tenantFields,
    firstName: z.string().trim().max(120).optional().default(""),
    lastName: z.string().trim().max(120).optional().default(""),
    email: optionalEmailField,
    phone: optionalTextField(30, "Keep the phone number under 30 characters."),
  })
  .strict();

export type CreateGuardianInput = z.infer<typeof createGuardianSchema>;
export type UpdateGuardianInput = z.infer<typeof updateGuardianSchema>;
export type ArchiveGuardianInput = z.infer<typeof archiveGuardianSchema>;
export type DeleteGuardianInput = z.infer<typeof deleteGuardianSchema>;
export type BulkCreateGuardianAccountsInput = z.infer<
  typeof bulkCreateGuardianAccountsSchema
>;
export type LinkStudentGuardianInput = z.infer<
  typeof linkStudentGuardianSchema
>;
export type UnlinkStudentGuardianInput = z.infer<
  typeof unlinkStudentGuardianSchema
>;
export type PossibleGuardianMatchQueryInput = z.infer<
  typeof possibleGuardianMatchQuerySchema
>;
