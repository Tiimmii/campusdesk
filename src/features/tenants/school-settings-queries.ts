import "server-only";

import type { TenantActorContext } from "@/lib/tenant/context";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  getBrandingStatus,
  normalizeSchoolTenantModules,
  SCHOOL_ADMINISTRATOR_ROLE,
} from "@/features/tenants/school-settings-policy.mjs";
import {
  type InstitutionType,
  institutionTypeValues,
} from "@/features/tenants/institution-profile-options";

type TenantStatus = "setup" | "active" | "suspended" | "archived";
type TenantModuleStatus = "trial" | "active" | "inactive" | "suspended";
type AccountRequirement = "required" | "optional" | "disabled";

export type SchoolTenantSettingsModule = {
  id: string | null;
  slug: string;
  displayName: string;
  description: string | null;
  category: string;
  status: TenantModuleStatus;
  isAvailable: boolean;
};

export type SchoolTenantSettingsSummary = {
  id: string;
  slug: string;
  displayName: string;
  legalName: string | null;
  schoolType: string | null;
  institutionTypes: InstitutionType[];
  primaryInstitutionType: InstitutionType | null;
  countryCode: string | null;
  timeZone: string;
  parentAccountRequirement: AccountRequirement;
  studentAccountRequirement: AccountRequirement;
  status: TenantStatus;
  subscriptionStatus: string;
  subscriptionDirection: string;
  brandingStatus: string;
  createdAt: string;
  roleTemplateSlug: string | null;
  enabledModules: SchoolTenantSettingsModule[];
  configurationModules: SchoolTenantSettingsModule[];
};

type TenantRow = {
  id: string;
  slug: string;
  display_name: string;
  legal_name: string | null;
  school_type: string | null;
  country_code: string | null;
  time_zone: string | null;
  parent_account_requirement: AccountRequirement;
  student_account_requirement: AccountRequirement;
  status: TenantStatus;
  subscription_status: string;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

type TenantModuleRow = {
  id: string;
  status: TenantModuleStatus;
  modules: {
    slug: string | null;
    display_name: string | null;
    description: string | null;
    category: string | null;
    is_active: boolean | null;
  } | null;
};

type InstitutionProfileMetadata = {
  institutionTypes?: unknown;
  primaryInstitutionType?: unknown;
};

const institutionTypeSet = new Set<string>(institutionTypeValues);

function isInstitutionType(value: unknown): value is InstitutionType {
  return typeof value === "string" && institutionTypeSet.has(value);
}

function getInstitutionProfileMetadata(
  metadata: Record<string, unknown> | null,
): InstitutionProfileMetadata {
  const profile = metadata?.institution_profile;

  return profile && typeof profile === "object" && !Array.isArray(profile)
    ? (profile as InstitutionProfileMetadata)
    : {};
}

function normalizeInstitutionTypes(tenant: TenantRow): InstitutionType[] {
  const profile = getInstitutionProfileMetadata(tenant.metadata);
  const metadataTypes = Array.isArray(profile.institutionTypes)
    ? profile.institutionTypes.filter(isInstitutionType)
    : [];

  if (metadataTypes.length > 0) {
    return [...new Set(metadataTypes)];
  }

  return isInstitutionType(tenant.school_type) ? [tenant.school_type] : [];
}

function getPrimaryInstitutionType(
  tenant: TenantRow,
  institutionTypes: InstitutionType[],
): InstitutionType | null {
  const profile = getInstitutionProfileMetadata(tenant.metadata);

  if (
    isInstitutionType(profile.primaryInstitutionType) &&
    institutionTypes.includes(profile.primaryInstitutionType)
  ) {
    return profile.primaryInstitutionType;
  }

  if (
    isInstitutionType(tenant.school_type) &&
    institutionTypes.includes(tenant.school_type)
  ) {
    return tenant.school_type;
  }

  return institutionTypes[0] ?? null;
}

async function loadTenantModules(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("tenant_modules")
    .select(
      `
        id,
        status,
        modules (
          slug,
          display_name,
          description,
          category,
          is_active
        )
      `,
    )
    .eq("tenant_id", tenantId);

  if (error) {
    return null;
  }

  return (data ?? []) as unknown as TenantModuleRow[];
}

export async function getSchoolTenantSettingsByContext(
  context: TenantActorContext,
): Promise<SchoolTenantSettingsSummary | null> {
  if (context.membership.roleTemplateSlug !== SCHOOL_ADMINISTRATOR_ROLE) {
    return null;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("tenants")
    .select(
      "id, slug, display_name, legal_name, school_type, country_code, time_zone, parent_account_requirement, student_account_requirement, status, subscription_status, metadata, created_at",
    )
    .eq("id", context.tenant.id)
    .eq("slug", context.tenant.slug)
    .eq("tenant_type", "school")
    .is("deleted_at", null)
    .maybeSingle();

  if (error) {
    return null;
  }

  if (!data) {
    return null;
  }

  const tenant = data as TenantRow;
  const tenantModules = await loadTenantModules(tenant.id);

  if (!tenantModules) {
    return null;
  }

  const configurationModules = normalizeSchoolTenantModules(
    tenantModules,
  ) as SchoolTenantSettingsModule[];
  const institutionTypes = normalizeInstitutionTypes(tenant);

  return {
    id: tenant.id,
    slug: tenant.slug,
    displayName: tenant.display_name,
    legalName: tenant.legal_name,
    schoolType: tenant.school_type,
    institutionTypes,
    primaryInstitutionType: getPrimaryInstitutionType(tenant, institutionTypes),
    countryCode: tenant.country_code,
    timeZone: tenant.time_zone ?? "Africa/Lagos",
    parentAccountRequirement: tenant.parent_account_requirement,
    studentAccountRequirement: tenant.student_account_requirement,
    status: tenant.status,
    subscriptionStatus: tenant.subscription_status,
    subscriptionDirection: tenant.subscription_status,
    brandingStatus: getBrandingStatus(tenant.metadata),
    createdAt: tenant.created_at,
    roleTemplateSlug: context.membership.roleTemplateSlug,
    enabledModules: configurationModules.filter((module) => module.isAvailable),
    configurationModules,
  };
}
