import { z } from "zod";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

// Story 11.4 (redesigned): the payer never supplies an amount at all - they
// choose which outstanding fee category to pay (one "Pay [Category]" button
// per category, no amount input anywhere), and the server computes the
// next installment amount itself from that category's own due/paid figures
// and its configured (or default pay-in-full) installment plan.
export const initiateOnlinePaymentSchema = z
  .object({
    ...tenantFields,
    studentId: z.uuid("Choose a valid student."),
    feeCategoryId: z.uuid("Choose a valid fee category."),
    // Live feedback (2026-09-03): opt-in escape hatch from the installment
    // default - pay the category's full remaining balance in one go
    // instead of just the next scheduled installment. Defaults false so
    // every existing caller is unaffected.
    payInFull: z.boolean().optional().default(false),
  })
  .strict();

export const checkOnlinePaymentStatusSchema = z
  .object({
    transactionId: z.uuid("Choose a valid transaction."),
  })
  .strict();
