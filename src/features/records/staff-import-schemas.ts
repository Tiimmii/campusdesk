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

// Validates the just-uploaded Storage path/name before it is downloaded and
// parsed for the preview dialog - the actual row content and the 500-row
// cap are validated independently, row by row, inside parseRows() itself.
export const previewStaffBulkImportSchema = z
  .object({
    ...tenantFields,
    ...fileFields,
  })
  .strict();

export type PreviewStaffBulkImportInput = z.infer<
  typeof previewStaffBulkImportSchema
>;

export const staffBulkImportJobActionSchema = z
  .object({
    ...tenantFields,
    importId: z.uuid("Choose a valid import job."),
  })
  .strict();

export type StaffBulkImportJobActionInput = z.infer<
  typeof staffBulkImportJobActionSchema
>;

const staffBulkImportRowEditSchema = z
  .object({
    rowNumber: z.number().int().positive(),
    email: z.string().max(320, "Keep the email under 320 characters."),
    displayName: z
      .string()
      .max(200, "Keep the display name under 200 characters."),
    roleText: z.string().max(120, "Keep the role under 120 characters."),
  })
  .strict();

// Bounded to the same 500-row cap parseRows() enforces - a hand-edited
// submission cannot exceed what a real upload could ever have produced.
export const bulkImportRowEditSchema = z
  .object({
    ...tenantFields,
    ...fileFields,
    rows: z.array(staffBulkImportRowEditSchema).max(500),
  })
  .strict();

export type BulkImportRowEditInput = z.infer<typeof bulkImportRowEditSchema>;
