import { z } from "zod";

export const PUBLIC_MODULE_OPTIONS = [
  { value: "records", label: "Student records" },
  { value: "admissions", label: "Admissions pipeline" },
  { value: "finance", label: "Finance tracking" },
  { value: "examinations", label: "Examination engine" },
  { value: "dashboards", label: "Dashboards and reporting" },
  { value: "hostel", label: "Hostel" },
  { value: "transport", label: "Transport" },
  { value: "library", label: "Library" },
] as const;

export const SCHOOL_TYPE_OPTIONS = [
  "Primary",
  "Secondary",
  "Primary and secondary",
  "Tertiary",
  "Admissions center",
  "Multi-campus group",
] as const;

const moduleValues = PUBLIC_MODULE_OPTIONS.map((option) => option.value) as [
  string,
  ...string[],
];

const schoolTypeValues = [...SCHOOL_TYPE_OPTIONS] as [string, ...string[]];

export const requestAccessSchema = z
  .object({
    schoolName: z.string().trim().min(2, "Enter the school name."),
    contactPerson: z.string().trim().min(2, "Enter a contact person."),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Enter a valid email address."),
    phone: z
      .string()
      .trim()
      .regex(/^[+()\d\s.-]{7,24}$/, "Enter a valid phone number.")
      .optional()
      .or(z.literal("")),
    schoolType: z.enum(schoolTypeValues, {
      message: "Choose a school type.",
    }),
    estimatedStudentCount: z.coerce
      .number({ message: "Enter an estimated student count." })
      .int("Estimated student count must be a whole number.")
      .min(1, "Estimated student count must be at least 1.")
      .max(500000, "Estimated student count is too large for intake."),
    modulesOfInterest: z
      .array(z.enum(moduleValues))
      .min(1, "Choose at least one module of interest."),
    website: z.string().trim().optional().default(""),
  })
  .strict();

export type RequestAccessInput = z.infer<typeof requestAccessSchema>;

export const accessRequestDecisionStatusValues = [
  "reviewing",
  "approved",
  "declined",
  "archived",
] as const;

export const accessRequestDecisionSchema = z
  .object({
    requestId: z.uuid("Choose a valid access request."),
    status: z.enum(accessRequestDecisionStatusValues, {
      message: "Choose a valid decision status.",
    }),
    notes: z
      .string()
      .trim()
      .max(2000, "Review notes must be 2,000 characters or fewer.")
      .optional()
      .default(""),
  })
  .strict();

export type AccessRequestDecisionInput = z.infer<
  typeof accessRequestDecisionSchema
>;

export const tenantProvisioningStatusValues = ["setup", "active"] as const;

export const tenantProvisioningSubscriptionStatusValues = [
  "trial",
  "active",
  "past_due",
  "suspended",
  "cancelled",
] as const;

export const tenantProvisioningModuleSlugValues = [
  "records",
  "admissions",
  "finance",
  "examinations",
] as const;

export const provisionApprovedAccessRequestSchema = z
  .object({
    requestId: z.uuid("Choose a valid approved access request."),
    tenantDisplayName: z
      .string()
      .trim()
      .min(2, "Enter the school display name.")
      .max(120, "School display name must be 120 characters or fewer."),
    tenantLegalName: z
      .string()
      .trim()
      .max(160, "Legal name must be 160 characters or fewer.")
      .optional()
      .default(""),
    tenantSlug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(
        /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
        "Use lowercase letters, numbers, and single hyphens only.",
      )
      .max(80, "School slug must be 80 characters or fewer."),
    tenantStatus: z.enum(tenantProvisioningStatusValues, {
      message: "Choose a valid initial school status.",
    }),
    subscriptionStatus: z
      .enum(tenantProvisioningSubscriptionStatusValues, {
        message: "Choose a valid subscription status.",
      })
      .default("trial"),
    schoolType: z.string().trim().max(80).optional().default(""),
    countryCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, "Use a two-letter country code.")
      .optional()
      .or(z.literal(""))
      .default("NG"),
    timeZone: z
      .string()
      .trim()
      .min(3, "Enter a valid time zone.")
      .max(80, "Time zone must be 80 characters or fewer.")
      .default("Africa/Lagos"),
    moduleSlugs: z
      .array(z.enum(tenantProvisioningModuleSlugValues))
      .min(1, "Choose at least one module to activate."),
    brandingAccentColor: z
      .string()
      .trim()
      .regex(/^#[0-9a-fA-F]{6}$/, "Use a hex color such as #0F766E.")
      .optional()
      .or(z.literal(""))
      .default(""),
    initialAdminName: z
      .string()
      .trim()
      .min(2, "Enter the initial administrator name.")
      .max(120, "Administrator name must be 120 characters or fewer."),
    initialAdminEmail: z
      .string()
      .trim()
      .toLowerCase()
      .email("Enter a valid administrator email."),
    initialAdminPhone: z
      .string()
      .trim()
      .regex(/^[+()\d\s.-]{7,24}$/, "Enter a valid phone number.")
      .optional()
      .or(z.literal(""))
      .default(""),
    confirmation: z.literal("provision", {
      message: "Confirm that Platform should provision this school.",
    }),
  })
  .strict();

export type ProvisionApprovedAccessRequestInput = z.infer<
  typeof provisionApprovedAccessRequestSchema
>;

export const retryInitialAdminInvitationSchema = z
  .object({
    requestId: z.uuid("Choose a valid provisioned access request."),
    tenantId: z.uuid("Choose a valid school."),
    membershipId: z.uuid("Choose a valid administrator membership."),
    confirmation: z.literal("retry-invitation", {
      message: "Confirm that Platform should send this invitation.",
    }),
  })
  .strict();

export type RetryInitialAdminInvitationInput = z.infer<
  typeof retryInitialAdminInvitationSchema
>;

export type RequestAccessResponse =
  | {
      ok: true;
      message: string;
      requestId: string;
    }
  | {
      ok: false;
      error: {
        code: "VALIDATION_ERROR" | "RATE_LIMITED" | "REQUEST_FAILED";
        message: string;
        fieldErrors?: Record<string, string[]>;
      };
    };
