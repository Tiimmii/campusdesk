import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";

export type CloneableRoleTemplate = {
  id: string;
  slug: string;
  displayName: string;
  permissionCodes: string[];
};

// role_templates is readable via role_templates_select_authenticated_catalog
// (tenant_id is null OR the caller's own active tenant membership, per this
// story's own RLS tightening) - a plain authenticated-client query is this
// codebase's own established precedent for a simple catalog list, matching
// listAssignableRoleTemplates in src/features/records/staff-queries.ts.
export async function listCloneableRoleTemplates(
  tenantId: string,
): Promise<CloneableRoleTemplate[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("role_templates")
    .select(
      `
        id,
        slug,
        display_name,
        role_template_permissions (
          granted,
          permissions ( code )
        )
      `,
    )
    // Bug fix: template_scope = 'tenant' excludes platform-scope rows
    // (platform_super_admin is the only one) - matches listAssignableRoleTemplates's
    // own established precedent (src/features/records/staff-queries.ts),
    // which this function's header comment already claims to follow but
    // previously didn't. Without it, Platform's own platform-operator role
    // appeared as a "clone from" option for every tenant.
    .eq("template_scope", "tenant")
    .eq("is_assignable", true)
    .or(`tenant_id.is.null,tenant_id.eq.${tenantId}`)
    .order("display_order", { ascending: true });

  if (error) {
    console.error(
      "[custom-roles-queries] listCloneableRoleTemplates failed:",
      error,
    );
    return [];
  }

  type Row = {
    id: string;
    slug: string;
    display_name: string;
    role_template_permissions:
      | { granted: boolean; permissions: { code: string | null } | null }[]
      | null;
  };

  return ((data ?? []) as unknown as Row[]).map((row) => ({
    id: row.id,
    slug: row.slug,
    displayName: row.display_name,
    permissionCodes: (row.role_template_permissions ?? [])
      .filter((entry) => entry.granted && entry.permissions?.code)
      .map((entry) => entry.permissions!.code as string),
  }));
}

// Story 12.3: the tenant's own LIVE custom roles (as opposed to
// listCloneableRoleTemplates, which also includes system templates and
// exists for the "clone from" picker) - the entry point for "propose an
// edit to THIS role." Same shape as CloneableRoleTemplate, reused directly.
// Code review fix: previously fell back to [] on a query error, same class
// of bug as listPermissionCatalog/countActiveSchoolAdministrators above -
// indistinguishable from "no custom roles exist" and, since this list also
// backs an edit proposal's display name in the pending list, would blank
// every edit proposal's role name too. `null` means "couldn't load."
export async function listOwnCustomRoles(
  tenantId: string,
): Promise<CloneableRoleTemplate[] | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("role_templates")
    .select(
      `
        id,
        slug,
        display_name,
        role_template_permissions (
          granted,
          permissions ( code )
        )
      `,
    )
    .eq("tenant_id", tenantId)
    .eq("is_system_template", false)
    .eq("is_assignable", true)
    .order("display_order", { ascending: true });

  if (error) {
    console.error("[custom-roles-queries] listOwnCustomRoles failed:", error);
    return null;
  }

  type Row = {
    id: string;
    slug: string;
    display_name: string;
    role_template_permissions:
      | { granted: boolean; permissions: { code: string | null } | null }[]
      | null;
  };

  return ((data ?? []) as unknown as Row[]).map((row) => ({
    id: row.id,
    slug: row.slug,
    displayName: row.display_name,
    permissionCodes: (row.role_template_permissions ?? [])
      .filter((entry) => entry.granted && entry.permissions?.code)
      .map((entry) => entry.permissions!.code as string),
  }));
}

export type PermissionCatalogEntry = {
  code: string;
  description: string;
  sensitivity: string;
  // Live user request: browsing a flat, alphabetical-by-code list made it
  // hard to find a specific permission - the checklist groups by this
  // (the permission's owning module's display name, e.g. "Records",
  // "Examinations") instead.
  moduleName: string;
};

// permissions_select_authenticated_catalog allows any authenticated user to
// read the full permission catalog - this is the "pick permissions for a
// brand-new role" checklist.
//
// Bug fix (post-launch): originally unfiltered by module/sensitivity,
// citing docs/product-v2.md's "no platform-level locked-permission
// restriction on custom roles - accepted risk for now" as the basis. In
// practice this meant Platform-only permissions (tenant.manage,
// tenant_status.manage, module_activation.manage, access_request.read/
// .manage, audit.platform_read, finance.commission.manage,
// broadcast_credits.grant) showed up as checkboxes for a School
// Administrator building a school-level custom role - reported live, and
// the accepted-risk decision was revisited on the spot rather than kept.
// Restricted to permissions actually granted to at least one tenant-scope
// SYSTEM role template (school_administrator, hod, teacher, etc.) -
// derived from the real grant data (same principle as
// listCloneableRoleTemplates' template_scope filter), not a hardcoded
// exclude-list, so a future Platform-only permission is excluded automatically
// without this query needing to be updated. Deliberately scoped to SYSTEM
// roles only (not any tenant's own custom roles) to avoid a circular
// bootstrap: a custom role's own already-granted permissions must never be
// what qualifies a permission as "available to grant."
//
// Code review fix: previously fell back to [] on a query error, which is
// indistinguishable from "the catalog is genuinely empty" (it never is, but
// the type didn't say so) - the proposal form would render a permanently
// empty, unsubmittable checklist with no indication anything broke. `null`
// now means "couldn't load" - the caller renders a distinct error state.
export async function listPermissionCatalog(): Promise<
  PermissionCatalogEntry[] | null
> {
  const supabase = await createServerSupabaseClient();

  const { data: tenantScopeRoles, error: rolesError } = await supabase
    .from("role_templates")
    .select("id")
    .eq("template_scope", "tenant")
    .eq("is_system_template", true);

  if (rolesError) {
    console.error(
      "[custom-roles-queries] listPermissionCatalog (roles) failed:",
      rolesError,
    );
    return null;
  }

  const tenantScopeRoleIds = (tenantScopeRoles ?? []).map((row) => row.id);

  const { data, error } = await supabase
    .from("role_template_permissions")
    .select(
      "permissions ( code, description, sensitivity, modules ( display_name ) )",
    )
    .eq("granted", true)
    .in("role_template_id", tenantScopeRoleIds);

  if (error) {
    console.error(
      "[custom-roles-queries] listPermissionCatalog failed:",
      error,
    );
    return null;
  }

  type Row = {
    permissions: {
      code: string;
      description: string;
      sensitivity: string;
      modules: { display_name: string | null } | null;
    } | null;
  };

  // A permission granted to multiple tenant-scope roles appears once per
  // role here - de-duplicate by code.
  const seen = new Set<string>();
  const entries: PermissionCatalogEntry[] = [];
  for (const row of (data ?? []) as unknown as Row[]) {
    const permission = row.permissions;
    if (!permission || seen.has(permission.code)) continue;
    seen.add(permission.code);
    entries.push({
      code: permission.code,
      description: permission.description,
      sensitivity: permission.sensitivity,
      moduleName: permission.modules?.display_name ?? "Other",
    });
  }

  return entries.sort(
    (a, b) =>
      a.moduleName.localeCompare(b.moduleName) || a.code.localeCompare(b.code),
  );
}

export type PendingRoleApprovalRequest = {
  id: string;
  action: string;
  entityId: string | null;
  proposedState: { name?: string; permissionCodes?: string[] };
  proposedBy: string;
  proposedByName: string | null;
  status: string;
  createdAt: string;
  // Story 12.4: only meaningful for a 'delete' proposal - a live count of
  // active memberships still assigned this role, computed fresh at list
  // time (not stored on the request row). 0 for 'create' (entity_id is
  // null), unused by the UI for 'edit'.
  activeAssigneeCount: number;
};

export async function listPendingRoleApprovalRequests(
  tenantId: string,
  tenantSlug: string,
): Promise<PendingRoleApprovalRequest[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "list_pending_role_approval_requests",
    { p_tenant_id: tenantId, p_tenant_slug: tenantSlug },
  );

  if (error) {
    console.error(
      "[custom-roles-queries] listPendingRoleApprovalRequests failed:",
      error,
    );
    return [];
  }

  type Row = {
    id: string;
    action: string;
    entity_id: string | null;
    proposed_state: { name?: string; permissionCodes?: string[] } | null;
    proposed_by: string;
    proposed_by_name: string | null;
    status: string;
    created_at: string;
    active_assignee_count: number;
  };

  return ((data ?? []) as Row[]).map((row) => ({
    id: row.id,
    action: row.action,
    entityId: row.entity_id,
    proposedState: row.proposed_state ?? {},
    activeAssigneeCount: row.active_assignee_count ?? 0,
    proposedBy: row.proposed_by,
    proposedByName: row.proposed_by_name,
    status: row.status,
    createdAt: row.created_at,
  }));
}

// AC2's "2+ School Administrators" check, mirrored client-facing so the
// entry point can be proactively disabled/explained rather than relying
// solely on the RPC's server-side CUSTOM_ROLE_INSUFFICIENT_ADMINS rejection.
// A plain client query can't do this: memberships_select_self_or_platform
// (000001) only ever exposes the caller's OWN membership row, so this counts
// via a dedicated RPC (count_active_school_administrators, same
// resolve_custom_role_actor gate) instead.
// Code review fix: previously fell back to 0 on a query error, which is
// indistinguishable from a genuine single-admin tenant - since a count < 2
// fully blocks the proposal form, a transient failure on a healthy 2+-admin
// tenant would wrongly show the AC2 blocking message with no indication
// anything actually broke. `null` now means "couldn't check" - the caller
// renders a distinct state, not a false blocking message.
export async function countActiveSchoolAdministrators(
  tenantId: string,
  tenantSlug: string,
): Promise<number | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "count_active_school_administrators",
    { p_tenant_id: tenantId, p_tenant_slug: tenantSlug },
  );

  if (error) {
    console.error(
      "[custom-roles-queries] countActiveSchoolAdministrators failed:",
      error,
    );
    return null;
  }

  return typeof data === "number" ? data : null;
}
