import { z } from "zod";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

// Nigerian NUBAN account numbers are exactly 10 digits (Scope Decision #4 -
// this story assumes Nigeria/NGN throughout).
const accountNumberField = z
  .string()
  .trim()
  .regex(/^\d{10}$/, "Enter a valid 10-digit account number.");

const bankCodeField = z.string().trim().min(1, "Choose a bank.");

export const resolvePaymentSubaccountAccountSchema = z
  .object({
    ...tenantFields,
    settlementBankCode: bankCodeField,
    accountNumber: accountNumberField,
  })
  .strict();

// settlementBankName is deliberately NOT accepted here - code review fix:
// trusting a client-submitted display name with no server-side cross-check
// against settlementBankCode let a tampered request persist an arbitrary
// bank name paired with a valid code. submitPaymentSubaccount re-derives it
// server-side from the trusted bank list instead (see payment-subaccount-
// actions.ts) - the account only ever displays what the tenant's own
// Paystack integration actually reported for that code.
export const submitPaymentSubaccountSchema = z
  .object({
    ...tenantFields,
    businessName: z
      .string()
      .trim()
      .min(1, "Enter your school's registered business name.")
      .max(160, "Keep the business name under 160 characters."),
    settlementBankCode: bankCodeField,
    accountNumber: accountNumberField,
    idempotencyKey: z.uuid(),
  })
  .strict();
