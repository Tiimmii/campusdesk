import { z } from "zod";

export const updateRoleTemplatePermissionSchema = z
  .object({
    tenantId: z.uuid("Choose a valid school."),
    tenantSlug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid school route."),
    roleTemplateSlug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/, "Choose a valid role template."),
    permissionCode: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9_]+(?:\.[a-z0-9_]+)+$/, "Choose a valid permission."),
    granted: z
      .enum(["true", "false"], {
        message: "Choose whether the permission should be enabled or disabled.",
      })
      .transform((value) => value === "true"),
    confirmation: z.literal("confirm-role-template-permission-change", {
      message: "Confirm the role template permission change.",
    }),
  })
  .strict();

export type UpdateRoleTemplatePermissionInput = z.infer<
  typeof updateRoleTemplatePermissionSchema
>;
