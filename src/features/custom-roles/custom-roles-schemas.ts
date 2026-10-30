import { z } from "zod";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

// This is Story 12.1's own choice of proposed_state shape (the RPC stores it
// as opaque jsonb) - Story 12.2 reads it back byte-for-byte to materialize
// the role, so keep this shape stable once shipped.
export const proposeCustomRoleSchema = z
  .object({
    ...tenantFields,
    name: z
      .string()
      .trim()
      .min(1, "Enter a name for this role.")
      .max(80, "Keep the role name under 80 characters."),
    permissionCodes: z
      .array(z.string().min(1))
      .min(1, "Select at least one permission."),
    clonedFromRoleId: z.uuid().nullable(),
    idempotencyKey: z.uuid(),
  })
  .strict();

export const resolveRoleTemplateChangeSchema = z
  .object({
    ...tenantFields,
    approvalRequestId: z.uuid(),
    decision: z.enum(["approve", "reject"]),
    idempotencyKey: z.uuid(),
  })
  .strict();

// Story 12.3: permissions-only edit (Scope Decision #4) - no name field,
// matching resolve_role_template_change's own 'edit' branch, which only
// ever reads proposed_state->'permissionCodes'.
export const proposeRoleEditSchema = z
  .object({
    ...tenantFields,
    roleId: z.uuid(),
    permissionCodes: z
      .array(z.string().min(1))
      .min(1, "Select at least one permission."),
    idempotencyKey: z.uuid(),
  })
  .strict();

// Story 12.4: proposing a deletion carries no payload beyond which role -
// proposed_state is {} (resolve_role_template_change's 'delete' branch
// reads nothing off it).
export const proposeRoleDeleteSchema = z
  .object({
    ...tenantFields,
    roleId: z.uuid(),
    idempotencyKey: z.uuid(),
  })
  .strict();
