import { ok, type ActionResult } from "@/lib/errors/action-result";

export type RoleTemplatePermissionUpdateResult = {
  tenantId: string;
  tenantSlug: string;
  roleTemplateSlug: string;
  permissionCode: string;
  granted: boolean;
  updatedAt: string;
};

export type RoleTemplatePermissionUpdateState =
  ActionResult<RoleTemplatePermissionUpdateResult>;

export const initialRoleTemplatePermissionUpdateState: RoleTemplatePermissionUpdateState =
  ok({
    tenantId: "",
    tenantSlug: "",
    roleTemplateSlug: "",
    permissionCode: "",
    granted: false,
    updatedAt: "",
  });
