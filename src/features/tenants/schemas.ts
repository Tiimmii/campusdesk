import { z } from "zod";

import { institutionTypeValues } from "@/features/tenants/institution-profile-options";

export const tenantModuleActivationSchema = z
  .object({
    tenantId: z.uuid("Choose a valid school."),
    tenantSlug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid school route."),
    moduleSlug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(
        /^[a-z0-9]+(?:_[a-z0-9]+)*$|^[a-z0-9]+(?:-[a-z0-9]+)*$/,
        "Choose a valid module.",
      ),
    enabled: z
      .enum(["true", "false"], {
        message: "Choose whether the module should be enabled or disabled.",
      })
      .transform((value) => value === "true"),
    confirmation: z.literal("confirm-module-change", {
      message: "Confirm the module activation change.",
    }),
  })
  .strict();

export type TenantModuleActivationInput = z.infer<
  typeof tenantModuleActivationSchema
>;

// Story 11.7: platform-wide (no tenantId) - Platform sets one credit price for
// the whole platform, not per school.
export const setBroadcastCreditPricingSchema = z
  .object({
    // Upper bound matches the RPC's own guard (review fix) - catches a
    // data-entry typo (an extra zero) before it ever reaches a real Paystack
    // checkout, mirroring creditsAmount's own 1,000,000 ceiling on the
    // purchase side.
    pricePerCreditNaira: z.coerce
      .number({ error: "Enter a valid price." })
      .positive("Price must be greater than zero.")
      .max(1_000_000, "Enter a realistic price per credit."),
  })
  .strict();

export const grantBroadcastCreditsSchema = z
  .object({
    tenantId: z.uuid("Choose a valid school."),
    tenantSlug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid school route."),
    idempotencyKey: z.uuid(),
    // Code-review fix: whole-number, capped - matches the DB constraint
    // (broadcast_credit_ledger_grant_amount_bounded, 000137) and the form's
    // own step="1" intent, which nothing previously enforced.
    amount: z.coerce
      .number({ error: "Enter a valid amount." })
      .int("Enter a whole number of credits.")
      .positive("Amount must be greater than zero.")
      .max(1_000_000, "Amount must be 1,000,000 credits or fewer."),
    note: z
      .string()
      .trim()
      .max(500, "Keep the note under 500 characters.")
      .optional()
      .transform((value) => value || undefined),
  })
  .strict();

export type GrantBroadcastCreditsInput = z.infer<
  typeof grantBroadcastCreditsSchema
>;

// Live feedback: granting was the only way to change a school's balance -
// correcting an over-grant meant "grant a negative amount," which the
// schema/DB both rejected and which is bad UX anyway. This schema takes a
// target BALANCE instead of a signed amount - the RPC computes the delta,
// the operator never types a negative number.
export const setBroadcastCreditBalanceSchema = z
  .object({
    tenantId: z.uuid("Choose a valid school."),
    tenantSlug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid school route."),
    idempotencyKey: z.uuid(),
    newBalance: z.coerce
      .number({ error: "Enter a valid balance." })
      .int("Enter a whole number of credits.")
      .min(0, "Balance cannot be negative.")
      .max(1_000_000, "Balance must be 1,000,000 credits or fewer."),
    note: z
      .string()
      .trim()
      .max(500, "Keep the note under 500 characters.")
      .optional()
      .transform((value) => value || undefined),
  })
  .strict();

export type SetBroadcastCreditBalanceInput = z.infer<
  typeof setBroadcastCreditBalanceSchema
>;

// tenantSlug is not sent to the RPC (set_payment_commission_settings only
// needs tenant_id to identify the target row unambiguously) - kept here
// only for the Server Action's own revalidatePath call, matching every
// other schema in this file's tenantId+tenantSlug shape for consistency.
export const setPaymentCommissionSettingsSchema = z
  .object({
    tenantId: z.uuid("Choose a valid school."),
    tenantSlug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid school route."),
    idempotencyKey: z.uuid(),
    // Code review fix: bare z.coerce.number() lets a blank/cleared field
    // through as a passing 0 (Number("") === 0 in JS) since 0 is itself a
    // legitimate value for these fields (unlike amountField's .positive()
    // elsewhere in this codebase, which already excludes 0) - reject an
    // empty string before coercing, so "left blank" fails validation
    // instead of silently becoming "explicitly set to 0".
    commissionPercentage: z
      .string()
      .trim()
      .min(1, "Enter a percentage.")
      .transform(Number)
      .pipe(
        z
          .number({ error: "Enter a valid percentage." })
          .min(0, "Commission cannot be negative.")
          .max(100, "Commission cannot exceed 100%."),
      ),
    serviceFeePercentage: z
      .string()
      .trim()
      .min(1, "Enter a percentage.")
      .transform(Number)
      .pipe(
        z
          .number({ error: "Enter a valid percentage." })
          .min(0, "Service fee cannot be negative.")
          .max(100, "Service fee cannot exceed 100%."),
      ),
    serviceFeeCapAmount: z
      .string()
      .trim()
      .min(1, "Enter an amount.")
      .transform(Number)
      .pipe(
        z
          .number({ error: "Enter a valid amount." })
          .min(0, "Service fee cap cannot be negative."),
      ),
  })
  .strict();

export type SetPaymentCommissionSettingsInput = z.infer<
  typeof setPaymentCommissionSettingsSchema
>;

export const tenantStatusUpdateSchema = z
  .object({
    tenantId: z.uuid("Choose a valid school."),
    tenantSlug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid school route."),
    nextStatus: z.enum(["active", "suspended"], {
      message: "Choose a valid school status.",
    }),
    reason: z.string().trim().max(500, "Keep the reason under 500 characters."),
    confirmation: z.literal("confirm-tenant-status-change", {
      message: "Confirm the school status change.",
    }),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.nextStatus === "suspended" && value.reason.length < 8) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "Enter a suspension reason with at least 8 characters.",
      });
    }
  });

export type TenantStatusUpdateInput = z.infer<typeof tenantStatusUpdateSchema>;

export const tenantSubscriptionStatusUpdateSchema = z
  .object({
    tenantId: z.uuid("Choose a valid school."),
    tenantSlug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid school route."),
    nextSubscriptionStatus: z.enum(
      ["trial", "active", "past_due", "suspended", "cancelled"],
      { message: "Choose a valid subscription status." },
    ),
    reason: z.string().trim().max(500, "Keep the reason under 500 characters."),
    confirmation: z.literal("confirm-tenant-subscription-status-change", {
      message: "Confirm the subscription status change.",
    }),
  })
  .strict();

export type TenantSubscriptionStatusUpdateInput = z.infer<
  typeof tenantSubscriptionStatusUpdateSchema
>;

export const institutionProfileSchema = z
  .object({
    tenantId: z.uuid("Choose a valid school."),
    tenantSlug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid school route."),
    displayName: z
      .string()
      .trim()
      .min(2, "Enter a school display name.")
      .max(160, "Keep the display name under 160 characters."),
    legalName: z
      .string()
      .trim()
      .max(200, "Keep the legal name under 200 characters.")
      .optional()
      .transform((value) => value || null),
    institutionTypes: z
      .array(z.enum(institutionTypeValues))
      .min(1, "Choose at least one institution type."),
    primaryInstitutionType: z.enum(institutionTypeValues, {
      message: "Choose a supported primary institution type.",
    }),
    countryCode: z
      .preprocess(
        (value) =>
          typeof value === "string" && value.trim() === "" ? undefined : value,
        z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z]{2}$/, "Use a two-letter country code.")
          .optional(),
      )
      .transform((value) => value ?? null),
    timeZone: z
      .string()
      .trim()
      .min(3, "Enter a time zone.")
      .max(64, "Keep the time zone under 64 characters.")
      .regex(
        /^UTC$|^[A-Za-z]+(?:[_-][A-Za-z]+)?\/[A-Za-z0-9_+.-]+(?:\/[A-Za-z0-9_+.-]+)?$/,
        "Use an IANA-style time zone such as Africa/Lagos or UTC.",
      ),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.institutionTypes.includes(value.primaryInstitutionType)) {
      ctx.addIssue({
        code: "custom",
        path: ["primaryInstitutionType"],
        message: "Primary institution type must be one of the selected types.",
      });
    }
  });

export type InstitutionProfileInput = z.infer<typeof institutionProfileSchema>;

const accountRequirementValues = ["required", "optional", "disabled"] as const;

export const accountExpectationsSchema = z
  .object({
    tenantId: z.uuid("Choose a valid school."),
    tenantSlug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid school route."),
    parentAccountRequirement: z.enum(accountRequirementValues, {
      message: "Choose a supported parent account requirement.",
    }),
    studentAccountRequirement: z.enum(accountRequirementValues, {
      message: "Choose a supported student account requirement.",
    }),
    confirmation: z.literal("confirm-account-expectations-change", {
      message: "Confirm the account expectations change.",
    }),
  })
  .strict();

export type AccountExpectationsInput = z.infer<
  typeof accountExpectationsSchema
>;
