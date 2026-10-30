import { z } from "zod";

import {
  ADMISSIONS_REQUIREMENT_FIELD_KEY_VALUES,
  ADMISSIONS_REQUIREMENT_KIND_VALUES,
} from "@/features/admissions/constants";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

const admissionPeriodField = {
  admissionPeriodId: z.uuid("Choose a valid admission period."),
};

const labelField = z
  .string()
  .trim()
  .min(2, "Enter a label with at least 2 characters.")
  .max(200, "Keep the label under 200 characters.");

const helperTextField = z
  .preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z
      .string()
      .trim()
      .max(500, "Keep the helper text under 500 characters.")
      .optional(),
  )
  .transform((value) => value ?? null);

// Only coerce the two recognized string forms a hidden <input value={String(bool)}>
// can produce - anything else (missing, malformed) passes through unchanged so
// z.boolean() actually rejects it instead of every unrecognized value silently
// becoming `false`.
const isRequiredField = z.preprocess(
  (value) => {
    if (value === "true" || value === true) return true;
    if (value === "false" || value === false) return false;
    return value;
  },
  z.boolean({ error: "Choose whether this requirement is required." }),
);

// Every non-"field" kind, derived from the single source of truth rather than
// hand-listed - a fourth kind added to the constant is automatically covered.
const NON_FIELD_KIND_VALUES = ADMISSIONS_REQUIREMENT_KIND_VALUES.filter(
  (value) => value !== "field",
) as Exclude<(typeof ADMISSIONS_REQUIREMENT_KIND_VALUES)[number], "field">[];

export const createAdmissionsRequirementSchema = z.discriminatedUnion("kind", [
  z
    .object({
      ...tenantFields,
      ...admissionPeriodField,
      kind: z.literal("field"),
      fieldKey: z.enum(ADMISSIONS_REQUIREMENT_FIELD_KEY_VALUES, {
        error: "Choose a valid field.",
      }),
      isRequired: isRequiredField,
      confirmation: z.literal("confirm-admissions-requirement-create"),
    })
    .strict(),
  z
    .object({
      ...tenantFields,
      ...admissionPeriodField,
      kind: z.enum(NON_FIELD_KIND_VALUES),
      label: labelField,
      helperText: helperTextField,
      isRequired: isRequiredField,
      confirmation: z.literal("confirm-admissions-requirement-create"),
    })
    .strict(),
]);

export const updateAdmissionsRequirementSchema = z
  .object({
    ...tenantFields,
    ...admissionPeriodField,
    id: z.uuid("Choose a valid requirement."),
    label: labelField.optional(),
    helperText: helperTextField,
    isRequired: isRequiredField,
    confirmation: z.literal("confirm-admissions-requirement-update"),
  })
  .strict();

export const archiveAdmissionsRequirementSchema = z
  .object({
    ...tenantFields,
    ...admissionPeriodField,
    id: z.uuid("Choose a valid requirement."),
    confirmation: z.literal("confirm-admissions-requirement-archive"),
  })
  .strict();

export const copyAdmissionsRequirementsSchema = z
  .object({
    ...tenantFields,
    targetAdmissionPeriodId: z.uuid("Choose a valid target admission period."),
    sourceAdmissionPeriodId: z.uuid("Choose a valid source admission period."),
    confirmation: z.literal("confirm-admissions-requirements-copy"),
  })
  .strict()
  .refine(
    (value) => value.targetAdmissionPeriodId !== value.sourceAdmissionPeriodId,
    {
      path: ["sourceAdmissionPeriodId"],
      message: "Choose a different source period.",
    },
  );

export const initializeAdmissionsRequirementsSchema = z
  .object({
    ...tenantFields,
    admissionPeriodId: z.uuid("Choose a valid admission period."),
    sourceAdmissionPeriodId: z
      .preprocess(
        (value) =>
          typeof value === "string" && value.trim() === "" ? undefined : value,
        z.uuid("Choose a valid source admission period.").optional(),
      )
      .transform((value) => value ?? null),
    mode: z.enum(["blank", "copy", "previous", "tenant_default"], {
      error: "Choose how to initialize requirements.",
    }),
    confirmation: z.literal("confirm-admissions-requirements-initialize"),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.mode === "copy" && !value.sourceAdmissionPeriodId) {
      ctx.addIssue({
        code: "custom",
        path: ["sourceAdmissionPeriodId"],
        message: "Choose a source admission period.",
      });
    }
    if (value.sourceAdmissionPeriodId === value.admissionPeriodId) {
      ctx.addIssue({
        code: "custom",
        path: ["sourceAdmissionPeriodId"],
        message: "Choose a different source period.",
      });
    }
  });

export type AdmissionsRequirementKindValue =
  (typeof ADMISSIONS_REQUIREMENT_KIND_VALUES)[number];
