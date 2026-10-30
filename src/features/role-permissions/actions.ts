"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/authorization/permissions";
import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { RoleTemplatePermissionUpdateState } from "@/features/role-permissions/action-states";
import { updateRoleTemplatePermissionSchema } from "@/features/role-permissions/schemas";

type RoleTemplatePermissionUpdateRpcRow = {
  tenant_id: string;
  tenant_slug: string;
  role_template_slug: string;
  permission_code: string;
  granted: boolean;
  updated_at: string;
  audit_event_id: string | null;
};

function parseRoleTemplatePermissionFormData(formData: FormData) {
  return updateRoleTemplatePermissionSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    roleTemplateSlug: formData.get("roleTemplateSlug"),
    permissionCode: formData.get("permissionCode"),
    granted: formData.get("granted"),
    confirmation: formData.get("confirmation"),
  });
}

function mapRoleTemplatePermissionUpdateError(
  message: string,
): ActionResult<never> {
  if (message.includes("ROLE_TEMPLATE_PERMISSION_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid school workspace.", {
      fieldErrors: {
        tenantId: ["Choose a valid school workspace."],
        tenantSlug: ["Choose a valid school route."],
      },
    });
  }

  if (
    message.includes("ROLE_TEMPLATE_PERMISSION_FORBIDDEN") ||
    message.includes("ROLE_TEMPLATE_PERMISSION_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "Only a School Administrator for this school can manage role-template permissions.",
    );
  }

  if (
    message.includes("ROLE_TEMPLATE_PERMISSION_TENANT_SUSPENDED") ||
    message.includes("ROLE_TEMPLATE_PERMISSION_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This school cannot be edited while its workspace is unavailable.",
    );
  }

  if (message.includes("ROLE_TEMPLATE_PERMISSION_ROLE_TEMPLATE_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid role template.", {
      fieldErrors: {
        roleTemplateSlug: ["Choose a valid role template."],
      },
    });
  }

  if (message.includes("ROLE_TEMPLATE_PERMISSION_PERMISSION_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid permission.", {
      fieldErrors: {
        permissionCode: ["Choose a valid permission."],
      },
    });
  }

  if (message.includes("ROLE_TEMPLATE_PERMISSION_MAPPING_NOT_FOUND")) {
    return fail(
      "VALIDATION_FAILED",
      "This role template does not have that permission available to configure.",
    );
  }

  if (message.includes("ROLE_TEMPLATE_PERMISSION_LOCKED")) {
    return fail(
      "FORBIDDEN",
      "This permission is locked for V1 and cannot be changed.",
    );
  }

  if (message.includes("ROLE_TEMPLATE_PERMISSION_SELF_LOCKOUT")) {
    return fail(
      "FORBIDDEN",
      "This change would remove your own required access. Choose a different change.",
    );
  }

  if (message.includes("ROLE_TEMPLATE_PERMISSION_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "The permission change was not saved because the audit module could not be resolved.",
    );
  }

  return fail(
    "INTERNAL_ERROR",
    "The role-template permission could not be saved.",
  );
}

async function persistRoleTemplatePermissionUpdate(input: {
  tenantId: string;
  tenantSlug: string;
  roleTemplateSlug: string;
  permissionCode: string;
  granted: boolean;
}) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "update_role_template_permission_override",
    {
      p_tenant_id: input.tenantId,
      p_tenant_slug: input.tenantSlug,
      p_role_template_slug: input.roleTemplateSlug,
      p_permission_code: input.permissionCode,
      p_granted: input.granted,
    },
  );

  if (error) {
    return mapRoleTemplatePermissionUpdateError(error.message);
  }

  const row = Array.isArray(data)
    ? (data[0] as RoleTemplatePermissionUpdateRpcRow | undefined)
    : (data as RoleTemplatePermissionUpdateRpcRow | null);

  return row
    ? ok(row)
    : fail(
        "INTERNAL_ERROR",
        "The role-template permission could not be saved.",
      );
}

export async function updateRoleTemplatePermission(
  _previousState: RoleTemplatePermissionUpdateState,
  formData: FormData,
): Promise<RoleTemplatePermissionUpdateState> {
  const parsed = parseRoleTemplatePermissionFormData(formData);

  if (!parsed.success) {
    return fail(
      "VALIDATION_FAILED",
      "Check the role-template permission fields.",
      {
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
    );
  }

  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
    permissionCode: "role_template_permission.manage",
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

  const persisted = await persistRoleTemplatePermissionUpdate({
    tenantId: parsed.data.tenantId,
    tenantSlug: parsed.data.tenantSlug,
    roleTemplateSlug: parsed.data.roleTemplateSlug,
    permissionCode: parsed.data.permissionCode,
    granted: parsed.data.granted,
  });

  if (!persisted.ok) {
    return persisted;
  }

  revalidatePath(`/${persisted.data.tenant_slug}/permissions`);

  return ok(
    {
      tenantId: persisted.data.tenant_id,
      tenantSlug: persisted.data.tenant_slug,
      roleTemplateSlug: persisted.data.role_template_slug,
      permissionCode: persisted.data.permission_code,
      granted: persisted.data.granted,
      updatedAt: persisted.data.updated_at,
    },
    "Role-template permission saved.",
  );
}
