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
import type { GuardianRecordActionState } from "@/features/records/guardian-action-states";
import {
  resolveGuardianAccountDecision,
  type GuardianAccountRequirement,
} from "@/features/records/guardian-account-policy";
import {
  deliverGuardianInvitation,
  type GuardianInvitationDeliveryResult,
} from "@/features/records/guardian-invitation-service";
import {
  archiveGuardianSchema,
  bulkArchiveGuardianSchema,
  bulkCreateGuardianAccountsSchema,
  createGuardianSchema,
  deleteGuardianSchema,
  linkStudentGuardianSchema,
  possibleGuardianMatchQuerySchema,
  unlinkStudentGuardianSchema,
  updateGuardianSchema,
} from "@/features/records/guardian-schemas";
import {
  findPossibleGuardianMatches,
  listGuardiansByIds,
  type PossibleGuardianMatch,
} from "@/features/records/guardian-queries";

const PERMISSION_CODE = "records.guardian.manage";
const MODULE_SLUG = "records";

type GuardianRpcRow = { id: string };

function guardiansPath(tenantSlug: string) {
  return `/${tenantSlug}/records/guardians`;
}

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
  placement: { academicLevelId: string | null; departmentId: string | null },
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

// Guardian-level actions (create/update/archive) intentionally skip a
// TS-layer scope precheck: a guardian's scope is derived from its linked
// students (has_guardian_scope enumerates every link), not from columns on
// the guardian payload itself, so a TS-side equivalent would require
// fetching every link first purely for a UX fast-fail. The RPC remains the
// sole, always-enforced scope authority regardless (same reasoning already
// accepted for archiveStudent's identical omission).
async function authorizeGuardianMutation(tenantId: string) {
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
      "School tenant guardian records require a matching school tenant membership.",
    );
  }

  return permission;
}

// Link/unlink actions operate on a specific student, so the TS-layer
// precheck mirrors createStudent/updateStudent's pattern exactly: fetch that
// student's placement and check it against the actor's scope before calling
// the RPC. The RPC re-verifies unconditionally either way.
async function authorizeLinkMutation(
  tenantId: string,
  placement: { academicLevelId: string | null; departmentId: string | null },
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
      "School tenant guardian records require a matching school tenant membership.",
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

async function readGuardianAccountRequirement(
  tenantId: string,
): Promise<GuardianAccountRequirement | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("tenants")
    .select("parent_account_requirement")
    .eq("id", tenantId)
    .single();

  if (error) {
    return null;
  }

  const requirement = data.parent_account_requirement;
  return requirement === "required" ||
    requirement === "optional" ||
    requirement === "disabled"
    ? requirement
    : null;
}

async function guardianHasAccount(tenantId: string, guardianId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("guardian_accounts")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("guardian_id", guardianId)
    .maybeSingle();

  if (error) {
    return null;
  }

  return Boolean(data);
}

function auditActionForGuardianInvitation(
  result: GuardianInvitationDeliveryResult,
) {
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

function auditOutcomeForGuardianInvitation(
  result: GuardianInvitationDeliveryResult,
) {
  if (result.outcome === "failed") {
    return AUDIT_OUTCOMES.FAILURE;
  }

  if (result.outcome === "unknown") {
    return AUDIT_OUTCOMES.PENDING;
  }

  return AUDIT_OUTCOMES.SUCCESS;
}

// Exported for reuse by resendGuardianAccountInvitation
// (account-management-actions.ts) - mirrors deliverAndAuditStudentAccount
// exactly.
export async function deliverAndAuditGuardianAccount(input: {
  permission: Awaited<
    ReturnType<typeof authorizeGuardianMutation>
  > extends infer T
    ? T extends { ok: true; data: infer D }
      ? D
      : never
    : never;
  tenantSlug: string;
  tenantId: string;
  guardianId: string;
  email: string;
  displayName: string;
}) {
  const deliveryResult = await deliverGuardianInvitation({
    actorProfileId: input.permission.actor.profileId,
    data: {
      tenantId: input.tenantId,
      tenantSlug: input.tenantSlug,
      guardianId: input.guardianId,
      email: input.email,
      displayName: input.displayName,
    },
  });

  if (!deliveryResult.ok) {
    return deliveryResult;
  }

  const auditResult = await recordAuditEvent({
    context: input.permission,
    action: auditActionForGuardianInvitation(deliveryResult.data),
    entityType: AUDIT_ENTITY_TYPES.MEMBERSHIP,
    entityId: deliveryResult.data.membershipId,
    outcome: auditOutcomeForGuardianInvitation(deliveryResult.data),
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
      guardianId: input.guardianId,
      attemptNumber: deliveryResult.data.attemptNumber,
      deliveryPath: deliveryResult.data.deliveryPath,
    },
    critical: true,
  });

  if (!auditResult.ok) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "The guardian account invitation state changed, but its audit event could not be recorded.",
    );
  }

  return deliveryResult;
}

function validEmail(value: string | null): value is string {
  return Boolean(value && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value));
}

function validationFailure(
  fieldErrors: Record<string, string[]>,
): GuardianRecordActionState {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

function mapGuardianRecordRpcError(message: string): GuardianRecordActionState {
  if (message.includes("GUARDIAN_RECORD_LINK_ALREADY_EXISTS")) {
    return fail(
      "VALIDATION_FAILED",
      "This guardian is already linked to this student.",
    );
  }

  if (message.includes("GUARDIAN_RECORD_LINK_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid student-guardian link.");
  }

  if (message.includes("GUARDIAN_RECORD_STUDENT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid student.", {
      fieldErrors: { studentId: ["Choose a valid student."] },
    });
  }

  if (message.includes("GUARDIAN_RECORD_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid guardian record.", {
      fieldErrors: { id: ["Choose a valid guardian record."] },
    });
  }

  if (message.includes("GUARDIAN_RECORD_ALREADY_ARCHIVED")) {
    return fail("CONFLICT", "This guardian record is already archived.");
  }

  if (message.includes("GUARDIAN_RECORD_NOT_ARCHIVED")) {
    return fail("CONFLICT", "Archive this guardian record before deleting it.");
  }

  if (message.includes("GUARDIAN_RECORD_SCOPE_DENIED")) {
    return fail(
      "SCOPE_DENIED",
      "This guardian or student is outside your assigned academic scope.",
    );
  }

  if (message.includes("GUARDIAN_RECORD_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid school workspace.", {
      fieldErrors: {
        tenantId: ["Choose a valid school workspace."],
        tenantSlug: ["Choose a valid tenant route."],
      },
    });
  }

  if (
    message.includes("GUARDIAN_RECORD_TENANT_SUSPENDED") ||
    message.includes("GUARDIAN_RECORD_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }

  if (
    message.includes("GUARDIAN_RECORD_FORBIDDEN") ||
    message.includes("GUARDIAN_RECORD_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "School tenant guardian records require a matching school tenant membership.",
    );
  }

  if (message.includes("GUARDIAN_RECORD_MODULE_DISABLED")) {
    return fail("MODULE_DISABLED", "Records is not enabled for this tenant.");
  }

  if (message.includes("GUARDIAN_RECORD_INVALID_PAYLOAD")) {
    return fail("VALIDATION_FAILED", "Check the highlighted fields.");
  }

  return fail("INTERNAL_ERROR", "The record could not be saved.");
}

function rpcRow(data: unknown): GuardianRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as GuardianRpcRow).id === "string") {
    return row as GuardianRpcRow;
  }
  return null;
}

export async function createGuardian(
  _previousState: GuardianRecordActionState,
  formData: FormData,
): Promise<GuardianRecordActionState> {
  const parsed = createGuardianSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    email: formData.get("email"),
    phone: formData.get("phone"),
    requestAccount: formData.get("requestAccount"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeGuardianMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const requirement = await readGuardianAccountRequirement(
    parsed.data.tenantId,
  );
  if (!requirement) {
    return fail(
      "INTERNAL_ERROR",
      "The guardian account setting could not be read.",
    );
  }
  const accountDecision = resolveGuardianAccountDecision(
    requirement,
    parsed.data.requestAccount,
  );
  if (accountDecision.kind === "create" && !validEmail(parsed.data.email)) {
    return validationFailure({
      email: ["Add an email address to create a guardian account."],
    });
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("create_guardian_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_payload: {
      first_name: parsed.data.firstName,
      last_name: parsed.data.lastName,
      email: parsed.data.email,
      phone: parsed.data.phone,
    },
  });

  if (error) {
    return mapGuardianRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be saved.");
  }

  revalidatePath(guardiansPath(parsed.data.tenantSlug));

  if (accountDecision.kind === "reject") {
    return ok(
      { id: row.id },
      `Guardian record created. ${accountDecision.reason}`,
    );
  }

  if (accountDecision.kind === "skip") {
    return ok({ id: row.id }, "Guardian record created.");
  }

  const accountEmail = parsed.data.email;
  if (!validEmail(accountEmail)) {
    return validationFailure({
      email: ["Add an email address to create a guardian account."],
    });
  }

  const invitation = await deliverAndAuditGuardianAccount({
    permission: permission.data,
    tenantSlug: parsed.data.tenantSlug,
    tenantId: parsed.data.tenantId,
    guardianId: row.id,
    email: accountEmail,
    displayName: `${parsed.data.firstName} ${parsed.data.lastName}`,
  });

  if (!invitation.ok) {
    return ok(
      { id: row.id },
      `Guardian record created, but the account invitation could not be sent. ${invitation.error.message}`,
    );
  }

  if (invitation.data.outcome === "failed") {
    return ok(
      { id: row.id },
      "Guardian record created, but the account invitation could not be sent. You can retry later.",
    );
  }

  if (invitation.data.outcome === "unknown") {
    return ok(
      { id: row.id },
      "Guardian record created. The account invitation outcome could not be confirmed; refresh before retrying.",
    );
  }

  return ok(
    { id: row.id },
    "Guardian record created and account invitation sent.",
  );
}

export async function updateGuardian(
  _previousState: GuardianRecordActionState,
  formData: FormData,
): Promise<GuardianRecordActionState> {
  const parsed = updateGuardianSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    email: formData.get("email"),
    phone: formData.get("phone"),
    status: formData.get("status"),
    requestAccount: formData.get("requestAccount"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeGuardianMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const requirement = await readGuardianAccountRequirement(
    parsed.data.tenantId,
  );
  if (!requirement) {
    return fail(
      "INTERNAL_ERROR",
      "The guardian account setting could not be read.",
    );
  }
  let accountDecision = resolveGuardianAccountDecision(
    requirement,
    parsed.data.requestAccount,
  );
  const existingAccount = await guardianHasAccount(
    parsed.data.tenantId,
    parsed.data.id,
  );
  if (existingAccount === null) {
    return fail(
      "INTERNAL_ERROR",
      "The guardian account state could not be read.",
    );
  }
  if (existingAccount) {
    accountDecision = { kind: "skip" };
  }
  if (accountDecision.kind === "create" && !validEmail(parsed.data.email)) {
    return validationFailure({
      email: ["Add an email address to create a guardian account."],
    });
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_guardian_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_payload: {
      first_name: parsed.data.firstName,
      last_name: parsed.data.lastName,
      email: parsed.data.email,
      phone: parsed.data.phone,
      status: parsed.data.status,
    },
  });

  if (error) {
    return mapGuardianRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be saved.");
  }

  revalidatePath(guardiansPath(parsed.data.tenantSlug));

  if (accountDecision.kind === "reject") {
    return ok(
      { id: row.id },
      `Guardian record updated. ${accountDecision.reason}`,
    );
  }

  if (accountDecision.kind === "skip") {
    return ok({ id: row.id }, "Guardian record updated.");
  }

  const accountEmail = parsed.data.email;
  if (!validEmail(accountEmail)) {
    return validationFailure({
      email: ["Add an email address to create a guardian account."],
    });
  }

  const invitation = await deliverAndAuditGuardianAccount({
    permission: permission.data,
    tenantSlug: parsed.data.tenantSlug,
    tenantId: parsed.data.tenantId,
    guardianId: row.id,
    email: accountEmail,
    displayName: `${parsed.data.firstName} ${parsed.data.lastName}`,
  });

  if (!invitation.ok) {
    return ok(
      { id: row.id },
      `Guardian record updated, but the account invitation could not be sent. ${invitation.error.message}`,
    );
  }

  if (invitation.data.outcome === "failed") {
    return ok(
      { id: row.id },
      "Guardian record updated, but the account invitation could not be sent. You can retry later.",
    );
  }

  if (invitation.data.outcome === "unknown") {
    return ok(
      { id: row.id },
      "Guardian record updated. The account invitation outcome could not be confirmed; refresh before retrying.",
    );
  }

  return ok(
    { id: row.id },
    "Guardian record updated and account invitation sent.",
  );
}

export async function archiveGuardian(
  _previousState: GuardianRecordActionState,
  formData: FormData,
): Promise<GuardianRecordActionState> {
  const parsed = archiveGuardianSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeGuardianMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("archive_guardian_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
  });

  if (error) {
    return mapGuardianRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be archived.");
  }

  revalidatePath(guardiansPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Guardian record archived.");
}

export async function bulkArchiveGuardians(input: {
  tenantId: string;
  tenantSlug: string;
  ids: string[];
}): Promise<ActionResult<{ archivedCount: number; failedCount: number }>> {
  const parsed = bulkArchiveGuardianSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Select at least one guardian.");
  }

  const permission = await authorizeGuardianMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  let archivedCount = 0;
  let failedCount = 0;

  for (const id of parsed.data.ids) {
    const { data, error } = await supabase.rpc("archive_guardian_record", {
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

  revalidatePath(guardiansPath(parsed.data.tenantSlug));

  if (archivedCount === 0) {
    return fail(
      "INTERNAL_ERROR",
      "None of the selected guardians could be archived.",
    );
  }

  const message =
    failedCount > 0
      ? `${archivedCount} archived, ${failedCount} could not be updated.`
      : `${archivedCount} guardian${archivedCount === 1 ? "" : "s"} archived.`;

  return ok({ archivedCount, failedCount }, message);
}

// User-requested: mirrors bulkArchiveGuardians' exact shape. Reuses the
// same selection set the table's checkboxes already build for archiving -
// no second selection UI. Per-guardian eligibility (already has an
// account, no email on file, archived) is resolved server-side and
// reported back as skippedCount rather than surfaced as individual field
// errors, since a bulk action has no per-row form to attach them to.
export async function bulkCreateGuardianAccounts(input: {
  tenantId: string;
  tenantSlug: string;
  ids: string[];
}): Promise<
  ActionResult<{
    createdCount: number;
    skippedCount: number;
    failedCount: number;
  }>
> {
  const parsed = bulkCreateGuardianAccountsSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Select at least one guardian.");
  }

  const permission = await authorizeGuardianMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const requirement = await readGuardianAccountRequirement(
    parsed.data.tenantId,
  );
  if (!requirement) {
    return fail(
      "INTERNAL_ERROR",
      "The guardian account setting could not be read.",
    );
  }
  if (requirement === "disabled") {
    return fail(
      "VALIDATION_FAILED",
      "This tenant does not allow guardian login accounts.",
    );
  }

  let guardians: Awaited<ReturnType<typeof listGuardiansByIds>>;
  try {
    guardians = await listGuardiansByIds(parsed.data.tenantId, parsed.data.ids);
  } catch {
    return fail("INTERNAL_ERROR", "The selected guardians could not be read.");
  }

  let createdCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (const guardian of guardians) {
    if (guardian.status === "archived" || !validEmail(guardian.email)) {
      skippedCount += 1;
      continue;
    }

    const hasAccount = await guardianHasAccount(
      parsed.data.tenantId,
      guardian.id,
    );
    if (hasAccount !== false) {
      // Treats an unreadable account-state (null) the same as "already
      // has one" - safer to skip than to risk a duplicate invitation
      // attempt on a guardian whose state couldn't be confirmed.
      skippedCount += 1;
      continue;
    }

    const invitation = await deliverAndAuditGuardianAccount({
      permission: permission.data,
      tenantSlug: parsed.data.tenantSlug,
      tenantId: parsed.data.tenantId,
      guardianId: guardian.id,
      email: guardian.email,
      displayName: `${guardian.firstName} ${guardian.lastName}`,
    });

    if (!invitation.ok || invitation.data.outcome !== "confirmed") {
      failedCount += 1;
      continue;
    }

    createdCount += 1;
  }

  revalidatePath(guardiansPath(parsed.data.tenantSlug));

  if (createdCount === 0 && failedCount === 0) {
    return fail(
      "VALIDATION_FAILED",
      "None of the selected guardians were eligible for a new account (already have one, have no email on file, or are archived).",
    );
  }

  const parts = [
    `${createdCount} account${createdCount === 1 ? "" : "s"} created`,
  ];
  if (skippedCount > 0) {
    parts.push(`${skippedCount} skipped`);
  }
  if (failedCount > 0) {
    parts.push(`${failedCount} could not be sent`);
  }

  return ok(
    { createdCount, skippedCount, failedCount },
    parts.join(", ") + ".",
  );
}

export async function deleteGuardian(
  _previousState: GuardianRecordActionState,
  formData: FormData,
): Promise<GuardianRecordActionState> {
  const parsed = deleteGuardianSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    id: formData.get("id"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeGuardianMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("delete_guardian_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
  });

  if (error) {
    return mapGuardianRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The record could not be deleted.");
  }

  revalidatePath(guardiansPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Guardian record permanently deleted.");
}

export async function linkStudentGuardian(
  _previousState: GuardianRecordActionState,
  formData: FormData,
): Promise<GuardianRecordActionState> {
  const parsed = linkStudentGuardianSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    studentId: formData.get("studentId"),
    guardianId: formData.get("guardianId"),
    relationshipLabel: formData.get("relationshipLabel"),
    isPrimaryContact: formData.get("isPrimaryContact"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const supabase = await createServerSupabaseClient();
  const { data: student, error: studentError } = await supabase
    .from("students")
    .select("id, academic_level_id, department_id")
    .eq("id", parsed.data.studentId)
    .eq("tenant_id", parsed.data.tenantId)
    .maybeSingle();

  if (studentError || !student) {
    return fail("VALIDATION_FAILED", "Choose a valid student.", {
      fieldErrors: { studentId: ["Choose a valid student."] },
    });
  }

  const permission = await authorizeLinkMutation(parsed.data.tenantId, {
    academicLevelId: student.academic_level_id,
    departmentId: student.department_id,
  });
  if (!permission.ok) {
    return permission;
  }

  const { data, error } = await supabase.rpc("link_student_guardian", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_student_id: parsed.data.studentId,
    p_guardian_id: parsed.data.guardianId,
    p_relationship_label: parsed.data.relationshipLabel,
    p_is_primary_contact: parsed.data.isPrimaryContact,
  });

  if (error) {
    return mapGuardianRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The link could not be saved.");
  }

  revalidatePath(guardiansPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Student linked to guardian.");
}

export async function unlinkStudentGuardian(
  _previousState: GuardianRecordActionState,
  formData: FormData,
): Promise<GuardianRecordActionState> {
  const parsed = unlinkStudentGuardianSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    linkId: formData.get("linkId"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const supabase = await createServerSupabaseClient();
  const { data: link, error: linkError } = await supabase
    .from("student_guardians")
    .select("id, students ( id, academic_level_id, department_id )")
    .eq("id", parsed.data.linkId)
    .eq("tenant_id", parsed.data.tenantId)
    .maybeSingle();

  if (linkError || !link) {
    return fail("VALIDATION_FAILED", "Choose a valid student-guardian link.");
  }

  const linkedStudent = (
    link as unknown as {
      students: {
        id: string;
        academic_level_id: string | null;
        department_id: string | null;
      } | null;
    }
  ).students;

  const permission = await authorizeLinkMutation(parsed.data.tenantId, {
    academicLevelId: linkedStudent?.academic_level_id ?? null,
    departmentId: linkedStudent?.department_id ?? null,
  });
  if (!permission.ok) {
    return permission;
  }

  const { data, error } = await supabase.rpc("unlink_student_guardian", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_link_id: parsed.data.linkId,
  });

  if (error) {
    return mapGuardianRecordRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The link could not be removed.");
  }

  revalidatePath(guardiansPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Student unlinked from guardian.");
}

// Pure read for AC2's "possible duplicate" panel - called directly from a
// Client Component (not via useActionState/<form action>), so it returns a
// plain match array rather than an ActionResult. Still re-verifies tenant
// membership + records.guardian.read before querying, exactly like every
// other server boundary in this feature.
export async function searchPossibleGuardianMatches(
  tenantId: string,
  tenantSlug: string,
  candidate: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
  },
): Promise<PossibleGuardianMatch[]> {
  const parsed = possibleGuardianMatchQuerySchema.safeParse({
    tenantId,
    tenantSlug,
    ...candidate,
  });

  if (!parsed.success) {
    return [];
  }

  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
    permissionCode: PERMISSION_CODE,
    moduleSlug: MODULE_SLUG,
    allowSetupTenant: true,
  });

  if (!permission.ok || permission.data.actor.isPlatformActor) {
    return [];
  }

  return findPossibleGuardianMatches(parsed.data.tenantId, {
    firstName: parsed.data.firstName,
    lastName: parsed.data.lastName,
    email: parsed.data.email,
    phone: parsed.data.phone,
  });
}
