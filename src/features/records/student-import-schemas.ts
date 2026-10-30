import { z } from "zod";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

const fileFields = {
  filePath: z.string().trim().min(1, "Upload a file first."),
  fileName: z
    .string()
    .trim()
    .min(1, "Upload a file first.")
    .max(200, "Keep the file name under 200 characters."),
};

export const previewStudentBulkImportSchema = z
  .object({
    ...tenantFields,
    ...fileFields,
  })
  .strict();

export type PreviewStudentBulkImportInput = z.infer<
  typeof previewStudentBulkImportSchema
>;

export const studentBulkImportJobActionSchema = z
  .object({
    ...tenantFields,
    importId: z.uuid("Choose a valid import job."),
  })
  .strict();

export type StudentBulkImportJobActionInput = z.infer<
  typeof studentBulkImportJobActionSchema
>;

const studentBulkImportRowEditSchema = z
  .object({
    rowNumber: z.number().int().positive(),
    firstName: z.string().max(120, "Keep the first name under 120 characters."),
    lastName: z.string().max(120, "Keep the last name under 120 characters."),
    admissionNumber: z
      .string()
      .max(60, "Keep the admission number under 60 characters."),
    dateOfBirth: z.string().max(20, "Keep the date under 20 characters."),
    gender: z.string().max(30, "Keep the gender field under 30 characters."),
    academicLevelText: z
      .string()
      .max(120, "Keep the academic level under 120 characters."),
    departmentText: z
      .string()
      .max(120, "Keep the department under 120 characters."),
    requestAccount: z.boolean(),
    accountEmail: z.string().max(320, "Keep the email under 320 characters."),
  })
  .strict();

// Bounded to the same 500-row cap parseRows() enforces - a hand-edited
// submission cannot exceed what a real upload could ever have produced.
export const bulkImportRowEditSchema = z
  .object({
    ...tenantFields,
    ...fileFields,
    rows: z.array(studentBulkImportRowEditSchema).max(500),
  })
  .strict();

export type BulkImportRowEditInput = z.infer<typeof bulkImportRowEditSchema>;
