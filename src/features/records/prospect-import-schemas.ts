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

export const previewProspectBulkImportSchema = z
  .object({
    ...tenantFields,
    ...fileFields,
  })
  .strict();

export type PreviewProspectBulkImportInput = z.infer<
  typeof previewProspectBulkImportSchema
>;

export const prospectBulkImportJobActionSchema = z
  .object({
    ...tenantFields,
    importId: z.uuid("Choose a valid import job."),
  })
  .strict();

export type ProspectBulkImportJobActionInput = z.infer<
  typeof prospectBulkImportJobActionSchema
>;

const prospectBulkImportRowEditSchema = z
  .object({
    rowNumber: z.number().int().positive(),
    firstName: z.string().max(120, "Keep the first name under 120 characters."),
    lastName: z.string().max(120, "Keep the last name under 120 characters."),
    email: z.string().max(320, "Keep the email under 320 characters."),
    phone: z.string().max(30, "Keep the phone number under 30 characters."),
    dateOfBirth: z.string().max(20, "Keep the date under 20 characters."),
  })
  .strict();

// Bounded to the same 500-row cap parseProspectRows() enforces.
export const bulkImportProspectRowEditSchema = z
  .object({
    ...tenantFields,
    ...fileFields,
    rows: z.array(prospectBulkImportRowEditSchema).max(500),
  })
  .strict();

export type BulkImportProspectRowEditInput = z.infer<
  typeof bulkImportProspectRowEditSchema
>;
