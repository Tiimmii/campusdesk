import { z } from "zod";

import { NON_ARCHIVED_STUDENT_STATUS_VALUES } from "@/features/records/constants";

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

const optionalDateField = z
  .preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.iso.date("Use a valid date (YYYY-MM-DD).").optional(),
  )
  .transform((value) => value ?? null);

const optionalUuidField = z
  .preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.uuid("Choose a valid record.").optional(),
  )
  .transform((value) => value ?? null);

const optionalTextField = (maxLength: number, message: string) =>
  z
    .string()
    .trim()
    .max(maxLength, message)
    .optional()
    .transform((value) => value || null);

const optionalEmailField = z
  .preprocess(
    (value) => (value === null ? undefined : value),
    z
      .string()
      .trim()
      .toLowerCase()
      .max(320, "Keep the email address under 320 characters.")
      .optional(),
  )
  .transform((value) => value || null);

export const createStudentSchema = z
  .object({
    ...tenantFields,
    firstName: nameField,
    lastName: nameField,
    admissionNumber: optionalTextField(
      60,
      "Keep the admission number under 60 characters.",
    ),
    dateOfBirth: optionalDateField,
    gender: optionalTextField(30, "Keep the gender field under 30 characters."),
    academicLevelId: optionalUuidField,
    departmentId: optionalUuidField,
    requestAccount: z
      .preprocess(
        (value) => (value === null ? undefined : value),
        z.stringbool().optional(),
      )
      .default(false),
    accountEmail: optionalEmailField,
  })
  .strict();

export const updateStudentSchema = createStudentSchema.extend({
  id: z.uuid("Choose a valid student."),
  status: z.enum(NON_ARCHIVED_STUDENT_STATUS_VALUES, {
    message: "Choose a supported status.",
  }),
});

export const archiveStudentSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid student."),
  })
  .strict();

export const bulkArchiveStudentSchema = z
  .object({
    ...tenantFields,
    ids: z
      .array(z.uuid("Choose valid students."))
      .min(1, "Select at least one student.")
      .max(100, "Select 100 or fewer records at a time."),
  })
  .strict();

export const deleteStudentSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid student."),
  })
  .strict();

// S17-2 (Story 13.2) - QR code issuance/rotation and bulk ID card printing.
export const issueOrRotateStudentQrTokenSchema = z
  .object({
    ...tenantFields,
    studentId: z.uuid("Choose a valid student."),
    forceRotate: z.boolean(),
  })
  .strict();

export const bulkGenerateIdCardsSchema = z
  .object({
    ...tenantFields,
    studentIds: z
      .array(z.uuid("Choose valid students."))
      .min(1, "Select at least one student.")
      .max(100, "Select 100 or fewer records at a time."),
  })
  .strict();

// Student photos (ID card follow-up) - photoPath is nullable (null clears
// the photo); the real path-prefix validation lives server-side in
// update_student_photo (000170), this is just basic shape.
export const updateStudentPhotoSchema = z
  .object({
    ...tenantFields,
    studentId: z.uuid("Choose a valid student."),
    photoPath: z.string().max(512).nullable(),
  })
  .strict();

export type CreateStudentInput = z.infer<typeof createStudentSchema>;
export type UpdateStudentInput = z.infer<typeof updateStudentSchema>;
export type DeleteStudentInput = z.infer<typeof deleteStudentSchema>;
export type ArchiveStudentInput = z.infer<typeof archiveStudentSchema>;
