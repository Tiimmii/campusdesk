import { z } from "zod";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

const expectedUpdatedAtField = z.iso.datetime({
  offset: true,
  error: "Refresh and try again.",
});

const titleField = z
  .string()
  .trim()
  .min(1, "Enter a title.")
  .max(160, "Keep the title under 160 characters.");

const optionalAdmissionPeriodIdField = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === "" ? undefined : value,
  z.uuid("Choose a valid admission period.").optional(),
);

export const createAdmissionsExamPackageSchema = z
  .object({
    ...tenantFields,
    title: titleField,
    admissionPeriodId: optionalAdmissionPeriodIdField,
  })
  .strict();

export const updateAdmissionsExamPackageSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid exam package."),
    expectedUpdatedAt: expectedUpdatedAtField,
    title: titleField,
    admissionPeriodId: optionalAdmissionPeriodIdField,
  })
  .strict();

export const archiveAdmissionsExamPackageSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid exam package."),
    expectedUpdatedAt: expectedUpdatedAtField,
    confirmation: z.literal("confirm-admissions-exam-package-archive"),
  })
  .strict();

export const addAdmissionsExamsToPackageSchema = z
  .object({
    ...tenantFields,
    packageId: z.uuid("Choose a valid exam package."),
    admissionsExamIds: z
      .array(z.uuid("Choose a valid exam."))
      .min(1, "Select at least one exam."),
  })
  .strict();

// No expectedUpdatedAt - admissions_exam_package_items has no updated_at
// column (matches remove_admissions_exam_from_package's own signature,
// which likewise takes no p_expected_updated_at).
export const removeAdmissionsExamFromPackageSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid package item."),
  })
  .strict();
