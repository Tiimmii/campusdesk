"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/authorization/permissions";
import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type {
  AccountExpectationsUpdateState,
  InstitutionProfileUpdateState,
  TenantModuleActivationState,
  TenantStatusUpdateState,
  TenantSubscriptionStatusUpdateState,
} from "@/features/tenants/action-states";
import {
  accountExpectationsSchema,
  institutionProfileSchema,
  tenantModuleActivationSchema,
  tenantStatusUpdateSchema,
  tenantSubscriptionStatusUpdateSchema,
} from "@/features/tenants/schemas";

type TenantModuleActivationRpcRow = {
  tenant_id: string;
  tenant_slug: string;
  module_slug: string;
  previous_state: string;
  new_state: string;
  changed_at: string;
  audit_event_id: string;
};

type TenantStatusUpdateRpcRow = {
  tenant_id: string;
  tenant_slug: string;
  previous_status: string;
  new_status: string;
  reason: string;
  changed_at: string;
  audit_event_id: string;
};

type TenantSubscriptionStatusUpdateRpcRow = {
  tenant_id: string;
  tenant_slug: string;
  previous_subscription_status: string;
  new_subscription_status: string;
  reason: string;
  changed_at: string;
  audit_event_id: string;
};

type InstitutionProfileUpdateRpcRow = {
  tenant_id: string;
  tenant_slug: string;
  display_name: string;
  legal_name: string | null;
  school_type: string;
  institution_types: string[];
  primary_institution_type: string;
  country_code: string | null;
  time_zone: string;
  updated_at: string;
  audit_event_id: string;
};

type AccountExpectationsUpdateRpcRow = {
  tenant_id: string;
  tenant_slug: string;
  parent_account_requirement: string;
  student_account_requirement: string;
  updated_at: string;
  audit_event_id: string;
};

function parseModuleActivationFormData(formData: FormData) {
  const payload = {
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    moduleSlug: formData.get("moduleSlug"),
    enabled: formData.get("enabled"),
    confirmation: formData.get("confirmation"),
  };

  return tenantModuleActivationSchema.safeParse(payload);
}

function parseTenantStatusFormData(formData: FormData) {
  const payload = {
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    nextStatus: formData.get("nextStatus"),
    reason: formData.get("reason"),
    confirmation: formData.get("confirmation"),
  };

  return tenantStatusUpdateSchema.safeParse(payload);
}

function parseTenantSubscriptionStatusFormData(formData: FormData) {
  const payload = {
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    nextSubscriptionStatus: formData.get("nextSubscriptionStatus"),
    reason: formData.get("reason"),
    confirmation: formData.get("confirmation"),
  };

  return tenantSubscriptionStatusUpdateSchema.safeParse(payload);
}

function parseInstitutionProfileFormData(formData: FormData) {
  const institutionTypes = formData
    .getAll("institutionTypes")
    .filter((value): value is string => typeof value === "string");

  const payload = {
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    displayName: formData.get("displayName"),
    legalName: formData.get("legalName"),
    institutionTypes,
    primaryInstitutionType: formData.get("primaryInstitutionType"),
    countryCode: formData.get("countryCode"),
    timeZone: formData.get("timeZone"),
  };

  return institutionProfileSchema.safeParse(payload);
}

function parseAccountExpectationsFormData(formData: FormData) {
  const payload = {
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    parentAccountRequirement: formData.get("parentAccountRequirement"),
    studentAccountRequirement: formData.get("studentAccountRequirement"),
    confirmation: formData.get("confirmation"),
  };

  return accountExpectationsSchema.safeParse(payload);
}

function mapTenantModuleActivationError(message: string): ActionResult<never> {
  if (message.includes("TENANT_MODULE_ACTIVATION_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid in-scope school.", {
      fieldErrors: {
        tenantId: ["Choose a valid in-scope school."],
        tenantSlug: ["Choose a valid school route."],
      },
    });
  }

  if (message.includes("TENANT_MODULE_ACTIVATION_MODULE_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid module.", {
      fieldErrors: {
        moduleSlug: ["Choose a valid module from the platform catalog."],
      },
    });
  }

  if (
    message.includes("TENANT_MODULE_ACTIVATION_FORBIDDEN") ||
    message.includes("TENANT_MODULE_ACTIVATION_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "Only Platform platform administrators can manage school modules.",
    );
  }

  if (message.includes("TENANT_MODULE_ACTIVATION_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "Module state was not saved because the audit module could not be resolved.",
    );
  }

  return fail("INTERNAL_ERROR", "School module state could not be saved.");
}

function mapTenantStatusUpdateError(message: string): ActionResult<never> {
  if (message.includes("TENANT_STATUS_UPDATE_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid in-scope school.", {
      fieldErrors: {
        tenantId: ["Choose a valid in-scope school."],
        tenantSlug: ["Choose a valid school route."],
      },
    });
  }

  if (message.includes("TENANT_STATUS_UPDATE_INVALID_TRANSITION")) {
    return fail(
      "VALIDATION_FAILED",
      "Choose a valid school status transition.",
      {
        fieldErrors: {
          nextStatus: ["Choose a valid school status transition."],
        },
      },
    );
  }

  if (message.includes("TENANT_STATUS_UPDATE_NOOP")) {
    return fail("CONFLICT", "School already has the requested status.");
  }

  if (
    message.includes("TENANT_STATUS_UPDATE_FORBIDDEN") ||
    message.includes("TENANT_STATUS_UPDATE_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "Only Platform platform administrators can update school status.",
    );
  }

  if (message.includes("TENANT_STATUS_UPDATE_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "School status was not saved because the audit module could not be resolved.",
    );
  }

  return fail("INTERNAL_ERROR", "School status could not be saved.");
}

function mapTenantSubscriptionStatusUpdateError(
  message: string,
): ActionResult<never> {
  if (message.includes("TENANT_SUBSCRIPTION_STATUS_UPDATE_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid in-scope school.", {
      fieldErrors: {
        tenantId: ["Choose a valid in-scope school."],
        tenantSlug: ["Choose a valid school route."],
      },
    });
  }

  if (message.includes("TENANT_SUBSCRIPTION_STATUS_UPDATE_INVALID_VALUE")) {
    return fail("VALIDATION_FAILED", "Choose a valid subscription status.", {
      fieldErrors: {
        nextSubscriptionStatus: ["Choose a valid subscription status."],
      },
    });
  }

  if (message.includes("TENANT_SUBSCRIPTION_STATUS_UPDATE_NOOP")) {
    return fail(
      "CONFLICT",
      "School already has the requested subscription status.",
    );
  }

  if (
    message.includes("TENANT_SUBSCRIPTION_STATUS_UPDATE_FORBIDDEN") ||
    message.includes("TENANT_SUBSCRIPTION_STATUS_UPDATE_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "Only Platform platform administrators can update subscription status.",
    );
  }

  if (
    message.includes("TENANT_SUBSCRIPTION_STATUS_UPDATE_AUDIT_MODULE_NOT_FOUND")
  ) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "Subscription status was not saved because the audit module could not be resolved.",
    );
  }

  return fail("INTERNAL_ERROR", "Subscription status could not be saved.");
}

function mapInstitutionProfileUpdateError(
  message: string,
): ActionResult<never> {
  if (message.includes("INSTITUTION_PROFILE_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid school workspace.", {
      fieldErrors: {
        tenantId: ["Choose a valid school workspace."],
        tenantSlug: ["Choose a valid school route."],
      },
    });
  }

  if (
    message.includes("INSTITUTION_PROFILE_FORBIDDEN") ||
    message.includes("INSTITUTION_PROFILE_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "Only a School Administrator for this school can update the institution profile.",
    );
  }

  if (
    message.includes("INSTITUTION_PROFILE_TENANT_SUSPENDED") ||
    message.includes("INSTITUTION_PROFILE_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This school cannot be edited while its workspace is unavailable.",
    );
  }

  if (message.includes("INSTITUTION_PROFILE_INVALID_DISPLAY_NAME")) {
    return fail("VALIDATION_FAILED", "Check the institution profile fields.", {
      fieldErrors: { displayName: ["Enter a valid school display name."] },
    });
  }

  if (message.includes("INSTITUTION_PROFILE_INVALID_LEGAL_NAME")) {
    return fail("VALIDATION_FAILED", "Check the institution profile fields.", {
      fieldErrors: { legalName: ["Keep the legal name under 200 characters."] },
    });
  }

  if (
    message.includes("INSTITUTION_PROFILE_TYPES_REQUIRED") ||
    message.includes("INSTITUTION_PROFILE_INVALID_TYPES")
  ) {
    return fail("VALIDATION_FAILED", "Check the institution profile fields.", {
      fieldErrors: {
        institutionTypes: ["Choose at least one supported institution type."],
      },
    });
  }

  if (message.includes("INSTITUTION_PROFILE_INVALID_PRIMARY_TYPE")) {
    return fail("VALIDATION_FAILED", "Check the institution profile fields.", {
      fieldErrors: {
        primaryInstitutionType: [
          "Primary institution type must be one of the selected types.",
        ],
      },
    });
  }

  if (message.includes("INSTITUTION_PROFILE_INVALID_COUNTRY")) {
    return fail("VALIDATION_FAILED", "Check the institution profile fields.", {
      fieldErrors: { countryCode: ["Use a two-letter country code."] },
    });
  }

  if (message.includes("INSTITUTION_PROFILE_INVALID_TIME_ZONE")) {
    return fail("VALIDATION_FAILED", "Check the institution profile fields.", {
      fieldErrors: {
        timeZone: ["Use an IANA-style time zone such as Africa/Lagos."],
      },
    });
  }

  if (message.includes("INSTITUTION_PROFILE_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "Institution profile was not saved because the audit module could not be resolved.",
    );
  }

  return fail("INTERNAL_ERROR", "Institution profile could not be saved.");
}

function mapAccountExpectationsUpdateError(
  message: string,
): ActionResult<never> {
  if (message.includes("ACCOUNT_EXPECTATIONS_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid school workspace.", {
      fieldErrors: {
        tenantId: ["Choose a valid school workspace."],
        tenantSlug: ["Choose a valid school route."],
      },
    });
  }

  if (
    message.includes("ACCOUNT_EXPECTATIONS_FORBIDDEN") ||
    message.includes("ACCOUNT_EXPECTATIONS_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "Only a School Administrator for this school can update account expectations.",
    );
  }

  if (
    message.includes("ACCOUNT_EXPECTATIONS_TENANT_SUSPENDED") ||
    message.includes("ACCOUNT_EXPECTATIONS_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This school cannot be edited while its workspace is unavailable.",
    );
  }

  if (message.includes("ACCOUNT_EXPECTATIONS_INVALID_PARENT_REQUIREMENT")) {
    return fail("VALIDATION_FAILED", "Check the account expectations fields.", {
      fieldErrors: {
        parentAccountRequirement: [
          "Choose a supported parent account requirement.",
        ],
      },
    });
  }

  if (message.includes("ACCOUNT_EXPECTATIONS_INVALID_STUDENT_REQUIREMENT")) {
    return fail("VALIDATION_FAILED", "Check the account expectations fields.", {
      fieldErrors: {
        studentAccountRequirement: [
          "Choose a supported student account requirement.",
        ],
      },
    });
  }

  if (message.includes("ACCOUNT_EXPECTATIONS_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "Account expectations were not saved because the audit module could not be resolved.",
    );
  }

  return fail("INTERNAL_ERROR", "Account expectations could not be saved.");
}

async function persistTenantModuleActivation(input: {
  tenantId: string;
  tenantSlug: string;
  moduleSlug: string;
  enabled: boolean;
}) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "update_tenant_module_activation",
    {
      p_tenant_id: input.tenantId,
      p_tenant_slug: input.tenantSlug,
      p_module_slug: input.moduleSlug,
      p_enabled: input.enabled,
    },
  );

  if (error) {
    return mapTenantModuleActivationError(error.message);
  }

  const row = Array.isArray(data)
    ? (data[0] as TenantModuleActivationRpcRow | undefined)
    : (data as TenantModuleActivationRpcRow | null);

  return row
    ? ok(row)
    : fail("INTERNAL_ERROR", "School module state could not be saved.");
}

async function persistTenantStatusUpdate(input: {
  tenantId: string;
  tenantSlug: string;
  nextStatus: "active" | "suspended";
  reason: string;
}) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_tenant_status", {
    p_tenant_id: input.tenantId,
    p_tenant_slug: input.tenantSlug,
    p_next_status: input.nextStatus,
    p_reason: input.reason,
  });

  if (error) {
    return mapTenantStatusUpdateError(error.message);
  }

  const row = Array.isArray(data)
    ? (data[0] as TenantStatusUpdateRpcRow | undefined)
    : (data as TenantStatusUpdateRpcRow | null);

  return row
    ? ok(row)
    : fail("INTERNAL_ERROR", "School status could not be saved.");
}

async function persistTenantSubscriptionStatusUpdate(input: {
  tenantId: string;
  tenantSlug: string;
  nextSubscriptionStatus: string;
  reason: string;
}) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "update_tenant_subscription_status",
    {
      p_tenant_id: input.tenantId,
      p_tenant_slug: input.tenantSlug,
      p_next_subscription_status: input.nextSubscriptionStatus,
      p_reason: input.reason,
    },
  );

  if (error) {
    return mapTenantSubscriptionStatusUpdateError(error.message);
  }

  const row = Array.isArray(data)
    ? (data[0] as TenantSubscriptionStatusUpdateRpcRow | undefined)
    : (data as TenantSubscriptionStatusUpdateRpcRow | null);

  return row
    ? ok(row)
    : fail("INTERNAL_ERROR", "Subscription status could not be saved.");
}

async function persistInstitutionProfileUpdate(input: {
  tenantId: string;
  tenantSlug: string;
  displayName: string;
  legalName: string | null;
  institutionTypes: string[];
  primaryInstitutionType: string;
  countryCode: string | null;
  timeZone: string;
}) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "update_tenant_institution_profile",
    {
      p_tenant_id: input.tenantId,
      p_tenant_slug: input.tenantSlug,
      p_display_name: input.displayName,
      p_legal_name: input.legalName,
      p_institution_types: input.institutionTypes,
      p_primary_institution_type: input.primaryInstitutionType,
      p_country_code: input.countryCode,
      p_time_zone: input.timeZone,
    },
  );

  if (error) {
    return mapInstitutionProfileUpdateError(error.message);
  }

  const row = Array.isArray(data)
    ? (data[0] as InstitutionProfileUpdateRpcRow | undefined)
    : (data as InstitutionProfileUpdateRpcRow | null);

  return row
    ? ok(row)
    : fail("INTERNAL_ERROR", "Institution profile could not be saved.");
}

async function persistAccountExpectationsUpdate(input: {
  tenantId: string;
  tenantSlug: string;
  parentAccountRequirement: string;
  studentAccountRequirement: string;
}) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "update_tenant_account_expectations",
    {
      p_tenant_id: input.tenantId,
      p_tenant_slug: input.tenantSlug,
      p_parent_account_requirement: input.parentAccountRequirement,
      p_student_account_requirement: input.studentAccountRequirement,
    },
  );

  if (error) {
    return mapAccountExpectationsUpdateError(error.message);
  }

  const row = Array.isArray(data)
    ? (data[0] as AccountExpectationsUpdateRpcRow | undefined)
    : (data as AccountExpectationsUpdateRpcRow | null);

  return row
    ? ok(row)
    : fail("INTERNAL_ERROR", "Account expectations could not be saved.");
}

export async function updateTenantModuleActivation(
  _previousState: TenantModuleActivationState,
  formData: FormData,
): Promise<TenantModuleActivationState> {
  const parsed = parseModuleActivationFormData(formData);

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the module activation fields.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
    permissionCode: "module_activation.manage",
    allowSetupTenant: true,
    allowPlatformAuthority: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (!permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "Only Platform platform administrators can manage school modules.",
    );
  }

  const persisted = await persistTenantModuleActivation({
    tenantId: parsed.data.tenantId,
    tenantSlug: parsed.data.tenantSlug,
    moduleSlug: parsed.data.moduleSlug,
    enabled: parsed.data.enabled,
  });

  if (!persisted.ok) {
    return persisted;
  }

  revalidatePath(`/platform/tenants/${persisted.data.tenant_slug}`);

  return ok(
    {
      tenantId: persisted.data.tenant_id,
      tenantSlug: persisted.data.tenant_slug,
      moduleSlug: persisted.data.module_slug,
      previousState: persisted.data.previous_state,
      newState: persisted.data.new_state,
      changedAt: persisted.data.changed_at,
    },
    `Module ${parsed.data.enabled ? "enabled" : "disabled"}.`,
  );
}

export async function updateInstitutionProfile(
  _previousState: InstitutionProfileUpdateState,
  formData: FormData,
): Promise<InstitutionProfileUpdateState> {
  const parsed = parseInstitutionProfileFormData(formData);

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the institution profile fields.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
    permissionCode: "institution_profile.manage",
    allowSetupTenant: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School settings require a matching school membership.",
    );
  }

  const persisted = await persistInstitutionProfileUpdate({
    tenantId: parsed.data.tenantId,
    tenantSlug: parsed.data.tenantSlug,
    displayName: parsed.data.displayName,
    legalName: parsed.data.legalName,
    institutionTypes: parsed.data.institutionTypes,
    primaryInstitutionType: parsed.data.primaryInstitutionType,
    countryCode: parsed.data.countryCode,
    timeZone: parsed.data.timeZone,
  });

  if (!persisted.ok) {
    return persisted;
  }

  // Story 9.4: SchoolTenantSettings moved from the tenant root to
  // /settings - this data only ever renders there, not on the dashboard.
  revalidatePath(`/${persisted.data.tenant_slug}/settings`);

  return ok(
    {
      tenantId: persisted.data.tenant_id,
      tenantSlug: persisted.data.tenant_slug,
      displayName: persisted.data.display_name,
      legalName: persisted.data.legal_name,
      schoolType: persisted.data.school_type,
      institutionTypes: persisted.data.institution_types,
      primaryInstitutionType: persisted.data.primary_institution_type,
      countryCode: persisted.data.country_code,
      timeZone: persisted.data.time_zone,
      updatedAt: persisted.data.updated_at,
    },
    "Institution profile saved.",
  );
}

export async function updateAccountExpectations(
  _previousState: AccountExpectationsUpdateState,
  formData: FormData,
): Promise<AccountExpectationsUpdateState> {
  const parsed = parseAccountExpectationsFormData(formData);

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the account expectations fields.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
    permissionCode: "account_expectations.manage",
    allowSetupTenant: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School settings require a matching school membership.",
    );
  }

  const persisted = await persistAccountExpectationsUpdate({
    tenantId: parsed.data.tenantId,
    tenantSlug: parsed.data.tenantSlug,
    parentAccountRequirement: parsed.data.parentAccountRequirement,
    studentAccountRequirement: parsed.data.studentAccountRequirement,
  });

  if (!persisted.ok) {
    return persisted;
  }

  // Story 9.4: SchoolTenantSettings moved from the tenant root to
  // /settings - this data only ever renders there, not on the dashboard.
  revalidatePath(`/${persisted.data.tenant_slug}/settings`);

  return ok(
    {
      tenantId: persisted.data.tenant_id,
      tenantSlug: persisted.data.tenant_slug,
      parentAccountRequirement: persisted.data.parent_account_requirement,
      studentAccountRequirement: persisted.data.student_account_requirement,
      updatedAt: persisted.data.updated_at,
    },
    "Account expectations saved.",
  );
}

export async function updateTenantStatus(
  _previousState: TenantStatusUpdateState,
  formData: FormData,
): Promise<TenantStatusUpdateState> {
  const parsed = parseTenantStatusFormData(formData);

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the school status fields.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
    permissionCode: "tenant_status.manage",
    allowSetupTenant: true,
    allowPlatformAuthority: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (!permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "Only Platform platform administrators can update school status.",
    );
  }

  const persisted = await persistTenantStatusUpdate({
    tenantId: parsed.data.tenantId,
    tenantSlug: parsed.data.tenantSlug,
    nextStatus: parsed.data.nextStatus,
    reason: parsed.data.reason || "Reactivated by Platform.",
  });

  if (!persisted.ok) {
    return persisted;
  }

  revalidatePath(`/platform/tenants/${persisted.data.tenant_slug}`);
  // Story 9.4: tenant status affects both the dashboard (suspended/archived
  // banners) and the Settings page (status shown in the institution
  // profile summary) - unlike the two revalidations above, this one needs
  // both paths, not just /settings.
  revalidatePath(`/${persisted.data.tenant_slug}`);
  revalidatePath(`/${persisted.data.tenant_slug}/settings`);

  return ok(
    {
      tenantId: persisted.data.tenant_id,
      tenantSlug: persisted.data.tenant_slug,
      previousStatus: persisted.data.previous_status,
      newStatus: persisted.data.new_status,
      reason: persisted.data.reason,
      changedAt: persisted.data.changed_at,
    },
    persisted.data.new_status === "suspended"
      ? "School suspended."
      : "School reactivated.",
  );
}

export async function updateTenantSubscriptionStatus(
  _previousState: TenantSubscriptionStatusUpdateState,
  formData: FormData,
): Promise<TenantSubscriptionStatusUpdateState> {
  const parsed = parseTenantSubscriptionStatusFormData(formData);

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the subscription status fields.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
    permissionCode: "tenant_status.manage",
    allowSetupTenant: true,
    allowPlatformAuthority: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (!permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "Only Platform platform administrators can update subscription status.",
    );
  }

  const persisted = await persistTenantSubscriptionStatusUpdate({
    tenantId: parsed.data.tenantId,
    tenantSlug: parsed.data.tenantSlug,
    nextSubscriptionStatus: parsed.data.nextSubscriptionStatus,
    reason: parsed.data.reason || "Updated by Platform.",
  });

  if (!persisted.ok) {
    return persisted;
  }

  revalidatePath(`/platform/tenants/${persisted.data.tenant_slug}`);

  return ok(
    {
      tenantId: persisted.data.tenant_id,
      tenantSlug: persisted.data.tenant_slug,
      previousSubscriptionStatus: persisted.data.previous_subscription_status,
      newSubscriptionStatus: persisted.data.new_subscription_status,
      reason: persisted.data.reason,
      changedAt: persisted.data.changed_at,
    },
    "Subscription status updated.",
  );
}
