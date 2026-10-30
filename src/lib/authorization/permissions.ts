import "server-only";

import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import {
  requireTenantContext,
  requireTenantMembership as requireTenantMembershipContext,
  type TenantActorContext,
} from "@/lib/tenant/context";
import { requireModuleEnabled } from "@/lib/authorization/modules";

type TenantLookup =
  | { tenantSlug: string; tenantId?: never }
  | { tenantId: string; tenantSlug?: never };

type PermissionOptions = TenantLookup & {
  permissionCode: string;
  moduleSlug?: string;
  scope?: Record<string, unknown>;
  allowSetupTenant?: boolean;
  allowPlatformAuthority?: boolean;
};

const PERMISSION_DENIED_MESSAGE =
  "You do not have access to complete this action.";

function hasRequiredScope(
  context: TenantActorContext,
  scope?: Record<string, unknown>,
) {
  if (!scope || Object.keys(scope).length === 0) {
    return true;
  }

  const membershipScope = context.membership.scope;
  return Object.entries(scope).every(([key, value]) => {
    const grantedValue = membershipScope[key];

    if (Array.isArray(grantedValue)) {
      return grantedValue.includes(value);
    }

    return (
      grantedValue === value || grantedValue === "*" || grantedValue === true
    );
  });
}

export async function requireTenantMembership(options: TenantLookup) {
  return requireTenantMembershipContext(options);
}

export async function canPermission(
  options: PermissionOptions,
): Promise<boolean> {
  const result = await requirePermission(options);
  return result.ok;
}

export async function requirePermission(
  options: PermissionOptions,
): Promise<ActionResult<TenantActorContext>> {
  const contextResult =
    typeof options.tenantSlug === "string"
      ? await requireTenantContext({
          tenantSlug: options.tenantSlug,
          allowSetupTenant: options.allowSetupTenant,
          allowPlatformAuthority: options.allowPlatformAuthority,
        })
      : await requireTenantContext({
          tenantId: options.tenantId,
          allowSetupTenant: options.allowSetupTenant,
          allowPlatformAuthority: options.allowPlatformAuthority,
        });

  if (!contextResult.ok) {
    return contextResult;
  }

  const moduleResult = requireModuleEnabled(
    contextResult.data,
    options.moduleSlug,
  );
  if (!moduleResult.ok) {
    return moduleResult;
  }

  if (!hasRequiredScope(contextResult.data, options.scope)) {
    return fail("SCOPE_DENIED", PERMISSION_DENIED_MESSAGE);
  }

  if (
    !contextResult.data.membership.permissionCodes.includes(
      options.permissionCode,
    )
  ) {
    return fail("PERMISSION_DENIED", PERMISSION_DENIED_MESSAGE);
  }

  return ok(contextResult.data);
}
