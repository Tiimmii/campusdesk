export const SCHOOL_ADMINISTRATOR_ROLE: "school_administrator";

export function getBrandingStatus(
  metadata: Record<string, unknown> | null,
): string;

export function isAvailableModule(status: string): boolean;

export type SchoolTenantModulePolicyRow = {
  id: string | null;
  status: "trial" | "active" | "inactive" | "suspended";
  modules: {
    slug: string | null;
    display_name: string | null;
    description: string | null;
    category: string | null;
    is_active: boolean | null;
  } | null;
};

export type NormalizedSchoolTenantModule = {
  id: string | null;
  slug: string;
  displayName: string;
  description: string | null;
  category: string;
  status: "trial" | "active" | "inactive" | "suspended";
  isAvailable: boolean;
};

export function normalizeSchoolTenantModules(
  rows: SchoolTenantModulePolicyRow[],
): NormalizedSchoolTenantModule[];
