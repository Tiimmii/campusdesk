import { ok, type ActionResult } from "@/lib/errors/action-result";

export type TenantModuleActivationResult = {
  tenantId: string;
  tenantSlug: string;
  moduleSlug: string;
  previousState: string;
  newState: string;
  changedAt: string;
};

export type TenantModuleActivationState =
  ActionResult<TenantModuleActivationResult>;

export const initialTenantModuleActivationState: TenantModuleActivationState =
  ok({
    tenantId: "",
    tenantSlug: "",
    moduleSlug: "",
    previousState: "",
    newState: "",
    changedAt: "",
  });

export type BroadcastCreditsGrantResult = {
  tenantId: string;
  tenantSlug: string;
  amount: number;
  newBalance: number;
  grantedAt: string;
};

export type BroadcastCreditsGrantState =
  ActionResult<BroadcastCreditsGrantResult>;

export const initialBroadcastCreditsGrantState: BroadcastCreditsGrantState = ok(
  {
    tenantId: "",
    tenantSlug: "",
    amount: 0,
    newBalance: 0,
    grantedAt: "",
  },
);

export type BroadcastCreditsAdjustResult = {
  tenantId: string;
  tenantSlug: string;
  previousBalance: number;
  newBalance: number;
  delta: number;
  adjustedAt: string;
};

export type BroadcastCreditsAdjustState =
  ActionResult<BroadcastCreditsAdjustResult>;

export const initialBroadcastCreditsAdjustState: BroadcastCreditsAdjustState =
  ok({
    tenantId: "",
    tenantSlug: "",
    previousBalance: 0,
    newBalance: 0,
    delta: 0,
    adjustedAt: "",
  });

export type TenantStatusUpdateResult = {
  tenantId: string;
  tenantSlug: string;
  previousStatus: string;
  newStatus: string;
  reason: string;
  changedAt: string;
};

export type TenantStatusUpdateState = ActionResult<TenantStatusUpdateResult>;

export const initialTenantStatusUpdateState: TenantStatusUpdateState = ok({
  tenantId: "",
  tenantSlug: "",
  previousStatus: "",
  newStatus: "",
  reason: "",
  changedAt: "",
});

export type TenantSubscriptionStatusUpdateResult = {
  tenantId: string;
  tenantSlug: string;
  previousSubscriptionStatus: string;
  newSubscriptionStatus: string;
  reason: string;
  changedAt: string;
};

export type TenantSubscriptionStatusUpdateState =
  ActionResult<TenantSubscriptionStatusUpdateResult>;

export const initialTenantSubscriptionStatusUpdateState: TenantSubscriptionStatusUpdateState =
  ok({
    tenantId: "",
    tenantSlug: "",
    previousSubscriptionStatus: "",
    newSubscriptionStatus: "",
    reason: "",
    changedAt: "",
  });

export type InstitutionProfileUpdateResult = {
  tenantId: string;
  tenantSlug: string;
  displayName: string;
  legalName: string | null;
  schoolType: string;
  institutionTypes: string[];
  primaryInstitutionType: string;
  countryCode: string | null;
  timeZone: string;
  updatedAt: string;
};

export type InstitutionProfileUpdateState =
  ActionResult<InstitutionProfileUpdateResult>;

export const initialInstitutionProfileUpdateState: InstitutionProfileUpdateState =
  ok({
    tenantId: "",
    tenantSlug: "",
    displayName: "",
    legalName: null,
    schoolType: "",
    institutionTypes: [],
    primaryInstitutionType: "",
    countryCode: null,
    timeZone: "",
    updatedAt: "",
  });

export type PaymentCommissionSettingsUpdateResult = {
  tenantId: string;
  commissionPercentage: number;
  serviceFeePercentage: number;
  serviceFeeCapAmount: number;
};

export type PaymentCommissionSettingsUpdateState =
  ActionResult<PaymentCommissionSettingsUpdateResult>;

export const initialPaymentCommissionSettingsUpdateState: PaymentCommissionSettingsUpdateState =
  ok({
    tenantId: "",
    commissionPercentage: 0,
    serviceFeePercentage: 0,
    serviceFeeCapAmount: 0,
  });

export type BroadcastCreditPricingUpdateResult = {
  pricePerCreditNaira: number;
  updatedAt: string;
};

export type BroadcastCreditPricingUpdateState =
  ActionResult<BroadcastCreditPricingUpdateResult>;

export const initialBroadcastCreditPricingUpdateState: BroadcastCreditPricingUpdateState =
  ok({ pricePerCreditNaira: 0, updatedAt: "" });

export type AccountExpectationsUpdateResult = {
  tenantId: string;
  tenantSlug: string;
  parentAccountRequirement: string;
  studentAccountRequirement: string;
  updatedAt: string;
};

export type AccountExpectationsUpdateState =
  ActionResult<AccountExpectationsUpdateResult>;

export const initialAccountExpectationsUpdateState: AccountExpectationsUpdateState =
  ok({
    tenantId: "",
    tenantSlug: "",
    parentAccountRequirement: "",
    studentAccountRequirement: "",
    updatedAt: "",
  });
