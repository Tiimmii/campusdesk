import { z } from "zod";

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
  .min(1, "Enter a name.")
  .max(120, "Keep the name under 120 characters.");

const descriptionField = z
  .string()
  .trim()
  .max(2000)
  .optional()
  .transform((value) => value || undefined);

const expectedUpdatedAtField = z.iso.datetime({
  offset: true,
  error: "Refresh and try again.",
});

// fee_categories and payment_categories are byte-identical catalogs (name +
// description + status), so their Server Action schemas are built from one
// factory keyed by `kind` rather than duplicating four near-identical schema
// blocks per entity — the UI layer mirrors this with a single generic
// category manager component instead of eight near-identical dialogs.
export type FinanceCategoryKind = "fee" | "payment";

export function createCategorySchema() {
  return z
    .object({
      ...tenantFields,
      name: nameField,
      description: descriptionField,
    })
    .strict();
}

export function updateCategorySchema(kind: FinanceCategoryKind) {
  return z
    .object({
      ...tenantFields,
      id: z.uuid("Choose a valid category."),
      expectedUpdatedAt: expectedUpdatedAtField,
      name: nameField,
      description: descriptionField,
      confirmation: z.literal(`confirm-${kind}-category-update`),
    })
    .strict();
}

export function archiveCategorySchema(kind: FinanceCategoryKind) {
  return z
    .object({
      ...tenantFields,
      id: z.uuid("Choose a valid category."),
      expectedUpdatedAt: expectedUpdatedAtField,
      confirmation: z.literal(`confirm-${kind}-category-archive`),
    })
    .strict();
}

export function deleteCategorySchema(kind: FinanceCategoryKind) {
  return z
    .object({
      ...tenantFields,
      id: z.uuid("Choose a valid category."),
      expectedUpdatedAt: expectedUpdatedAtField,
      confirmation: z.literal(`confirm-${kind}-category-delete`),
    })
    .strict();
}

const optionalUuid = z
  .preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.uuid().optional(),
  )
  .transform((value) => value ?? null);

const amountField = z.coerce
  .number({ error: "Enter a valid amount." })
  .positive("Amount must be greater than zero.");

export const createFeeStructureSchema = z
  .object({
    ...tenantFields,
    feeCategoryId: z.uuid("Choose a fee category."),
    name: nameField,
    amount: amountField,
    academicSessionId: optionalUuid,
    academicTermId: optionalUuid,
    academicLevelId: optionalUuid,
    departmentId: optionalUuid,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.academicTermId && !value.academicSessionId) {
      ctx.addIssue({
        code: "custom",
        path: ["academicTermId"],
        message: "Choose the academic session for this term.",
      });
    }
  });

export const updateFeeStructureSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid fee structure."),
    expectedUpdatedAt: expectedUpdatedAtField,
    feeCategoryId: z.uuid("Choose a fee category."),
    name: nameField,
    amount: amountField,
    academicSessionId: optionalUuid,
    academicTermId: optionalUuid,
    academicLevelId: optionalUuid,
    departmentId: optionalUuid,
    confirmation: z.literal("confirm-fee-structure-update"),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.academicTermId && !value.academicSessionId) {
      ctx.addIssue({
        code: "custom",
        path: ["academicTermId"],
        message: "Choose the academic session for this term.",
      });
    }
  });

export const archiveFeeStructureSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid fee structure."),
    expectedUpdatedAt: expectedUpdatedAtField,
    confirmation: z.literal("confirm-fee-structure-archive"),
  })
  .strict();

export const deleteFeeStructureSchema = z
  .object({
    ...tenantFields,
    id: z.uuid("Choose a valid fee structure."),
    expectedUpdatedAt: expectedUpdatedAtField,
    confirmation: z.literal("confirm-fee-structure-delete"),
  })
  .strict();

// Story 11.4: a School Administrator types a comma-separated percentage
// list (e.g. "60,40") - this schema's own wire format stays a string, even
// though the UI that produces it (fee-category-payment-plans.tsx) no longer
// asks a School Administrator to type that string by hand. Live feedback:
// a raw comma-separated text field was a real error trap (typos, totals
// that don't sum to 100, no feedback until after Save) - the UI now builds
// this string from a proper per-installment number-input list instead.
// Parsed and validated (each part a finite number > 0, the whole set
// summing to exactly 100) client-side for immediate feedback -
// set_fee_category_payment_plan re-validates the same rules server-side
// regardless, which remains the actual authority.
// MAX_INSTALLMENTS mirrors the same bound enforced server-side (000148's
// code-review fix) - an unbounded array would otherwise be walked on every
// single balance read for that category. Exported so the row-builder UI
// caps "Add installment" at the same limit instead of only discovering it
// at submit time.
export const MAX_INSTALLMENTS = 12;

export const setFeeCategoryPaymentPlanSchema = z
  .object({
    ...tenantFields,
    feeCategoryId: z.uuid("Choose a valid fee category."),
    installmentPercentages: z
      .string()
      .trim()
      .min(1, "Enter percentages, e.g. 60,40."),
  })
  .strict()
  .transform((value, ctx) => {
    // Code review fix: the previous version silently dropped blank segments
    // (`.filter((part) => part.length > 0)`) - "60,,40" parsed as a valid
    // [60, 40], masking what was very likely a typo. Now every raw
    // comma-separated segment must itself be non-empty.
    const rawParts = value.installmentPercentages
      .split(",")
      .map((part) => part.trim());

    if (rawParts.some((part) => part.length === 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["installmentPercentages"],
        message: "Remove any empty entries between the commas.",
      });
      return z.NEVER;
    }

    if (rawParts.length > MAX_INSTALLMENTS) {
      ctx.addIssue({
        code: "custom",
        path: ["installmentPercentages"],
        message: `Enter at most ${MAX_INSTALLMENTS} installments.`,
      });
      return z.NEVER;
    }

    const percentages = rawParts.map(Number);
    if (percentages.some((n) => !Number.isFinite(n) || n <= 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["installmentPercentages"],
        message:
          "Enter percentages greater than zero, separated by commas (e.g. 60,40).",
      });
      return z.NEVER;
    }

    const sum =
      Math.round(percentages.reduce((total, n) => total + n, 0) * 100) / 100;
    if (sum !== 100) {
      ctx.addIssue({
        code: "custom",
        path: ["installmentPercentages"],
        message: "Percentages must add up to 100.",
      });
      return z.NEVER;
    }

    return { ...value, installmentPercentages: percentages };
  });
