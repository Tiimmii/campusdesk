import { z } from "zod";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

// Both bounds are optional (Scope Decision #6 - leaving both empty exports
// the full history) - an empty date input's value is "", not undefined,
// which must be treated as "not set" rather than a validation failure.
const optionalDateField = z
  .union([z.literal(""), z.iso.date({ error: "Choose a valid date." })])
  .optional()
  .transform((value) => (value ? value : undefined));

export const exportTenantPaymentLedgerSchema = z
  .object({
    ...tenantFields,
    startDate: optionalDateField,
    endDate: optionalDateField,
  })
  .strict()
  .refine(
    (value) =>
      !value.startDate || !value.endDate || value.startDate <= value.endDate,
    {
      // Code review fix: a reversed range previously just returned zero
      // rows, indistinguishable from a genuinely empty (but valid) range -
      // reject it outright instead, matching the codebase's own preference
      // for explicit rejection over a silently-confusing empty result.
      error: "Start date must be on or before end date.",
      path: ["endDate"],
    },
  );
