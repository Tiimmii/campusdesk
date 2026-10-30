import { z } from "zod";

import { ADMISSION_PERIOD_STATUS_VALUES } from "@/features/admissions/period-constants";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

export const titleField = z
  .string()
  .trim()
  .min(2, "Enter a title with at least 2 characters.")
  .max(120, "Keep the title under 120 characters.");

export const slugField = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "Enter a slug with at least 2 characters.")
  .max(80, "Keep the slug under 80 characters.")
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "Use lower-case letters, numbers, and single hyphens only.",
  );

const statusField = z.enum(ADMISSION_PERIOD_STATUS_VALUES, {
  error: "Choose a valid lifecycle status.",
});

const dateTimeField = z
  .preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.iso
      .datetime({ offset: true, error: "Enter a valid date and time." })
      .optional(),
  )
  .transform((value) => value ?? null);

function validateDateWindow<
  T extends { opensAt: string | null; closesAt: string | null },
>(value: T, ctx: z.RefinementCtx) {
  if (
    value.opensAt &&
    value.closesAt &&
    new Date(value.opensAt).getTime() > new Date(value.closesAt).getTime()
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["closesAt"],
      message: "Closing date must be after the opening date.",
    });
  }
}

export const createAdmissionPeriodSchema = z
  .object({
    ...tenantFields,
    title: titleField,
    slug: slugField,
    status: statusField.exclude(["archived"]),
    opensAt: dateTimeField,
    closesAt: dateTimeField,
    confirmation: z.literal("confirm-admission-period-create"),
  })
  .strict()
  .superRefine(validateDateWindow);

export const updateAdmissionPeriodSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid admission period."),
    expectedUpdatedAt: z.iso.datetime({
      offset: true,
      error: "Refresh and try again.",
    }),
    title: titleField,
    slug: slugField,
    status: statusField.exclude(["archived"]),
    opensAt: dateTimeField,
    closesAt: dateTimeField,
    confirmation: z.literal("confirm-admission-period-update"),
  })
  .strict()
  .superRefine(validateDateWindow);

export const archiveAdmissionPeriodSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid admission period."),
    expectedUpdatedAt: z.iso.datetime({
      offset: true,
      error: "Refresh and try again.",
    }),
    confirmation: z.literal("confirm-admission-period-archive"),
  })
  .strict();

export const deleteAdmissionPeriodSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid admission period."),
    expectedUpdatedAt: z.iso.datetime({
      offset: true,
      error: "Refresh and try again.",
    }),
    confirmation: z.literal("confirm-admission-period-delete"),
    // Required only when the period has related records; the Server Action
    // re-checks impact server-side and independently decides whether this
    // must be non-empty and match the period's title — a client-supplied
    // "impact was zero" signal is never trusted on its own.
    confirmationTitle: z
      .string()
      .trim()
      .max(120)
      .optional()
      .transform((value) => value || null),
  })
  .strict();

export type CreateAdmissionPeriodInput = z.infer<
  typeof createAdmissionPeriodSchema
>;
export type UpdateAdmissionPeriodInput = z.infer<
  typeof updateAdmissionPeriodSchema
>;
