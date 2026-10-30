import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";

export type RoleTemplatePermissionRow = {
  permissionCode: string;
  description: string;
  sensitivity: string;
  defaultGranted: boolean;
  locked: boolean;
  effectiveGranted: boolean;
  // Live user request: browsing a flat, alphabetical-by-code list made it
  // hard to find a specific permission - the matrix groups by this (the
  // permission's owning module's display name) instead.
  moduleName: string;
};

export type RoleTemplateMatrixGroup = {
  roleTemplateId: string;
  roleTemplateSlug: string;
  roleTemplateDisplayName: string;
  rows: RoleTemplatePermissionRow[];
};

type RoleTemplateRow = {
  id: string;
  slug: string;
  display_name: string;
  display_order: number;
  role_template_permissions:
    | {
        granted: boolean;
        locked: boolean;
        permissions: {
          code: string | null;
          description: string | null;
          sensitivity: string | null;
          modules: { display_name: string | null } | null;
        } | null;
      }[]
    | null;
};

type OverrideRow = {
  role_template_id: string;
  granted: boolean;
  permissions: {
    code: string | null;
  } | null;
};

async function loadTenantScopeRoleTemplates() {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("role_templates")
    .select(
      `
        id,
        slug,
        display_name,
        display_order,
        role_template_permissions (
          granted,
          locked,
          permissions (
            code,
            description,
            sensitivity,
            modules ( display_name )
          )
        )
      `,
    )
    .eq("template_scope", "tenant")
    .order("display_order", { ascending: true });

  if (error) {
    throw new Error("ROLE_TEMPLATE_PERMISSION_CATALOG_LOAD_FAILED");
  }

  return (data ?? []) as unknown as RoleTemplateRow[];
}

async function loadOverridesForTenant(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("tenant_role_permission_overrides")
    .select(
      `
        role_template_id,
        granted,
        permissions (
          code
        )
      `,
    )
    .eq("tenant_id", tenantId);

  if (error) {
    throw new Error("ROLE_TEMPLATE_PERMISSION_OVERRIDES_LOAD_FAILED");
  }

  return (data ?? []) as unknown as OverrideRow[];
}

export async function getRoleTemplatePermissionMatrix(
  tenantId: string,
): Promise<RoleTemplateMatrixGroup[]> {
  const [roleTemplates, overrides] = await Promise.all([
    loadTenantScopeRoleTemplates(),
    loadOverridesForTenant(tenantId),
  ]);

  const overridesByRoleTemplate = new Map<string, Map<string, boolean>>();
  for (const override of overrides) {
    const code = override.permissions?.code;
    if (!code) {
      continue;
    }
    const existing = overridesByRoleTemplate.get(override.role_template_id);
    if (existing) {
      existing.set(code, override.granted);
    } else {
      overridesByRoleTemplate.set(
        override.role_template_id,
        new Map([[code, override.granted]]),
      );
    }
  }

  return roleTemplates.map((roleTemplate) => {
    const roleTemplateOverrides =
      overridesByRoleTemplate.get(roleTemplate.id) ??
      new Map<string, boolean>();

    const rows = (roleTemplate.role_template_permissions ?? [])
      .map((entry) => {
        const code = entry.permissions?.code;
        if (!code) {
          return null;
        }
        const effectiveGranted = roleTemplateOverrides.has(code)
          ? roleTemplateOverrides.get(code)!
          : entry.granted;

        return {
          permissionCode: code,
          description: entry.permissions?.description ?? "",
          sensitivity: entry.permissions?.sensitivity ?? "standard",
          defaultGranted: entry.granted,
          locked: entry.locked,
          effectiveGranted,
          moduleName: entry.permissions?.modules?.display_name ?? "Other",
        } satisfies RoleTemplatePermissionRow;
      })
      .filter((row): row is RoleTemplatePermissionRow => row !== null)
      .sort(
        (a, b) =>
          a.moduleName.localeCompare(b.moduleName) ||
          a.permissionCode.localeCompare(b.permissionCode),
      );

    return {
      roleTemplateId: roleTemplate.id,
      roleTemplateSlug: roleTemplate.slug,
      roleTemplateDisplayName: roleTemplate.display_name,
      rows,
    } satisfies RoleTemplateMatrixGroup;
  });
}
