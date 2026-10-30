"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/authorization/permissions";
import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { StaffRecordActionState } from "@/features/records/staff-action-states";
import {
  archiveStaffSchema,
  bulkArchiveStaffSchema,
  bulkRemoveUnattachedStaffMembershipsSchema,
  createStaffSchema,
  deleteStaffSchema,
  removeUnattachedStaffMembershipSchema,
  updateMembershipAssignmentSchema,
  updateStaffSchema,
} from "@/features/records/staff-schemas";

const STAFF_PERMISSION_CODE = "records.staff.manage";
const MODULE_SLUG = "records";
const MEMBERSHIP_PERMISSION_CODE = "membership.manage";

type StaffRpcRow = { id: string };

function staffPath(tenantSlug: string) {
  return `/${tenantSlug}/records/staff`;
}

async function authorizeStaffMutation(tenantId: string) {
  const permission = await requirePermission({
    tenantId,
    permissionCode: STAFF_PERMISSION_CODE,
    moduleSlug: MODULE_SLUG,
    allowSetupTenant: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School tenant staff records require a matching school tenant membership.",
    );
  }

  return permission;
}

// Deliberately does NOT pass moduleSlug - membership.manage is a
// platform-tier authorization concern that must keep working even for a
// tenant with no domain modules active yet, mirroring
// update_membership_assignment's own module-independence at the RPC layer.
export async function authorizeMembershipAssignment(tenantId: string) {
  const permission = await requirePermission({
    tenantId,
    permissionCode: MEMBERSHIP_PERMISSION_CODE,
    allowSetupTenant: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School tenant membership assignment requires a matching school tenant membership.",
    );
  }

  return permission;
}

function validationFailure(
  fieldErrors: Record<string, string[]>,
): StaffRecordActionState {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

function mapStaffRecordRpcError(message: string): StaffRecordActionState {
  if (message.includes("STAFF_RECORD_ALREADY_EXISTS")) {
    return fail(
      "VALIDATION_FAILED",
      "This membership already has a staff employment record.",
    );
  }

  if (message.includes("STAFF_RECORD_MEMBERSHIP_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid membership.", {
      fieldErrors: { membershipId: ["Choose a valid membership."] },
    });
  }

  if (message.includes("STAFF_RECORD_MEMBERSHIP_NOT_STAFF")) {
    return fail(
      "VALIDATION_FAILED",
      "This membership is a parent/guardian or student role and cannot have a staff employment record.",
    );
  }

  if (message.includes("STAFF_RECORD_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid staff record.", {
      fieldErrors: { id: ["Choose a valid staff record."] },
    });
  }

  if (message.includes("STAFF_RECORD_ALREADY_ARCHIVED")) {
    return fail("CONFLICT", "This staff record is already terminated.");
  }

  if (message.includes("STAFF_RECORD_NOT_ARCHIVED")) {
    return fail(
      "CONFLICT",
      "Mark this staff member terminated before deleting their employment record.",
    );
  }

  if (message.includes("STAFF_RECORD_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid school workspace.", {
      fieldErrors: {
        tenantId: ["Choose a valid school workspace."],
        tenantSlug: ["Choose a valid tenant route."],
      },
    });
  }

  if (
    message.includes("STAFF_RECORD_TENANT_SUSPENDED") ||
    message.includes("STAFF_RECORD_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }

  if (
    message.includes("STAFF_RECORD_FORBIDDEN") ||
    message.includes("STAFF_RECORD_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "School tenant staff records require a matching school tenant membership.",
    );
  }

  if (message.includes("STAFF_RECORD_MODULE_DISABLED")) {
    return fail("MODULE_DISABLED", "Records is not enabled for this tenant.");
  }

  if (message.includes("STAFF_RECORD_INVALID_PAYLOAD")) {
    return fail("VALIDATION_FAILED", "Check the highlighted fields.");
  }

  return fail("INTERNAL_ERROR", "The record could not be saved.");
}

function mapMembershipAssignmentRpcError(
  message: string,
): StaffRecordActionState {
  if (message.includes("MEMBERSHIP_ASSIGNMENT_SELF_FORBIDDEN")) {
    return fail(
      "FORBIDDEN",
      "You cannot change your own role or scope. Ask another administrator.",
    );
  }

  if (message.includes("MEMBERSHIP_ASSIGNMENT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid membership.");
  }

  if (message.includes("MEMBERSHIP_ASSIGNMENT_TARGET_NOT_ACTIVE")) {
    return fail(
      "CONFLICT",
      "This membership is not active and cannot be reassigned right now.",
    );
  }

  if (message.includes("MEMBERSHIP_ASSIGNMENT_INVALID_ROLE")) {
    return fail("VALIDATION_FAILED", "Choose a valid staff role.", {
      fieldErrors: { roleTemplateId: ["Choose a valid staff role."] },
    });
  }

  if (message.includes("MEMBERSHIP_ASSIGNMENT_INVALID_SCOPE")) {
    return fail(
      "VALIDATION_FAILED",
      "Choose valid academic levels and departments for this scope.",
    );
  }

  if (message.includes("MEMBERSHIP_ASSIGNMENT_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid school workspace.");
  }

  if (
    message.includes("MEMBERSHIP_ASSIGNMENT_TENANT_SUSPENDED") ||
    message.includes("MEMBERSHIP_ASSIGNMENT_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }

  if (
    message.includes("MEMBERSHIP_ASSIGNMENT_FORBIDDEN") ||
    message.includes("MEMBERSHIP_ASSIGNMENT_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "School tenant membership assignment requires a matching school tenant membership.",
    );
  }

  return fail("INTERNAL_ERROR", "The assignment could not be saved.");
}

function mapRemoveUnattachedStaffMembershipRpcError(
  message: string,
): StaffRecordActionState {
  if (message.includes("STAFF_MEMBERSHIP_REMOVAL_SELF_FORBIDDEN")) {
    return fail(
      "FORBIDDEN",
      "You cannot remove your own membership. Ask another administrator.",
    );
  }

  if (message.includes("STAFF_MEMBERSHIP_REMOVAL_HAS_EMPLOYMENT_RECORD")) {
    return fail(
      "CONFLICT",
      "This membership has an employment record attached. Archive and delete that record first.",
    );
  }

  if (message.includes("STAFF_MEMBERSHIP_REMOVAL_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid membership.", {
      fieldErrors: { membershipId: ["Choose a valid membership."] },
    });
  }

  if (message.includes("STAFF_MEMBERSHIP_REMOVAL_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid school workspace.", {
      fieldErrors: {
        tenantId: ["Choose a valid school workspace."],
        tenantSlug: ["Choose a valid tenant route."],
      },
    });
  }

  if (
    message.includes("STAFF_MEMBERSHIP_REMOVAL_TENANT_SUSPENDED") ||
    message.includes("STAFF_MEMBERSHIP_REMOVAL_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }

  if (
    message.includes("STAFF_MEMBERSHIP_REMOVAL_FORBIDDEN") ||
    message.includes("STAFF_MEMBERSHIP_REMOVAL_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "School tenant membership assignment requires a matching school tenant membership.",
    );
  }

  return fail("INTERNAL_ERROR", "The membership could not be removed.");
}

function rpcRow(data: unknown): StaffRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as StaffRpcRow).id === "string") {
    return row as StaffRpcRow;
  }
  return null;
}

export async function createStaff(
  _previousState: StaffRecordActionState,
  formData: FormData,
): Promise<StaffRecordActionState> {
  const parsed = createStaffSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    membershipId: formData.get("membershipId"),
    jobTitle: formData.get("jobTitle"),
    departmentId: formData.get("departmentId"),
    hireDate: formData.get("hireDate"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeStaffMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("create_staff_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_membership_id: parsed.data.membershipId,
    p_payload: {
      job_title: parsed.data.jobTitle,
      department_id: parsed.data.departmentId,
      hire_date: parsed.data.hireDate,
    },
  });

  if (error) {
    return mapStaffRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be saved.");
  }

  revalidatePath(staffPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Staff employment record created.");
}

export async function updateStaff(
  _previousState: StaffRecordActionState,
  formData: FormData,
): Promise<StaffRecordActionState> {
  const parsed = updateStaffSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
    jobTitle: formData.get("jobTitle"),
    departmentId: formData.get("departmentId"),
    hireDate: formData.get("hireDate"),
    employmentStatus: formData.get("employmentStatus"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeStaffMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_staff_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_payload: {
      job_title: parsed.data.jobTitle,
      department_id: parsed.data.departmentId,
      hire_date: parsed.data.hireDate,
      employment_status: parsed.data.employmentStatus,
    },
  });

  if (error) {
    return mapStaffRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be saved.");
  }

  revalidatePath(staffPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Staff employment record updated.");
}

export async function archiveStaff(
  _previousState: StaffRecordActionState,
  formData: FormData,
): Promise<StaffRecordActionState> {
  const parsed = archiveStaffSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeStaffMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("archive_staff_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
  });

  if (error) {
    return mapStaffRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be archived.");
  }

  revalidatePath(staffPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Staff employment record marked terminated.");
}

export async function bulkArchiveStaff(input: {
  tenantId: string;
  tenantSlug: string;
  ids: string[];
}): Promise<ActionResult<{ archivedCount: number; failedCount: number }>> {
  const parsed = bulkArchiveStaffSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Select at least one staff record.");
  }

  const permission = await authorizeStaffMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  let archivedCount = 0;
  let failedCount = 0;

  for (const id of parsed.data.ids) {
    const { data, error } = await supabase.rpc("archive_staff_record", {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_id: id,
    });

    if (error || !rpcRow(data)) {
      failedCount += 1;
      continue;
    }

    archivedCount += 1;
  }

  revalidatePath(staffPath(parsed.data.tenantSlug));

  if (archivedCount === 0) {
    return fail(
      "INTERNAL_ERROR",
      "None of the selected staff records could be marked terminated.",
    );
  }

  const message =
    failedCount > 0
      ? `${archivedCount} marked terminated, ${failedCount} could not be updated.`
      : `${archivedCount} staff record${archivedCount === 1 ? "" : "s"} marked terminated.`;

  return ok({ archivedCount, failedCount }, message);
}

export async function deleteStaff(
  _previousState: StaffRecordActionState,
  formData: FormData,
): Promise<StaffRecordActionState> {
  const parsed = deleteStaffSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeStaffMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("delete_staff_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
  });

  if (error) {
    return mapStaffRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be deleted.");
  }

  revalidatePath(staffPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Staff employment record permanently deleted.");
}

export async function removeUnattachedStaffMembership(
  _previousState: StaffRecordActionState,
  formData: FormData,
): Promise<StaffRecordActionState> {
  const parsed = removeUnattachedStaffMembershipSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    membershipId: formData.get("membershipId"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMembershipAssignment(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "remove_unattached_staff_membership",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_membership_id: parsed.data.membershipId,
    },
  );

  if (error) {
    return mapRemoveUnattachedStaffMembershipRpcError(error.message);
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id) {
    return fail("INTERNAL_ERROR", "The membership could not be removed.");
  }

  revalidatePath(staffPath(parsed.data.tenantSlug));

  return ok({ id: row.id as string }, "Staff member removed.");
}

export async function bulkRemoveUnattachedStaffMemberships(input: {
  tenantId: string;
  tenantSlug: string;
  membershipIds: string[];
}): Promise<ActionResult<{ removedCount: number; failedCount: number }>> {
  const parsed = bulkRemoveUnattachedStaffMembershipsSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Select at least one staff member.");
  }

  const permission = await authorizeMembershipAssignment(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  let removedCount = 0;
  let failedCount = 0;

  for (const membershipId of parsed.data.membershipIds) {
    const { data, error } = await supabase.rpc(
      "remove_unattached_staff_membership",
      {
        p_tenant_id: parsed.data.tenantId,
        p_tenant_slug: parsed.data.tenantSlug,
        p_membership_id: membershipId,
      },
    );

    const row = Array.isArray(data) ? data[0] : data;
    if (error || !row?.id) {
      failedCount += 1;
      continue;
    }

    removedCount += 1;
  }

  revalidatePath(staffPath(parsed.data.tenantSlug));

  if (removedCount === 0) {
    return fail(
      "INTERNAL_ERROR",
      "None of the selected staff members could be removed.",
    );
  }

  const message =
    failedCount > 0
      ? `${removedCount} removed, ${failedCount} could not be removed.`
      : `${removedCount} staff member${removedCount === 1 ? "" : "s"} removed.`;

  return ok({ removedCount, failedCount }, message);
}

export async function updateMembershipAssignment(
  _previousState: StaffRecordActionState,
  formData: FormData,
): Promise<StaffRecordActionState> {
  const parsed = updateMembershipAssignmentSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    membershipId: formData.get("membershipId"),
    roleTemplateId: formData.get("roleTemplateId"),
    academicLevelIds: formData.getAll("academicLevelIds"),
    departmentIds: formData.getAll("departmentIds"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMembershipAssignment(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const scope: Record<string, unknown> = {};
  if (parsed.data.academicLevelIds.length > 0) {
    scope.academicLevelIds = parsed.data.academicLevelIds;
  }
  if (parsed.data.departmentIds.length > 0) {
    scope.departmentIds = parsed.data.departmentIds;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_membership_assignment", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_membership_id: parsed.data.membershipId,
    p_role_template_id: parsed.data.roleTemplateId,
    p_scope: scope,
  });

  if (error) {
    return mapMembershipAssignmentRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The assignment could not be saved.");
  }

  revalidatePath(staffPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Role and scope updated.");
}
