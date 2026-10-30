"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/authorization/permissions";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { triggerPendingNotificationEmails } from "@/features/notifications/trigger";
import {
  proposeCustomRoleSchema,
  proposeRoleDeleteSchema,
  proposeRoleEditSchema,
  resolveRoleTemplateChangeSchema,
} from "@/features/custom-roles/custom-roles-schemas";

const PERMISSION_CODE = "custom_role.manage";
const MODULE_SLUG = "custom_role_templates";

type ProposeCustomRoleActionData = {
  approvalRequestId: string;
  status: string;
};
export type ProposeCustomRoleActionState =
  ActionResult<ProposeCustomRoleActionData>;

function permissionsPath(tenantSlug: string) {
  return `/${tenantSlug}/permissions`;
}

async function authorizeMutation(tenantId: string) {
  const permission = await requirePermission({
    tenantId,
    permissionCode: PERMISSION_CODE,
    moduleSlug: MODULE_SLUG,
    allowSetupTenant: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "This action requires a matching school tenant membership.",
    );
  }

  return permission;
}

function validationFailure(flattened: {
  fieldErrors: Record<string, string[]>;
  formErrors: string[];
}): ActionResult<never> {
  if (Object.keys(flattened.fieldErrors).length === 0) {
    return fail(
      "VALIDATION_FAILED",
      flattened.formErrors[0] ?? "Check your submission and try again.",
    );
  }
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors: flattened.fieldErrors,
  });
}

function mapProposeCustomRoleRpcError(message: string): ActionResult<never> {
  if (message.includes("CUSTOM_ROLE_INSUFFICIENT_ADMINS")) {
    return fail(
      "CUSTOM_ROLE_INSUFFICIENT_ADMINS",
      "This school needs a second School Administrator before a custom role can be proposed.",
    );
  }
  if (message.includes("CUSTOM_ROLE_IDEMPOTENCY_KEY_REUSED")) {
    return fail(
      "CUSTOM_ROLE_IDEMPOTENCY_KEY_REUSED",
      "This submission does not match an earlier attempt - refresh and try again.",
    );
  }
  if (message.includes("CUSTOM_ROLE_INVALID_ACTION")) {
    return fail("VALIDATION_FAILED", "This could not be saved.");
  }
  if (message.includes("CUSTOM_ROLE_INVALID_NAME")) {
    return fail("VALIDATION_FAILED", "Enter a name for this role.", {
      fieldErrors: { name: ["Enter a name for this role."] },
    });
  }
  if (message.includes("CUSTOM_ROLE_UNKNOWN_PERMISSION_CODE")) {
    return fail(
      "VALIDATION_FAILED",
      "One or more selected permissions could not be recognized - refresh and try again.",
      {
        fieldErrors: { permissionCodes: ["Check your selected permissions."] },
      },
    );
  }
  if (message.includes("CUSTOM_ROLE_HAS_PENDING_PROPOSAL")) {
    return fail(
      "CUSTOM_ROLE_HAS_PENDING_PROPOSAL",
      "This role already has a change pending - wait for it to be resolved before proposing another.",
    );
  }
  if (message.includes("CUSTOM_ROLE_TARGET_NOT_FOUND")) {
    return fail("NOT_FOUND", "This role could not be found.");
  }
  if (message.includes("CUSTOM_ROLE_TENANT_NOT_FOUND")) {
    return fail("NOT_FOUND", "This workspace could not be found.");
  }
  if (message.includes("CUSTOM_ROLE_TENANT_NOT_ACTIVE")) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }
  if (message.includes("CUSTOM_ROLE_MODULE_DISABLED")) {
    return fail(
      "MODULE_DISABLED",
      "Custom role templates are not enabled for this tenant.",
    );
  }
  if (
    message.includes("CUSTOM_ROLE_FORBIDDEN") ||
    message.includes("CUSTOM_ROLE_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "This action requires a matching school tenant membership.",
    );
  }
  return fail("INTERNAL_ERROR", "This could not be saved.");
}

type ProposeRpcRow = { approval_request_id: string; status: string };

function rpcProposeRow(data: unknown): ProposeRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (
    row &&
    typeof (row as ProposeRpcRow).approval_request_id === "string" &&
    typeof (row as ProposeRpcRow).status === "string"
  ) {
    return row as ProposeRpcRow;
  }
  return null;
}

function formValue(formData: FormData, key: string) {
  return formData.get(key);
}

export async function proposeCustomRole(
  _previousState: ProposeCustomRoleActionState,
  formData: FormData,
): Promise<ProposeCustomRoleActionState> {
  const permissionCodes = formData
    .getAll("permissionCodes")
    .map((value) => String(value));

  const parsed = proposeCustomRoleSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    name: formValue(formData, "name"),
    permissionCodes,
    clonedFromRoleId: formValue(formData, "clonedFromRoleId") || null,
    idempotencyKey: formValue(formData, "idempotencyKey"),
  });
  if (!parsed.success) return validationFailure(parsed.error.flatten());

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();

  const { data, error } = await supabase.rpc("propose_role_template_change", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_action: "create",
    p_entity_id: null,
    p_proposed_state: {
      name: parsed.data.name,
      permissionCodes: parsed.data.permissionCodes,
      clonedFromRoleId: parsed.data.clonedFromRoleId,
    },
    p_idempotency_key: parsed.data.idempotencyKey,
  });

  if (error) {
    return attachDebugDetail(
      mapProposeCustomRoleRpcError(error.message),
      error.message,
    );
  }

  const row = rpcProposeRow(data);
  if (!row) return fail("INTERNAL_ERROR", "This could not be saved.");

  revalidatePath(permissionsPath(parsed.data.tenantSlug));

  // Post-launch enhancement: propose_role_template_change (000161) already
  // creates the in-app 'role_approval' notification for every other active
  // School Administrator inside its own transaction - this finds and sends
  // the email half, mirroring publishAssessmentResults' own established
  // call-site pattern exactly.
  await triggerPendingNotificationEmails(
    supabase,
    parsed.data.tenantId,
    "role_approval",
    row.approval_request_id,
  );

  return ok(
    { approvalRequestId: row.approval_request_id, status: row.status },
    "Your custom role proposal was submitted for a second School Administrator's approval.",
  );
}

type ResolveRoleTemplateChangeActionData = {
  approvalRequestId: string;
  status: string;
  roleTemplateId: string | null;
};
export type ResolveRoleTemplateChangeActionState =
  ActionResult<ResolveRoleTemplateChangeActionData>;

function mapResolveRoleTemplateChangeRpcError(
  message: string,
): ActionResult<never> {
  if (message.includes("CUSTOM_ROLE_APPROVAL_NOT_FOUND")) {
    return fail("NOT_FOUND", "This proposal could not be found.");
  }
  if (message.includes("CUSTOM_ROLE_APPROVAL_NOT_PENDING")) {
    return fail(
      "CONFLICT",
      "This proposal has already been resolved - refresh to see the latest state.",
    );
  }
  if (message.includes("CUSTOM_ROLE_APPROVAL_TARGET_NOT_FOUND")) {
    return fail(
      "NOT_FOUND",
      "The role this proposal targets could not be found.",
    );
  }
  if (message.includes("CUSTOM_ROLE_DELETE_HAS_ACTIVE_ASSIGNEES")) {
    return fail(
      "CONFLICT",
      "This role still has staff assigned to it - reassign them to a different role before this deletion can be approved.",
    );
  }
  if (message.includes("CUSTOM_ROLE_IDEMPOTENCY_KEY_REUSED")) {
    return fail(
      "CUSTOM_ROLE_IDEMPOTENCY_KEY_REUSED",
      "This submission does not match an earlier attempt - refresh and try again.",
    );
  }
  if (message.includes("CUSTOM_ROLE_SELF_APPROVAL_BLOCKED")) {
    return fail(
      "FORBIDDEN",
      "You cannot approve or reject your own proposal - it needs a different School Administrator's review.",
    );
  }
  if (message.includes("CUSTOM_ROLE_INVALID_DECISION")) {
    return fail("VALIDATION_FAILED", "This could not be saved.");
  }
  if (message.includes("CUSTOM_ROLE_TENANT_NOT_FOUND")) {
    return fail("NOT_FOUND", "This workspace could not be found.");
  }
  if (message.includes("CUSTOM_ROLE_TENANT_NOT_ACTIVE")) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }
  if (message.includes("CUSTOM_ROLE_MODULE_DISABLED")) {
    return fail(
      "MODULE_DISABLED",
      "Custom role templates are not enabled for this tenant.",
    );
  }
  if (
    message.includes("CUSTOM_ROLE_FORBIDDEN") ||
    message.includes("CUSTOM_ROLE_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "This action requires a matching school tenant membership.",
    );
  }
  return fail("INTERNAL_ERROR", "This could not be saved.");
}

type ResolveRpcRow = {
  approval_request_id: string;
  status: string;
  role_template_id: string | null;
};

function rpcResolveRow(data: unknown): ResolveRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (
    row &&
    typeof (row as ResolveRpcRow).approval_request_id === "string" &&
    typeof (row as ResolveRpcRow).status === "string"
  ) {
    return row as ResolveRpcRow;
  }
  return null;
}

export async function resolveRoleTemplateChange(
  _previousState: ResolveRoleTemplateChangeActionState,
  formData: FormData,
): Promise<ResolveRoleTemplateChangeActionState> {
  const parsed = resolveRoleTemplateChangeSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    approvalRequestId: formValue(formData, "approvalRequestId"),
    decision: formValue(formData, "decision"),
    idempotencyKey: formValue(formData, "idempotencyKey"),
  });
  if (!parsed.success) return validationFailure(parsed.error.flatten());

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();

  const { data, error } = await supabase.rpc("resolve_role_template_change", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_approval_request_id: parsed.data.approvalRequestId,
    p_decision: parsed.data.decision,
    p_idempotency_key: parsed.data.idempotencyKey,
  });

  if (error) {
    return attachDebugDetail(
      mapResolveRoleTemplateChangeRpcError(error.message),
      error.message,
    );
  }

  const row = rpcResolveRow(data);
  if (!row) return fail("INTERNAL_ERROR", "This could not be saved.");

  revalidatePath(permissionsPath(parsed.data.tenantSlug));

  // Live user request (2026-09-05): resolve_role_template_change (000164)
  // already creates an in-app 'role_approval' notification for the
  // proposer on BOTH approve and reject ("Your custom role proposal was
  // approved/rejected") - it just never had its email half triggered
  // (unlike the propose-side notifications above). Same category + same
  // related_entity_id (the approval_request's own id) as the propose-time
  // calls - list_pending_notification_ids_for_entity only ever picks up
  // notifications still in email_status = 'pending', so this can't
  // re-send the admins' already-queued "needs your review" emails, only
  // the fresh one just created for the proposer.
  await triggerPendingNotificationEmails(
    supabase,
    parsed.data.tenantId,
    "role_approval",
    row.approval_request_id,
  );

  return ok(
    {
      approvalRequestId: row.approval_request_id,
      status: row.status,
      roleTemplateId: row.role_template_id,
    },
    parsed.data.decision === "approve"
      ? "Role approved and now live."
      : "Proposal rejected.",
  );
}

export async function proposeRoleEdit(
  _previousState: ProposeCustomRoleActionState,
  formData: FormData,
): Promise<ProposeCustomRoleActionState> {
  const permissionCodes = formData
    .getAll("permissionCodes")
    .map((value) => String(value));

  const parsed = proposeRoleEditSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    roleId: formValue(formData, "roleId"),
    permissionCodes,
    idempotencyKey: formValue(formData, "idempotencyKey"),
  });
  if (!parsed.success) return validationFailure(parsed.error.flatten());

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();

  // Reuses propose_role_template_change (Story 12.1) - the RPC's
  // action-dispatch was deliberately built generic, this is p_action =
  // 'edit' instead of 'create', per Scope Decision #1.
  const { data, error } = await supabase.rpc("propose_role_template_change", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_action: "edit",
    p_entity_id: parsed.data.roleId,
    p_proposed_state: {
      permissionCodes: parsed.data.permissionCodes,
    },
    p_idempotency_key: parsed.data.idempotencyKey,
  });

  if (error) {
    return attachDebugDetail(
      mapProposeCustomRoleRpcError(error.message),
      error.message,
    );
  }

  const row = rpcProposeRow(data);
  if (!row) return fail("INTERNAL_ERROR", "This could not be saved.");

  revalidatePath(permissionsPath(parsed.data.tenantSlug));

  await triggerPendingNotificationEmails(
    supabase,
    parsed.data.tenantId,
    "role_approval",
    row.approval_request_id,
  );

  return ok(
    { approvalRequestId: row.approval_request_id, status: row.status },
    "Your role edit was submitted for a second School Administrator's approval.",
  );
}

export async function proposeRoleDelete(
  _previousState: ProposeCustomRoleActionState,
  formData: FormData,
): Promise<ProposeCustomRoleActionState> {
  const parsed = proposeRoleDeleteSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    roleId: formValue(formData, "roleId"),
    idempotencyKey: formValue(formData, "idempotencyKey"),
  });
  if (!parsed.success) return validationFailure(parsed.error.flatten());

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();

  // Reuses propose_role_template_change (Story 12.1) - p_action = 'delete',
  // no payload beyond which role (Story 12.3 already validates the target
  // exists/is tenant-owned/is live at propose time; this story's own gate
  // against active assignees lives on the RESOLVE side, not here).
  const { data, error } = await supabase.rpc("propose_role_template_change", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_action: "delete",
    p_entity_id: parsed.data.roleId,
    p_proposed_state: {},
    p_idempotency_key: parsed.data.idempotencyKey,
  });

  if (error) {
    return attachDebugDetail(
      mapProposeCustomRoleRpcError(error.message),
      error.message,
    );
  }

  const row = rpcProposeRow(data);
  if (!row) return fail("INTERNAL_ERROR", "This could not be saved.");

  revalidatePath(permissionsPath(parsed.data.tenantSlug));

  await triggerPendingNotificationEmails(
    supabase,
    parsed.data.tenantId,
    "role_approval",
    row.approval_request_id,
  );

  return ok(
    { approvalRequestId: row.approval_request_id, status: row.status },
    "Your role deletion was submitted for a second School Administrator's approval.",
  );
}
