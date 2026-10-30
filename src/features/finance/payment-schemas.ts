import { z } from "zod";

// Small field definitions duplicated from finance-schemas.ts rather than
// imported — those are module-private there, and this codebase's convention
// (see finance-schemas.ts's own comment on CategoryManager) is to duplicate
// small per-file field snippets rather than force cross-file sharing.
const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

const amountField = z.coerce
  .number({ error: "Enter a valid amount." })
  .positive("Amount must be greater than zero.");

// Defense in depth mirroring the RPC's own `payment_date <= current_date`
// check — not the authoritative check (the RPC is). Compares against
// tomorrow's UTC date, not today's: this runs server-side in the Server
// Action, which has no way to know the submitting user's local timezone,
// and a strict "today" comparison would falsely reject a legitimate
// same-day submission from anyone east of UTC during their early-morning
// hours (server-UTC-today is still "yesterday" for them). A one-day buffer
// still catches genuine date-entry mistakes (next month/year) without ever
// rejecting a real "today" submission from any timezone.
function tomorrowUtcIso() {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return tomorrow.toISOString().slice(0, 10);
}

const paymentDateField = z.iso
  .date({ error: "Choose a valid date." })
  .refine((value) => value <= tomorrowUtcIso(), {
    error: "The payment date can't be in the future.",
  });

const optionalNoteField = z
  .string()
  .trim()
  .max(2000)
  .optional()
  .transform((value) => value || undefined);

const optionalReferenceField = z
  .string()
  .trim()
  .max(200)
  .optional()
  .transform((value) => value || undefined);

export const recordPaymentSchema = z
  .object({
    ...tenantFields,
    studentId: z.uuid("Choose a valid student."),
    paymentCategoryId: z.uuid("Choose a payment category."),
    amount: amountField,
    paymentDate: paymentDateField,
    reference: optionalReferenceField,
    note: optionalNoteField,
    idempotencyKey: z.uuid(),
  })
  .strict();

// A correction's adjustment amount may be negative (a reversal/refund) or
// positive (an under-recorded original) but never zero — unlike
// amountField, which requires a strictly positive amount for a new
// payment.
const adjustmentAmountField = z.coerce
  .number({ error: "Enter a valid amount." })
  .refine((value) => value !== 0, {
    error: "Enter a non-zero adjustment amount.",
  });

const reasonField = z
  .string()
  .trim()
  .min(1, "Enter a reason for this correction.")
  .max(500, "Keep the reason under 500 characters.");

export const correctPaymentSchema = z
  .object({
    ...tenantFields,
    paymentId: z.uuid("Choose a valid payment."),
    adjustmentAmount: adjustmentAmountField,
    reason: reasonField,
    idempotencyKey: z.uuid(),
  })
  .strict();

// Story 11.5: unlike correctPaymentSchema's signed adjustmentAmount, a
// refund's amount is always a positive "how much are you giving back"
// figure - the RPC negates it internally. Reuses amountField (the same
// strictly-positive shape recordPaymentSchema already uses), not
// adjustmentAmountField.
export const refundPaymentSchema = z
  .object({
    ...tenantFields,
    paymentId: z.uuid("Choose a valid payment."),
    refundAmount: amountField,
    reason: reasonField,
    idempotencyKey: z.uuid(),
  })
  .strict();
