"use server";

import { revalidatePath } from "next/cache";

import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  AUDIT_MODULE_SLUGS,
  AUDIT_OUTCOMES,
} from "@/lib/audit/events";
import { recordAuditEvent } from "@/lib/audit/record-event";
import { requirePermission } from "@/lib/authorization/permissions";
import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { StudentRecordActionState } from "@/features/records/action-states";
import {
  resolveStudentAccountDecision,
  type StudentAccountRequirement,
} from "@/features/records/student-account-policy";
import {
  deliverStudentInvitation,
  type StudentInvitationDeliveryResult,
} from "@/features/records/student-invitation-service";
import {
  archiveStudentSchema,
  bulkArchiveStudentSchema,
  createStudentSchema,
  deleteStudentSchema,
  updateStudentSchema,
} from "@/features/records/schemas";

const PERMISSION_CODE = "records.student.manage";
const MODULE_SLUG = "records";

type StudentRpcRow = { id: string };
type StudentPlacementScope = {
  academicLevelId: string | null;
  departmentId: string | null;
};

function studentsPath(tenantSlug: string) {
  return `/${tenantSlug}/records/students`;
}

// Only include a scope key when the field is actually set - an empty scope
// object skips the check entirely (requirePermission/hasRequiredScope treat
// {} as "no restriction requested"), matching the RPC's own treatment of an
// unrestricted actor. The RPC re-verifies scope unconditionally regardless of
// what this pre-check decides, so this is a UX fast-fail, not the security
// boundary.
function scopeValueAllows(grantedValue: unknown, value: string | null) {
  if (grantedValue === "*" || grantedValue === true) {
    return true;
  }

  if (!value) {
    return false;
  }

  if (Array.isArray(grantedValue)) {
    return grantedValue.includes(value);
  }

  return grantedValue === value;
}

function hasStudentPlacementScope(
  membershipScope: Record<string, unknown>,
  placement: StudentPlacementScope,
) {
  if (
    membershipScope.academicLevelIds === undefined &&
    membershipScope.departmentIds === undefined
  ) {
    return true;
  }

  return (
    scopeValueAllows(
      membershipScope.academicLevelIds,
      placement.academicLevelId,
    ) || scopeValueAllows(membershipScope.departmentIds, placement.departmentId)
  );
}

export async function authorizeMutation(
  tenantId: string,
  placement: StudentPlacementScope,
) {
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
      "School tenant student records require a matching school tenant membership.",
    );
  }

  if (!hasStudentPlacementScope(permission.data.membership.scope, placement)) {
    return fail(
      "SCOPE_DENIED",
      "This student is outside your assigned academic scope.",
    );
  }

  return permission;
}

function validationFailure(
  fieldErrors: Record<string, string[]>,
): StudentRecordActionState {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

function mapStudentRecordRpcError(message: string): StudentRecordActionState {
  if (message.includes("STUDENT_RECORD_DUPLICATE_ADMISSION_NUMBER")) {
    return fail(
      "VALIDATION_FAILED",
      "A student with this admission number already exists.",
      {
        fieldErrors: {
          admissionNumber: [
            "A student with this admission number already exists.",
          ],
        },
      },
    );
  }

  if (message.includes("STUDENT_RECORD_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid student record.", {
      fieldErrors: { id: ["Choose a valid student record."] },
    });
  }

  if (message.includes("STUDENT_RECORD_ALREADY_ARCHIVED")) {
    return fail("CONFLICT", "This student record is already archived.");
  }

  if (message.includes("STUDENT_RECORD_NOT_ARCHIVED")) {
    return fail("CONFLICT", "Archive this student record before deleting it.");
  }

  if (message.includes("STUDENT_RECORD_HAS_ACCOUNT")) {
    return fail(
      "CONFLICT",
      "This student has a login account. Remove their account access before deleting the record.",
    );
  }

  if (message.includes("STUDENT_RECORD_SCOPE_DENIED")) {
    return fail(
      "SCOPE_DENIED",
      "This student is outside your assigned academic scope.",
    );
  }

  if (message.includes("STUDENT_RECORD_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid school workspace.", {
      fieldErrors: {
        tenantId: ["Choose a valid school workspace."],
        tenantSlug: ["Choose a valid tenant route."],
      },
    });
  }

  if (
    message.includes("STUDENT_RECORD_TENANT_SUSPENDED") ||
    message.includes("STUDENT_RECORD_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }

  if (message.includes("STUDENT_RECORD_MODULE_DISABLED")) {
    return fail(
      "MODULE_DISABLED",
      "Student records are not enabled for this workspace.",
    );
  }

  if (message.includes("STUDENT_RECORD_INVALID_PLACEMENT")) {
    return fail(
      "VALIDATION_FAILED",
      "Choose an active academic level or department from this workspace.",
      {
        fieldErrors: {
          academicLevelId: [
            "Choose an active academic level from this workspace.",
          ],
          departmentId: ["Choose an active department from this workspace."],
        },
      },
    );
  }

  if (
    message.includes("STUDENT_RECORD_FORBIDDEN") ||
    message.includes("STUDENT_RECORD_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "School tenant student records require a matching school tenant membership.",
    );
  }

  if (message.includes("STUDENT_RECORD_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "The record was not saved because the audit module could not be resolved.",
    );
  }

  if (message.includes("STUDENT_RECORD_INVALID_PAYLOAD")) {
    return fail("VALIDATION_FAILED", "Check the highlighted fields.");
  }

  return fail("INTERNAL_ERROR", "The record could not be saved.");
}

function rpcRow(data: unknown): StudentRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as StudentRpcRow).id === "string") {
    return row as StudentRpcRow;
  }
  return null;
}

function validEmail(value: string | null): value is string {
  return Boolean(value && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value));
}

function auditActionFor(result: StudentInvitationDeliveryResult) {
  if (result.outcome === "failed") {
    return AUDIT_ACTIONS.MEMBERSHIP_INVITATION_FAILED;
  }

  if (result.outcome === "unknown") {
    return AUDIT_ACTIONS.MEMBERSHIP_INVITATION_OUTCOME_UNKNOWN;
  }

  return result.previousInvitationStatus === "not_sent"
    ? AUDIT_ACTIONS.MEMBERSHIP_INVITATION_SENT
    : AUDIT_ACTIONS.MEMBERSHIP_INVITATION_RETRIED;
}

function auditOutcomeFor(result: StudentInvitationDeliveryResult) {
  if (result.outcome === "failed") {
    return AUDIT_OUTCOMES.FAILURE;
  }

  if (result.outcome === "unknown") {
    return AUDIT_OUTCOMES.PENDING;
  }

  return AUDIT_OUTCOMES.SUCCESS;
}

async function readStudentAccountRequirement(
  tenantId: string,
): Promise<StudentAccountRequirement | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("tenants")
    .select("student_account_requirement")
    .eq("id", tenantId)
    .single();

  if (error) {
    return null;
  }

  const requirement = data.student_account_requirement;
  return requirement === "required" ||
    requirement === "optional" ||
    requirement === "disabled"
    ? requirement
    : null;
}

async function studentHasAccount(tenantId: string, studentId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("student_accounts")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("student_id", studentId)
    .maybeSingle();

  if (error) {
    return null;
  }

  return Boolean(data);
}

// Exported for reuse by resendStudentAccountInvitation
// (account-management-actions.ts) - resending is just re-running the exact
// same idempotent delivery+audit path createStudent/updateStudent already
// use (deliverStudentInvitation distinguishes a first send from a retry
// itself, see claim_student_invitation_attempt), not a separate mechanism.
export async function deliverAndAuditStudentAccount(input: {
  permission: Awaited<ReturnType<typeof authorizeMutation>> extends infer T
    ? T extends { ok: true; data: infer D }
      ? D
      : never
    : never;
  tenantSlug: string;
  tenantId: string;
  studentId: string;
  email: string;
  displayName: string;
}) {
  const deliveryResult = await deliverStudentInvitation({
    actorProfileId: input.permission.actor.profileId,
    data: {
      tenantId: input.tenantId,
      tenantSlug: input.tenantSlug,
      studentId: input.studentId,
      email: input.email,
      displayName: input.displayName,
    },
  });

  if (!deliveryResult.ok) {
    return deliveryResult;
  }

  const auditResult = await recordAuditEvent({
    context: input.permission,
    action: auditActionFor(deliveryResult.data),
    entityType: AUDIT_ENTITY_TYPES.MEMBERSHIP,
    entityId: deliveryResult.data.membershipId,
    outcome: auditOutcomeFor(deliveryResult.data),
    moduleSlug: AUDIT_MODULE_SLUGS.PLATFORM,
    previousValues: {
      invitationStatus: deliveryResult.data.previousInvitationStatus,
    },
    newValues: {
      invitationStatus: deliveryResult.data.invitationStatus,
      outcome: deliveryResult.data.outcome,
    },
    data: {
      tenantId: input.tenantId,
      studentId: input.studentId,
      attemptNumber: deliveryResult.data.attemptNumber,
      deliveryPath: deliveryResult.data.deliveryPath,
    },
    critical: true,
  });

  if (!auditResult.ok) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "The student account invitation state changed, but its audit event could not be recorded.",
    );
  }

  return deliveryResult;
}

export async function createStudent(
  _previousState: StudentRecordActionState,
  formData: FormData,
): Promise<StudentRecordActionState> {
  const parsed = createStudentSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    admissionNumber: formData.get("admissionNumber"),
    dateOfBirth: formData.get("dateOfBirth"),
    gender: formData.get("gender"),
    academicLevelId: formData.get("academicLevelId"),
    departmentId: formData.get("departmentId"),
    requestAccount: formData.get("requestAccount"),
    accountEmail: formData.get("accountEmail"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(parsed.data.tenantId, {
    academicLevelId: parsed.data.academicLevelId,
    departmentId: parsed.data.departmentId,
  });
  if (!permission.ok) {
    return permission;
  }

  const requirement = await readStudentAccountRequirement(parsed.data.tenantId);
  if (!requirement) {
    return fail(
      "INTERNAL_ERROR",
      "The student account setting could not be read.",
    );
  }
  const accountDecision = resolveStudentAccountDecision(
    requirement,
    parsed.data.requestAccount,
  );
  if (
    accountDecision.kind === "create" &&
    !validEmail(parsed.data.accountEmail)
  ) {
    return validationFailure({
      accountEmail: ["Enter a valid email address for this student account."],
    });
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("create_student_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_payload: {
      first_name: parsed.data.firstName,
      last_name: parsed.data.lastName,
      admission_number: parsed.data.admissionNumber,
      date_of_birth: parsed.data.dateOfBirth,
      gender: parsed.data.gender,
      academic_level_id: parsed.data.academicLevelId,
      department_id: parsed.data.departmentId,
    },
  });

  if (error) {
    return mapStudentRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be saved.");
  }

  revalidatePath(studentsPath(parsed.data.tenantSlug));

  if (accountDecision.kind === "reject") {
    return ok(
      { id: row.id },
      `Student record created. ${accountDecision.reason}`,
    );
  }

  if (accountDecision.kind === "skip") {
    return ok({ id: row.id }, "Student record created.");
  }

  const accountEmail = parsed.data.accountEmail;
  if (!validEmail(accountEmail)) {
    return validationFailure({
      accountEmail: ["Enter a valid email address for this student account."],
    });
  }

  const invitation = await deliverAndAuditStudentAccount({
    permission: permission.data,
    tenantSlug: parsed.data.tenantSlug,
    tenantId: parsed.data.tenantId,
    studentId: row.id,
    email: accountEmail,
    displayName: `${parsed.data.firstName} ${parsed.data.lastName}`,
  });

  if (!invitation.ok) {
    return ok(
      { id: row.id },
      `Student record created, but the account invitation could not be sent. ${invitation.error.message}`,
    );
  }

  if (invitation.data.outcome === "failed") {
    return ok(
      { id: row.id },
      "Student record created, but the account invitation could not be sent. You can retry later.",
    );
  }

  if (invitation.data.outcome === "unknown") {
    return ok(
      { id: row.id },
      "Student record created. The account invitation outcome could not be confirmed; refresh before retrying.",
    );
  }

  return ok(
    { id: row.id },
    "Student record created and account invitation sent.",
  );
}

export async function updateStudent(
  _previousState: StudentRecordActionState,
  formData: FormData,
): Promise<StudentRecordActionState> {
  const parsed = updateStudentSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    admissionNumber: formData.get("admissionNumber"),
    dateOfBirth: formData.get("dateOfBirth"),
    gender: formData.get("gender"),
    academicLevelId: formData.get("academicLevelId"),
    departmentId: formData.get("departmentId"),
    status: formData.get("status"),
    requestAccount: formData.get("requestAccount"),
    accountEmail: formData.get("accountEmail"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(parsed.data.tenantId, {
    academicLevelId: parsed.data.academicLevelId,
    departmentId: parsed.data.departmentId,
  });
  if (!permission.ok) {
    return permission;
  }

  const requirement = await readStudentAccountRequirement(parsed.data.tenantId);
  if (!requirement) {
    return fail(
      "INTERNAL_ERROR",
      "The student account setting could not be read.",
    );
  }
  let accountDecision = resolveStudentAccountDecision(
    requirement,
    parsed.data.requestAccount,
  );
  const existingAccount = await studentHasAccount(
    parsed.data.tenantId,
    parsed.data.id,
  );
  if (existingAccount === null) {
    return fail(
      "INTERNAL_ERROR",
      "The student account state could not be read.",
    );
  }
  if (existingAccount) {
    accountDecision = { kind: "skip" };
  }
  if (
    accountDecision.kind === "create" &&
    !validEmail(parsed.data.accountEmail)
  ) {
    return validationFailure({
      accountEmail: ["Enter a valid email address for this student account."],
    });
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_student_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_payload: {
      first_name: parsed.data.firstName,
      last_name: parsed.data.lastName,
      admission_number: parsed.data.admissionNumber,
      date_of_birth: parsed.data.dateOfBirth,
      gender: parsed.data.gender,
      academic_level_id: parsed.data.academicLevelId,
      department_id: parsed.data.departmentId,
      status: parsed.data.status,
    },
  });

  if (error) {
    return mapStudentRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be saved.");
  }

  revalidatePath(studentsPath(parsed.data.tenantSlug));

  if (accountDecision.kind === "reject") {
    return ok(
      { id: row.id },
      `Student record updated. ${accountDecision.reason}`,
    );
  }

  if (accountDecision.kind === "skip") {
    return ok({ id: row.id }, "Student record updated.");
  }

  const accountEmail = parsed.data.accountEmail;
  if (!validEmail(accountEmail)) {
    return validationFailure({
      accountEmail: ["Enter a valid email address for this student account."],
    });
  }

  const invitation = await deliverAndAuditStudentAccount({
    permission: permission.data,
    tenantSlug: parsed.data.tenantSlug,
    tenantId: parsed.data.tenantId,
    studentId: row.id,
    email: accountEmail,
    displayName: `${parsed.data.firstName} ${parsed.data.lastName}`,
  });

  if (!invitation.ok) {
    return ok(
      { id: row.id },
      `Student record updated, but the account invitation could not be sent. ${invitation.error.message}`,
    );
  }

  if (invitation.data.outcome === "failed") {
    return ok(
      { id: row.id },
      "Student record updated, but the account invitation could not be sent. You can retry later.",
    );
  }

  if (invitation.data.outcome === "unknown") {
    return ok(
      { id: row.id },
      "Student record updated. The account invitation outcome could not be confirmed; refresh before retrying.",
    );
  }

  return ok(
    { id: row.id },
    "Student record updated and account invitation sent.",
  );
}

export async function archiveStudent(
  _previousState: StudentRecordActionState,
  formData: FormData,
): Promise<StudentRecordActionState> {
  const parsed = archiveStudentSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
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
      "School tenant student records require a matching school tenant membership.",
    );
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("archive_student_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
  });

  if (error) {
    return mapStudentRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be archived.");
  }

  revalidatePath(studentsPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Student record archived.");
}

export async function bulkArchiveStudents(input: {
  tenantId: string;
  tenantSlug: string;
  ids: string[];
}): Promise<ActionResult<{ archivedCount: number; failedCount: number }>> {
  const parsed = bulkArchiveStudentSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Select at least one student.");
  }

  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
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
      "School tenant student records require a matching school tenant membership.",
    );
  }

  const supabase = await createServerSupabaseClient();
  let archivedCount = 0;
  let failedCount = 0;

  for (const id of parsed.data.ids) {
    const { data, error } = await supabase.rpc("archive_student_record", {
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

  revalidatePath(studentsPath(parsed.data.tenantSlug));

  if (archivedCount === 0) {
    return fail(
      "INTERNAL_ERROR",
      "None of the selected students could be archived.",
    );
  }

  const message =
    failedCount > 0
      ? `${archivedCount} archived, ${failedCount} could not be updated.`
      : `${archivedCount} student${archivedCount === 1 ? "" : "s"} archived.`;

  return ok({ archivedCount, failedCount }, message);
}

export async function deleteStudent(
  _previousState: StudentRecordActionState,
  formData: FormData,
): Promise<StudentRecordActionState> {
  const parsed = deleteStudentSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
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
      "School tenant student records require a matching school tenant membership.",
    );
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("delete_student_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
  });

  if (error) {
    return mapStudentRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be deleted.");
  }

  revalidatePath(studentsPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Student record permanently deleted.");
}
