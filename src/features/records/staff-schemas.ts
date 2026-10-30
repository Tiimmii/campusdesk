import { z } from "zod";

import { NON_TERMINATED_STAFF_EMPLOYMENT_STATUS_VALUES } from "@/features/records/staff-constants";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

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

export const createStaffSchema = z
  .object({
    ...tenantFields,
    membershipId: z.uuid("Choose a valid membership."),
    jobTitle: optionalTextField(
      120,
      "Keep the job title under 120 characters.",
    ),
    departmentId: optionalUuidField,
    hireDate: optionalDateField,
  })
  .strict();

export const updateStaffSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid staff record."),
    jobTitle: optionalTextField(
      120,
      "Keep the job title under 120 characters.",
    ),
    departmentId: optionalUuidField,
    hireDate: optionalDateField,
    employmentStatus: z.enum(NON_TERMINATED_STAFF_EMPLOYMENT_STATUS_VALUES, {
      message: "Choose a supported employment status.",
    }),
  })
  .strict();

export const archiveStaffSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid staff record."),
  })
  .strict();

export const bulkArchiveStaffSchema = z
  .object({
    ...tenantFields,
    ids: z
      .array(z.uuid("Choose valid staff records."))
      .min(1, "Select at least one staff record.")
      .max(100, "Select 100 or fewer records at a time."),
  })
  .strict();

export const deleteStaffSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid staff record."),
  })
  .strict();

export const removeUnattachedStaffMembershipSchema = z
  .object({
    ...tenantFields,
    membershipId: z.uuid("Choose a valid membership."),
  })
  .strict();

export const bulkRemoveUnattachedStaffMembershipsSchema = z
  .object({
    ...tenantFields,
    membershipIds: z
      .array(z.uuid("Choose valid memberships."))
      .min(1, "Select at least one staff member.")
      .max(100, "Select 100 or fewer records at a time."),
  })
  .strict();

export const updateMembershipAssignmentSchema = z
  .object({
    ...tenantFields,
    membershipId: z.uuid("Choose a valid membership."),
    roleTemplateId: z.uuid("Choose a valid role."),
    academicLevelIds: z.array(z.uuid()).optional().default([]),
    departmentIds: z.array(z.uuid()).optional().default([]),
  })
  .strict();

export const inviteStaffMemberSchema = z
  .object({
    ...tenantFields,
    email: z.email("Enter a valid email address.").trim().toLowerCase(),
    displayName: z
      .string()
      .trim()
      .min(1, "Enter a display name.")
      .max(160, "Keep the display name under 160 characters."),
    roleTemplateId: z.uuid("Choose a valid role."),
  })
  .strict();

export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;
export type ArchiveStaffInput = z.infer<typeof archiveStaffSchema>;
export type DeleteStaffInput = z.infer<typeof deleteStaffSchema>;
export type UpdateMembershipAssignmentInput = z.infer<
  typeof updateMembershipAssignmentSchema
>;
export type InviteStaffMemberInput = z.infer<typeof inviteStaffMemberSchema>;
