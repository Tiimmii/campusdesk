export const SCHOOL_ADMINISTRATOR_ROLE = "school_administrator";

export function getBrandingStatus(metadata) {
  const branding = metadata?.branding;

  if (!branding || typeof branding !== "object" || Array.isArray(branding)) {
    return "Not configured";
  }

  const hasConfiguredValue = Object.values(branding).some((value) => {
    if (typeof value === "string") {
      return value.trim().length > 0;
    }

    return Boolean(value);
  });

  return hasConfiguredValue ? "Configured" : "Not configured";
}

export function isAvailableModule(status) {
  return status === "active" || status === "trial";
}

export function normalizeSchoolTenantModules(rows) {
  return rows
    .filter((row) => row.modules?.slug && row.modules?.is_active)
    .map((row) => ({
      id: row.id ?? null,
      slug: row.modules.slug,
      displayName: row.modules.display_name ?? row.modules.slug,
      description: row.modules.description ?? null,
      category: row.modules.category ?? "domain",
      status: row.status,
      isAvailable: isAvailableModule(row.status),
    }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}
