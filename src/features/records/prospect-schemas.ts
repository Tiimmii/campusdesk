import { z } from "zod";

import {
  NON_ARCHIVED_PROSPECT_STATUS_VALUES,
  PROSPECT_ELIGIBILITY_STATUS_VALUES,
} from "@/features/records/prospect-constants";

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

const optionalDateField = z
  .preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.iso.date("Use a valid date (YYYY-MM-DD).").optional(),
  )
  .transform((value) => value ?? null);

const optionalTextField = (maxLength: number, message: string) =>
  z
    .string()
    .trim()
    .max(maxLength, message)
    .optional()
    .transform((value) => value || null);

export const createProspectSchema = z
  .object({
    ...tenantFields,
    firstName: nameField,
    lastName: nameField,
    email: optionalEmailField,
    phone: optionalTextField(30, "Keep the phone number under 30 characters."),
    dateOfBirth: optionalDateField,
  })
  .strict();

export const updateProspectSchema = createProspectSchema.extend({
  id: z.uuid("Choose a valid prospect."),
  status: z.enum(NON_ARCHIVED_PROSPECT_STATUS_VALUES, {
    message: "Choose a supported status.",
  }),
  eligibilityStatus: z.enum(PROSPECT_ELIGIBILITY_STATUS_VALUES, {
    message: "Choose a supported eligibility status.",
  }),
});

export const archiveProspectSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid prospect."),
  })
  .strict();

export const bulkArchiveProspectSchema = z
  .object({
    ...tenantFields,
    ids: z
      .array(z.uuid("Choose valid prospects."))
      .min(1, "Select at least one prospect.")
      .max(100, "Select 100 or fewer records at a time."),
  })
  .strict();

export const deleteProspectSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid prospect."),
  })
  .strict();

export const linkProspectGuardianSchema = z
  .object({
    ...tenantFields,
    prospectId: z.uuid("Choose a valid prospect."),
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

export const unlinkProspectGuardianSchema = z
  .object({
    ...tenantFields,
    linkId: z.uuid("Choose a valid link."),
  })
  .strict();

// Prospect photo (records avatars follow-up) - mirrors
// updateStudentPhotoSchema exactly (schemas.ts): photoPath is nullable
// (null clears the photo); the real path-prefix validation lives
// server-side in update_prospect_photo (000176), this is just basic shape.
export const updateProspectPhotoSchema = z
  .object({
    ...tenantFields,
    prospectId: z.uuid("Choose a valid prospect."),
    photoPath: z.string().max(512).nullable(),
  })
  .strict();

export type CreateProspectInput = z.infer<typeof createProspectSchema>;
export type UpdateProspectInput = z.infer<typeof updateProspectSchema>;
export type ArchiveProspectInput = z.infer<typeof archiveProspectSchema>;
export type DeleteProspectInput = z.infer<typeof deleteProspectSchema>;
export type LinkProspectGuardianInput = z.infer<
  typeof linkProspectGuardianSchema
>;
export type UnlinkProspectGuardianInput = z.infer<
  typeof unlinkProspectGuardianSchema
>;
