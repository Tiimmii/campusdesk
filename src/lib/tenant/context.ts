import "server-only";

import { cache } from "react";

import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { getCurrentProfile } from "@/lib/auth/current-profile";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isPlatformMembership } from "@/lib/authorization/roles";

type TenantStatus = "setup" | "active" | "suspended" | "archived";
type TenantType = "platform" | "school";
type TenantModuleStatus = "trial" | "active" | "inactive" | "suspended";

export type TenantActorContext = {
  tenant: {
    id: string;
    slug: string;
    displayName: string | null;
    status: TenantStatus;
    tenantType: TenantType;
  };
  actor: {
    userId: string;
    profileId: string;
    displayName: string | null;
    email: string | null;
    avatarUrl: string | null;
    isPlatformActor: boolean;
  };
  membership: {
    id: string;
    status: string;
    roleTemplateSlug: string | null;
    permissionCodes: string[];
    scope: Record<string, unknown>;
  };
  activeModuleSlugs: string[];
};

type TenantLookup =
  | { tenantSlug: string; tenantId?: never }
  | { tenantId: string; tenantSlug?: never };

type TenantContextOptions = TenantLookup & {
  allowSetupTenant?: boolean;
  allowSuspendedTenant?: boolean;
  allowPlatformAuthority?: boolean;
};

type TenantRow = {
  id: string;
  slug: string;
  display_name: string | null;
  status: TenantStatus;
  tenant_type: TenantType;
};

type MembershipRow = {
  id: string;
  tenant_id: string;
  status: string;
  scope: Record<string, unknown> | null;
  role_template_id: string | null;
  role_templates: {
    slug: string | null;
    role_template_permissions:
      | {
          granted: boolean;
          locked: boolean;
          permissions: {
            code: string | null;
          } | null;
        }[]
      | null;
  } | null;
};

type RoleTemplatePermissionOverrideRow = {
  granted: boolean;
  permissions: {
    code: string | null;
  } | null;
};

type TenantModuleRow = {
  status: TenantModuleStatus;
  modules: {
    slug: string | null;
    is_active: boolean | null;
  } | null;
};

const DENIED_MESSAGE = "Access is unavailable for this workspace.";

function denied(code: string) {
  return fail(code, DENIED_MESSAGE);
}

function permissionCodesFor(
  membership: MembershipRow,
  overrides: Map<string, boolean> = new Map(),
) {
  return (
    membership.role_templates?.role_template_permissions
      ?.map((entry) => {
        const code = entry.permissions?.code;
        if (!code) {
          return null;
        }
        const granted = overrides.has(code)
          ? overrides.get(code)!
          : entry.granted;
        return granted ? code : null;
      })
      .filter((code): code is string => Boolean(code)) ?? []
  );
}

function activeModuleSlugsFor(rows: TenantModuleRow[]) {
  return rows
    .filter(
      (row) =>
        row.modules?.is_active &&
        (row.status === "active" || row.status === "trial"),
    )
    .map((row) => row.modules?.slug)
    .filter((slug): slug is string => Boolean(slug));
}

async function loadTenant(lookup: TenantLookup): Promise<TenantRow | null> {
  const supabase = await createServerSupabaseClient();
  const query = supabase
    .from("tenants")
    .select("id, slug, display_name, status, tenant_type");

  const { data } =
    "tenantSlug" in lookup
      ? await query.eq("slug", lookup.tenantSlug).maybeSingle()
      : await query.eq("id", lookup.tenantId).maybeSingle();

  return (data as TenantRow | null) ?? null;
}

async function loadMembershipsForTenant(tenantId: string, profileId: string) {
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase
    .from("memberships")
    .select(
      `
        id,
        tenant_id,
        status,
        scope,
        role_template_id,
        role_templates (
          slug,
          role_template_permissions (
            granted,
            locked,
            permissions (
              code
            )
          )
        )
      `,
    )
    .eq("tenant_id", tenantId)
    .eq("user_profile_id", profileId)
    .eq("status", "active");

  return (data ?? []) as unknown as MembershipRow[];
}

async function loadRoleTemplatePermissionOverrides(
  tenantId: string,
  roleTemplateId: string,
) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("tenant_role_permission_overrides")
    .select(
      `
        granted,
        permissions (
          code
        )
      `,
    )
    .eq("tenant_id", tenantId)
    .eq("role_template_id", roleTemplateId);

  if (error) {
    throw new Error(
      "Failed to load role-template permission overrides. Permission resolution cannot proceed safely.",
    );
  }

  const rows = (data ?? []) as unknown as RoleTemplatePermissionOverrideRow[];

  return new Map(
    rows
      .filter(
        (
          row,
        ): row is RoleTemplatePermissionOverrideRow & {
          permissions: { code: string };
        } => Boolean(row.permissions?.code),
      )
      .map((row) => [row.permissions.code, row.granted] as const),
  );
}

async function loadActiveModuleSlugs(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase
    .from("tenant_modules")
    .select(
      `
        status,
        modules (
          slug,
          is_active
        )
      `,
    )
    .eq("tenant_id", tenantId);

  return activeModuleSlugsFor((data ?? []) as unknown as TenantModuleRow[]);
}

// Cached by React.cache() below on normalized *primitive* args (not the
// options object) - every current caller (the tenant layout and all 9
// pages under it) resolves the exact same tenant with the exact same
// allow-flags for one navigation, but each builds its own fresh `options`
// object literal, and React.cache() compares arguments by identity, not
// deep equality, so an object arg would never actually dedupe across call
// sites. Primitive args (string | null, boolean) compare correctly.
async function resolveTenantContextCore(
  tenantSlug: string | null,
  tenantId: string | null,
  allowSetupTenant: boolean,
  allowSuspendedTenant: boolean,
  allowPlatformAuthority: boolean,
): Promise<ActionResult<TenantActorContext>> {
  const lookup: TenantLookup = tenantSlug
    ? { tenantSlug }
    : { tenantId: tenantId! };

  // Profile resolution (who is this, what do they belong to everywhere) and
  // the tenant row lookup (does this tenant/slug even exist) have no data
  // dependency on each other - run them concurrently instead of one after
  // the other.
  const [profileResult, tenant] = await Promise.all([
    getCurrentProfile(),
    loadTenant(lookup),
  ]);

  if (profileResult.status === "unauthenticated") {
    return denied("UNAUTHENTICATED");
  }

  if (
    profileResult.status === "missing-profile" ||
    profileResult.status === "disabled-profile"
  ) {
    return denied("PROFILE_REQUIRED");
  }

  if (!tenant) {
    return denied("TENANT_NOT_FOUND");
  }

  const memberships = await loadMembershipsForTenant(
    tenant.id,
    profileResult.profile.id,
  );
  const activeMembership = memberships[0] ?? null;
  const platformMembership = profileResult.memberships.find(
    isPlatformMembership,
  );
  const isPlatformActor = Boolean(platformMembership);
  const canUsePlatformAuthority =
    allowPlatformAuthority &&
    isPlatformActor &&
    tenant.tenant_type !== "platform";

  if (!activeMembership && !canUsePlatformAuthority) {
    return denied("TENANT_ACCESS_DENIED");
  }

  if (
    tenant.status === "suspended" &&
    !allowSuspendedTenant &&
    !canUsePlatformAuthority
  ) {
    return denied("TENANT_SUSPENDED");
  }

  if (
    tenant.status !== "suspended" &&
    !allowSetupTenant &&
    tenant.status !== "active"
  ) {
    return denied("TENANT_NOT_ACTIVE");
  }

  const membership = activeMembership ?? {
    id: platformMembership?.id ?? "",
    tenant_id: tenant.id,
    status: "active",
    scope: platformMembership?.scope ?? {},
    role_templates: {
      slug: platformMembership?.roleTemplateSlug ?? null,
      role_template_permissions: platformMembership?.permissionCodes.map(
        (code) => ({
          granted: true,
          locked: true,
          permissions: { code },
        }),
      ),
    },
  };

  // Permission overrides and active-module lookups both only need
  // tenant.id (and, for overrides, the already-resolved membership's role
  // template) - neither depends on the other, so run them concurrently.
  const [overrides, activeModuleSlugs] = await Promise.all([
    activeMembership && activeMembership.role_template_id
      ? loadRoleTemplatePermissionOverrides(
          tenant.id,
          activeMembership.role_template_id,
        )
      : Promise.resolve(new Map<string, boolean>()),
    loadActiveModuleSlugs(tenant.id),
  ]);
  // Bug fix: canUsePlatformAuthority was computed above (and correctly used
  // to bypass the tenant-access-denied/suspended checks) but was never
  // actually consulted here - permissionCodes only ever fell back to the
  // platform membership's codes when the actor had NO tenant membership at
  // all. An actor who holds BOTH a tenant-scoped membership (e.g.
  // school_administrator) AND separate Platform platform authority
  // (platform_super_admin) - a real, ordinary scenario, not an edge case - had
  // their platform-level permissions (module_activation.manage, etc.)
  // silently dropped whenever they acted on the very tenant they also
  // happen to hold a lesser tenant role on, because activeMembership being
  // truthy short-circuited the platform fallback entirely. Fixed by
  // unioning both permission sets whenever platform authority actually
  // applies, rather than treating them as mutually exclusive.
  const tenantPermissionCodes = activeMembership
    ? permissionCodesFor(activeMembership, overrides)
    : [];
  const platformPermissionCodes = canUsePlatformAuthority
    ? (platformMembership?.permissionCodes ?? [])
    : [];
  const permissionCodes = Array.from(
    new Set([...tenantPermissionCodes, ...platformPermissionCodes]),
  );

  return ok({
    tenant: {
      id: tenant.id,
      slug: tenant.slug,
      displayName: tenant.display_name,
      status: tenant.status,
      tenantType: tenant.tenant_type,
    },
    actor: {
      userId: profileResult.user.id,
      profileId: profileResult.profile.id,
      displayName: profileResult.profile.displayName,
      email: profileResult.profile.email,
      avatarUrl: profileResult.profile.avatarUrl,
      isPlatformActor,
    },
    membership: {
      id: membership.id,
      status: membership.status,
      roleTemplateSlug: membership.role_templates?.slug ?? null,
      permissionCodes,
      scope: membership.scope ?? {},
    },
    activeModuleSlugs,
  });
}

// Request-scoped dedup only (see getCurrentUser's comment in
// current-user.ts) - the tenant layout and its page both resolve the same
// tenant context independently for one navigation; this makes the second
// call free instead of repeating every query above.
const resolveTenantContextCached = cache(resolveTenantContextCore);

export async function resolveTenantContext(
  options: TenantContextOptions,
): Promise<ActionResult<TenantActorContext>> {
  return resolveTenantContextCached(
    "tenantSlug" in options ? (options.tenantSlug ?? null) : null,
    "tenantId" in options ? (options.tenantId ?? null) : null,
    Boolean(options.allowSetupTenant),
    Boolean(options.allowSuspendedTenant),
    Boolean(options.allowPlatformAuthority),
  );
}

export async function resolveTenantContextBySlug(
  tenantSlug: string,
  options: Omit<TenantContextOptions, "tenantSlug" | "tenantId"> = {},
) {
  return resolveTenantContext({ tenantSlug, ...options });
}

export async function resolveTenantContextById(
  tenantId: string,
  options: Omit<TenantContextOptions, "tenantSlug" | "tenantId"> = {},
) {
  return resolveTenantContext({ tenantId, ...options });
}

export async function requireTenantContext(options: TenantContextOptions) {
  return resolveTenantContext(options);
}

export async function requireTenantMembership(options: TenantContextOptions) {
  const result = await resolveTenantContext(options);
  if (!result.ok) {
    return result;
  }

  if (!result.data.membership.id) {
    return denied("TENANT_ACCESS_DENIED");
  }

  return result;
}
