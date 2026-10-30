import { z } from "zod";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

// Arbitrary top-up, not a fixed package (Scope Decision #1) - a School
// Administrator types how many credits they want; the server computes the
// total from the current price, never trusted from the client.
export const initiateBroadcastCreditPurchaseSchema = z
  .object({
    ...tenantFields,
    creditsAmount: z.coerce
      .number({ error: "Enter a valid number of credits." })
      .int("Enter a whole number of credits.")
      .positive("Enter a number of credits greater than zero.")
      .max(1_000_000, "Amount must be 1,000,000 credits or fewer."),
  })
  .strict();

export const checkBroadcastCreditPurchaseStatusSchema = z
  .object({
    transactionId: z.uuid("Choose a valid transaction."),
  })
  .strict();
