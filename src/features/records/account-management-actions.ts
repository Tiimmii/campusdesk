"use server";

import { revalidatePath } from "next/cache";

import { fail, ok } from "@/lib/errors/action-result";
import { requirePermission } from "@/lib/authorization/permissions";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCanonicalAppUrl } from "@/lib/auth/app-url";
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  AUDIT_MODULE_SLUGS,
  AUDIT_OUTCOMES,
} from "@/lib/audit/events";
import { recordAuditEvent } from "@/lib/audit/record-event";
import {
  changeGuardianAccountEmailSchema,
  changeStaffAccountEmailSchema,
  changeStudentAccountEmailSchema,
  removeGuardianAccountSchema,
  removeStudentAccountSchema,
  resendGuardianAccountInvitationSchema,
  resendStudentAccountInvitationSchema,
  resetGuardianAccountPasswordSchema,
  resetStaffAccountPasswordSchema,
  resetStudentAccountPasswordSchema,
  restoreGuardianAccountAccessSchema,
  restoreStaffAccountAccessSchema,
  restoreStudentAccountAccessSchema,
  revokeGuardianAccountAccessSchema,
  revokeStaffAccountAccessSchema,
  revokeStudentAccountAccessSchema,
} from "@/features/records/account-management-schemas";
import {
  deleteAccountAuthUser,
  setAccountEmail,
  setAccountPassword,
} from "@/features/records/account-management-service";
import type {
  AccountManagementActionState,
  ResetAccountPasswordActionState,
} from "@/features/records/account-management-action-states";
import { deliverAndAuditStudentAccount } from "@/features/records/actions";
import { deliverAndAuditGuardianAccount } from "@/features/records/guardian-actions";

const PERMISSION_CODE = "identity.account.manage";

function studentsPath(tenantSlug: string) {
  return `/${tenantSlug}/records/students`;
}

function staffPath(tenantSlug: string) {
  return `/${tenantSlug}/records/staff`;
}

function guardiansPath(tenantSlug: string) {
  return `/${tenantSlug}/records/guardians`;
}

// identity.account.manage is platform-tier (no moduleSlug), mirroring
// authorizeMembershipAssignment's exact reasoning - must keep working
// regardless of which domain modules are active.
async function authorizeAccountManagement(tenantId: string) {
  const permission = await requirePermission({
    tenantId,
    permissionCode: PERMISSION_CODE,
    allowSetupTenant: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School tenant account management requires a matching school tenant membership.",
    );
  }

  return permission;
}

// No narrow return-type annotation - fail() already returns
// ActionResult<never>, which is structurally assignable to any
// ActionResult<T> (the ok:false branch never references T). Annotating
// this as AccountManagementActionState would wrongly prevent reuse at
// ResetAccountPasswordActionState call sites.
function validationFailure(fieldErrors: Record<string, string[]>) {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

function mapAccountManagementRpcError(message: string) {
  if (message.includes("ACCOUNT_MANAGEMENT_NO_ACCOUNT")) {
    return fail("CONFLICT", "This person does not have a login account.");
  }
  if (message.includes("ACCOUNT_MANAGEMENT_AUTH_USER_MISSING")) {
    return fail(
      "CONFLICT",
      "This account's invitation has not been completed yet, so it has no login to manage.",
    );
  }
  if (message.includes("ACCOUNT_MANAGEMENT_SELF_FORBIDDEN")) {
    return fail(
      "FORBIDDEN",
      "You cannot manage your own account through this tool - use the regular sign-in recovery flow instead.",
    );
  }
  if (message.includes("ACCOUNT_MANAGEMENT_SCOPE_DENIED")) {
    return fail(
      "SCOPE_DENIED",
      "This record is outside your assigned academic scope.",
    );
  }
  if (message.includes("ACCOUNT_MANAGEMENT_STUDENT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid student.");
  }
  if (message.includes("ACCOUNT_MANAGEMENT_GUARDIAN_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid guardian.");
  }
  if (message.includes("ACCOUNT_MANAGEMENT_NOT_REVOKED")) {
    return fail(
      "CONFLICT",
      "This account's access has not been revoked, so there is nothing to restore.",
    );
  }
  if (message.includes("ACCOUNT_REMOVAL_NOT_OPTIONAL")) {
    return fail(
      "CONFLICT",
      "This school's student account policy does not allow removing accounts.",
    );
  }
  if (message.includes("ACCOUNT_MANAGEMENT_MEMBERSHIP_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid staff member.");
  }
  if (message.includes("ACCOUNT_MANAGEMENT_INVALID_EMAIL")) {
    return fail("VALIDATION_FAILED", "Enter a valid email address.", {
      fieldErrors: { email: ["Enter a valid email address."] },
    });
  }
  if (
    message.includes("ACCOUNT_MANAGEMENT_TENANT_NOT_FOUND") ||
    message.includes("ACCOUNT_MANAGEMENT_PROFILE_REQUIRED")
  ) {
    return fail("VALIDATION_FAILED", "Choose a valid school workspace.");
  }
  if (
    message.includes("ACCOUNT_MANAGEMENT_TENANT_SUSPENDED") ||
    message.includes("ACCOUNT_MANAGEMENT_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }
  if (message.includes("ACCOUNT_MANAGEMENT_FORBIDDEN")) {
    return fail(
      "FORBIDDEN",
      "You do not have access to manage accounts for this tenant.",
    );
  }
  return fail("INTERNAL_ERROR", "This request could not be completed.");
}

type ResolvedAccountIdentity = {
  user_profile_id: string;
  auth_user_id: string;
  email: string | null;
  display_name: string | null;
};

function firstRow<T>(data: unknown): T | undefined {
  return Array.isArray(data) ? (data[0] as T | undefined) : undefined;
}

// Guardian/staff password reset sends a reset LINK instead of an
// admin-chosen password (user decision: a shared login used across
// multiple tenants must never have its password set directly by one
// tenant's admin - self-service puts the account owner in control and
// closes that cross-tenant blast radius entirely). Student password reset
// deliberately keeps the admin-sets-it-directly flow - a shared login
// across two schools is highly unlikely for a student, and self-service
// email recovery isn't a reliable UX for younger students either.
// resetPasswordForEmail is the same public Supabase Auth endpoint
// requestRecoveryAction already uses - no service-role client needed,
// works for any registered email regardless of who's calling it.
async function sendAccountPasswordResetLink(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  email: string | null,
) {
  if (!email) {
    return fail(
      "ACCOUNT_MANAGEMENT_EMAIL_MISSING",
      "This account has no email on file to send a reset link to.",
    );
  }

  let appUrl: string;
  try {
    appUrl = getCanonicalAppUrl();
  } catch {
    return fail(
      "APP_URL_CONFIGURATION_REQUIRED",
      "Password reset is not configured. Set the canonical app URL before retrying.",
    );
  }

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${appUrl}/auth/callback?next=/update-password`,
  });

  if (error) {
    return fail(
      "ACCOUNT_MANAGEMENT_PASSWORD_RESET_FAILED",
      "The reset link could not be sent. Try again.",
    );
  }

  return ok(true as const);
}

// ---------------------------------------------------------------------------
// Students
// ---------------------------------------------------------------------------

export async function resetStudentAccountPassword(
  _previousState: ResetAccountPasswordActionState,
  formData: FormData,
): Promise<ResetAccountPasswordActionState> {
  const parsed = resetStudentAccountPasswordSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    studentId: formData.get("studentId"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "resolve_student_account_for_management",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_student_id: parsed.data.studentId,
    },
  );
  if (error) return mapAccountManagementRpcError(error.message);

  const identity = firstRow<ResolvedAccountIdentity>(data);
  if (!identity) {
    return fail("INTERNAL_ERROR", "This account could not be resolved.");
  }

  const setResult = await setAccountPassword(
    identity.auth_user_id,
    parsed.data.password,
  );
  if (!setResult.ok) return setResult;

  await recordAuditEvent({
    context: permission.data,
    action: AUDIT_ACTIONS.ACCOUNT_PASSWORD_RESET,
    entityType: AUDIT_ENTITY_TYPES.STUDENT,
    entityId: parsed.data.studentId,
    outcome: AUDIT_OUTCOMES.SUCCESS,
    moduleSlug: AUDIT_MODULE_SLUGS.RECORDS,
    data: { studentId: parsed.data.studentId },
    critical: true,
  });

  revalidatePath(studentsPath(parsed.data.tenantSlug));
  return ok(
    { id: identity.user_profile_id, password: parsed.data.password },
    "Password reset.",
  );
}

export async function changeStudentAccountEmail(
  _previousState: AccountManagementActionState,
  formData: FormData,
): Promise<AccountManagementActionState> {
  const parsed = changeStudentAccountEmailSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    studentId: formData.get("studentId"),
    email: formData.get("email"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "resolve_student_account_for_management",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_student_id: parsed.data.studentId,
    },
  );
  if (error) return mapAccountManagementRpcError(error.message);

  const identity = firstRow<ResolvedAccountIdentity>(data);
  if (!identity) {
    return fail("INTERNAL_ERROR", "This account could not be resolved.");
  }

  const setResult = await setAccountEmail(
    identity.auth_user_id,
    parsed.data.email,
  );
  if (!setResult.ok) return setResult;

  const { data: confirmData, error: confirmError } = await supabase.rpc(
    "confirm_student_account_email_change",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_student_id: parsed.data.studentId,
      p_new_email: parsed.data.email,
    },
  );
  if (confirmError) {
    // The login email itself already changed at this point - only the
    // local record of it failed to update. Say so plainly rather than
    // returning a generic error that would suggest nothing happened.
    return fail(
      "ACCOUNT_MANAGEMENT_EMAIL_RECORD_OUT_OF_SYNC",
      "The login email was changed, but this record could not be updated to match. Refresh and verify before retrying.",
    );
  }

  const confirmRow = firstRow<{ id: string }>(confirmData);

  await recordAuditEvent({
    context: permission.data,
    action: AUDIT_ACTIONS.ACCOUNT_EMAIL_CHANGED,
    entityType: AUDIT_ENTITY_TYPES.STUDENT,
    entityId: parsed.data.studentId,
    outcome: AUDIT_OUTCOMES.SUCCESS,
    moduleSlug: AUDIT_MODULE_SLUGS.RECORDS,
    previousValues: { email: identity.email },
    newValues: { email: parsed.data.email },
    data: { studentId: parsed.data.studentId },
    critical: true,
  });

  revalidatePath(studentsPath(parsed.data.tenantSlug));
  return ok(
    { id: confirmRow?.id ?? identity.user_profile_id },
    "Email changed.",
  );
}

export async function revokeStudentAccountAccess(
  _previousState: AccountManagementActionState,
  formData: FormData,
): Promise<AccountManagementActionState> {
  const parsed = revokeStudentAccountAccessSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    studentId: formData.get("studentId"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("revoke_student_account_access", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_student_id: parsed.data.studentId,
  });
  if (error) return mapAccountManagementRpcError(error.message);

  const row = firstRow<{ id: string }>(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "Account access could not be revoked.");
  }

  revalidatePath(studentsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Account access revoked.");
}

// User-reported gap: revoking access had no inverse action - the only
// documented way back was "Remove account" (full delete, optional-policy
// tenants only) followed by creating a brand new account, which also sends
// a fresh invitation rather than simply re-enabling the existing login.
export async function restoreStudentAccountAccess(
  _previousState: AccountManagementActionState,
  formData: FormData,
): Promise<AccountManagementActionState> {
  const parsed = restoreStudentAccountAccessSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    studentId: formData.get("studentId"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("restore_student_account_access", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_student_id: parsed.data.studentId,
  });
  if (error) return mapAccountManagementRpcError(error.message);

  const row = firstRow<{ id: string }>(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "Account access could not be restored.");
  }

  revalidatePath(studentsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Account access restored.");
}

// User-reported gap: no way to resend a student account invitation the way
// ResendStaffInvitationButton already lets you for staff. Reuses
// deliverAndAuditStudentAccount (actions.ts) - the exact same idempotent
// delivery+audit path createStudent/updateStudent call - so a resend and
// the original send can never drift into two different behaviors. Gated
// by identity.account.manage (this file's own permission), not
// records.student.manage (actions.ts's), matching every other row-level
// account action already in this file (reset password, change email,
// revoke access).
export async function resendStudentAccountInvitation(
  _previousState: AccountManagementActionState,
  formData: FormData,
): Promise<AccountManagementActionState> {
  const parsed = resendStudentAccountInvitationSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    studentId: formData.get("studentId"),
    email: formData.get("email"),
    displayName: formData.get("displayName"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const deliveryResult = await deliverAndAuditStudentAccount({
    permission: permission.data,
    tenantSlug: parsed.data.tenantSlug,
    tenantId: parsed.data.tenantId,
    studentId: parsed.data.studentId,
    email: parsed.data.email,
    displayName: parsed.data.displayName,
  });
  if (!deliveryResult.ok) return deliveryResult;

  revalidatePath(studentsPath(parsed.data.tenantSlug));

  if (deliveryResult.data.outcome === "failed") {
    return fail(
      "INVITATION_DELIVERY_FAILED",
      "The invitation could not be sent. You can retry.",
    );
  }

  if (deliveryResult.data.outcome === "unknown") {
    return fail(
      "INVITATION_OUTCOME_UNKNOWN",
      "The invitation outcome could not be confirmed. Refresh the status before retrying.",
    );
  }

  return ok({ id: parsed.data.studentId }, "Invitation resent.");
}

// 000075 - full removal, not revocation. Two-phase like changeStudentAccountEmail
// (a real Admin API call sits between resolve and finalize), not
// self-contained like revoke - so the audit is recorded here, from the
// Server Action, after the real outcome is known.
export async function removeStudentAccount(
  _previousState: AccountManagementActionState,
  formData: FormData,
): Promise<AccountManagementActionState> {
  const parsed = removeStudentAccountSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    studentId: formData.get("studentId"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "resolve_student_account_for_removal",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_student_id: parsed.data.studentId,
    },
  );
  if (error) return mapAccountManagementRpcError(error.message);

  const identity = firstRow<{
    auth_user_id: string | null;
    has_other_memberships: boolean;
  }>(data);
  if (identity === undefined) {
    return fail("INTERNAL_ERROR", "This account could not be resolved.");
  }

  // auth_user_id can legitimately be null (an invite that never finished
  // attaching an auth user) - nothing to delete there, so skip straight to
  // finalizing the DB-side removal. has_other_memberships true means this
  // shared login is still in use at another tenant - deleting the global
  // auth user here would destroy that access too, so only the local link
  // gets removed in that case (see finalize_student_account_removal).
  if (identity.auth_user_id && !identity.has_other_memberships) {
    const deleteResult = await deleteAccountAuthUser(identity.auth_user_id);
    if (!deleteResult.ok) return deleteResult;
  }

  const { data: finalizeData, error: finalizeError } = await supabase.rpc(
    "finalize_student_account_removal",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_student_id: parsed.data.studentId,
    },
  );
  if (finalizeError) {
    // The login itself is already gone at this point - only the local
    // record of it failed to clear. Say so plainly, matching
    // changeStudentAccountEmail's own out-of-sync precedent.
    return fail(
      "ACCOUNT_MANAGEMENT_REMOVAL_OUT_OF_SYNC",
      "The login was deleted, but this record could not be updated to match. Refresh and verify before retrying.",
    );
  }

  const finalizeRow = firstRow<{ id: string }>(finalizeData);

  await recordAuditEvent({
    context: permission.data,
    action: AUDIT_ACTIONS.ACCOUNT_REMOVED,
    entityType: AUDIT_ENTITY_TYPES.STUDENT,
    entityId: parsed.data.studentId,
    outcome: AUDIT_OUTCOMES.SUCCESS,
    moduleSlug: AUDIT_MODULE_SLUGS.RECORDS,
    data: { studentId: parsed.data.studentId },
    critical: true,
  });

  revalidatePath(studentsPath(parsed.data.tenantSlug));
  return ok(
    { id: finalizeRow?.id ?? parsed.data.studentId },
    "Account removed.",
  );
}

// ---------------------------------------------------------------------------
// Guardians - mirror the student actions above exactly, keyed by
// guardianId, calling the guardian-specific RPCs (000121) and
// deliverAndAuditGuardianAccount (guardian-actions.ts) instead of their
// student equivalents.
// ---------------------------------------------------------------------------

export async function resetGuardianAccountPassword(
  _previousState: AccountManagementActionState,
  formData: FormData,
): Promise<AccountManagementActionState> {
  const parsed = resetGuardianAccountPasswordSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    guardianId: formData.get("guardianId"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "resolve_guardian_account_for_management",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_guardian_id: parsed.data.guardianId,
    },
  );
  if (error) return mapAccountManagementRpcError(error.message);

  const identity = firstRow<ResolvedAccountIdentity>(data);
  if (!identity) {
    return fail("INTERNAL_ERROR", "This account could not be resolved.");
  }

  const sendResult = await sendAccountPasswordResetLink(
    supabase,
    identity.email,
  );
  if (!sendResult.ok) return sendResult;

  await recordAuditEvent({
    context: permission.data,
    action: AUDIT_ACTIONS.ACCOUNT_PASSWORD_RESET,
    entityType: AUDIT_ENTITY_TYPES.GUARDIAN,
    entityId: parsed.data.guardianId,
    outcome: AUDIT_OUTCOMES.SUCCESS,
    moduleSlug: AUDIT_MODULE_SLUGS.RECORDS,
    data: { guardianId: parsed.data.guardianId },
    critical: true,
  });

  revalidatePath(guardiansPath(parsed.data.tenantSlug));
  return ok({ id: identity.user_profile_id }, "Password reset link sent.");
}

export async function changeGuardianAccountEmail(
  _previousState: AccountManagementActionState,
  formData: FormData,
): Promise<AccountManagementActionState> {
  const parsed = changeGuardianAccountEmailSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    guardianId: formData.get("guardianId"),
    email: formData.get("email"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "resolve_guardian_account_for_management",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_guardian_id: parsed.data.guardianId,
    },
  );
  if (error) return mapAccountManagementRpcError(error.message);

  const identity = firstRow<ResolvedAccountIdentity>(data);
  if (!identity) {
    return fail("INTERNAL_ERROR", "This account could not be resolved.");
  }

  const setResult = await setAccountEmail(
    identity.auth_user_id,
    parsed.data.email,
  );
  if (!setResult.ok) return setResult;

  const { data: confirmData, error: confirmError } = await supabase.rpc(
    "confirm_guardian_account_email_change",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_guardian_id: parsed.data.guardianId,
      p_new_email: parsed.data.email,
    },
  );
  if (confirmError) {
    // The login email itself already changed at this point - only the
    // local record of it failed to update. Say so plainly rather than
    // returning a generic error that would suggest nothing happened.
    return fail(
      "ACCOUNT_MANAGEMENT_EMAIL_RECORD_OUT_OF_SYNC",
      "The login email was changed, but this record could not be updated to match. Refresh and verify before retrying.",
    );
  }

  const confirmRow = firstRow<{ id: string }>(confirmData);

  await recordAuditEvent({
    context: permission.data,
    action: AUDIT_ACTIONS.ACCOUNT_EMAIL_CHANGED,
    entityType: AUDIT_ENTITY_TYPES.GUARDIAN,
    entityId: parsed.data.guardianId,
    outcome: AUDIT_OUTCOMES.SUCCESS,
    moduleSlug: AUDIT_MODULE_SLUGS.RECORDS,
    previousValues: { email: identity.email },
    newValues: { email: parsed.data.email },
    data: { guardianId: parsed.data.guardianId },
    critical: true,
  });

  revalidatePath(guardiansPath(parsed.data.tenantSlug));
  return ok(
    { id: confirmRow?.id ?? identity.user_profile_id },
    "Email changed.",
  );
}

export async function revokeGuardianAccountAccess(
  _previousState: AccountManagementActionState,
  formData: FormData,
): Promise<AccountManagementActionState> {
  const parsed = revokeGuardianAccountAccessSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    guardianId: formData.get("guardianId"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("revoke_guardian_account_access", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_guardian_id: parsed.data.guardianId,
  });
  if (error) return mapAccountManagementRpcError(error.message);

  const row = firstRow<{ id: string }>(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "Account access could not be revoked.");
  }

  revalidatePath(guardiansPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Account access revoked.");
}

// Mirrors restoreStudentAccountAccess's own header comment exactly - the
// same gap existed for guardians from day one (000121 mirrored revoke
// without an inverse either).
export async function restoreGuardianAccountAccess(
  _previousState: AccountManagementActionState,
  formData: FormData,
): Promise<AccountManagementActionState> {
  const parsed = restoreGuardianAccountAccessSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    guardianId: formData.get("guardianId"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "restore_guardian_account_access",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_guardian_id: parsed.data.guardianId,
    },
  );
  if (error) return mapAccountManagementRpcError(error.message);

  const row = firstRow<{ id: string }>(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "Account access could not be restored.");
  }

  revalidatePath(guardiansPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Account access restored.");
}

export async function resendGuardianAccountInvitation(
  _previousState: AccountManagementActionState,
  formData: FormData,
): Promise<AccountManagementActionState> {
  const parsed = resendGuardianAccountInvitationSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    guardianId: formData.get("guardianId"),
    email: formData.get("email"),
    displayName: formData.get("displayName"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const deliveryResult = await deliverAndAuditGuardianAccount({
    permission: permission.data,
    tenantSlug: parsed.data.tenantSlug,
    tenantId: parsed.data.tenantId,
    guardianId: parsed.data.guardianId,
    email: parsed.data.email,
    displayName: parsed.data.displayName,
  });
  if (!deliveryResult.ok) return deliveryResult;

  revalidatePath(guardiansPath(parsed.data.tenantSlug));

  if (deliveryResult.data.outcome === "failed") {
    return fail(
      "INVITATION_DELIVERY_FAILED",
      "The invitation could not be sent. You can retry.",
    );
  }

  if (deliveryResult.data.outcome === "unknown") {
    return fail(
      "INVITATION_OUTCOME_UNKNOWN",
      "The invitation outcome could not be confirmed. Refresh the status before retrying.",
    );
  }

  return ok({ id: parsed.data.guardianId }, "Invitation resent.");
}

export async function removeGuardianAccount(
  _previousState: AccountManagementActionState,
  formData: FormData,
): Promise<AccountManagementActionState> {
  const parsed = removeGuardianAccountSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    guardianId: formData.get("guardianId"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "resolve_guardian_account_for_removal",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_guardian_id: parsed.data.guardianId,
    },
  );
  if (error) return mapAccountManagementRpcError(error.message);

  const identity = firstRow<{
    auth_user_id: string | null;
    has_other_memberships: boolean;
  }>(data);
  if (identity === undefined) {
    return fail("INTERNAL_ERROR", "This account could not be resolved.");
  }

  // See removeStudentAccount's identical comment - has_other_memberships
  // true means this shared login is still in use at another tenant, so the
  // global auth user must not be deleted here.
  if (identity.auth_user_id && !identity.has_other_memberships) {
    const deleteResult = await deleteAccountAuthUser(identity.auth_user_id);
    if (!deleteResult.ok) return deleteResult;
  }

  const { data: finalizeData, error: finalizeError } = await supabase.rpc(
    "finalize_guardian_account_removal",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_guardian_id: parsed.data.guardianId,
    },
  );
  if (finalizeError) {
    return fail(
      "ACCOUNT_MANAGEMENT_REMOVAL_OUT_OF_SYNC",
      "The login was deleted, but this record could not be updated to match. Refresh and verify before retrying.",
    );
  }

  const finalizeRow = firstRow<{ id: string }>(finalizeData);

  await recordAuditEvent({
    context: permission.data,
    action: AUDIT_ACTIONS.ACCOUNT_REMOVED,
    entityType: AUDIT_ENTITY_TYPES.GUARDIAN,
    entityId: parsed.data.guardianId,
    outcome: AUDIT_OUTCOMES.SUCCESS,
    moduleSlug: AUDIT_MODULE_SLUGS.RECORDS,
    data: { guardianId: parsed.data.guardianId },
    critical: true,
  });

  revalidatePath(guardiansPath(parsed.data.tenantSlug));
  return ok(
    { id: finalizeRow?.id ?? parsed.data.guardianId },
    "Account removed.",
  );
}

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

export async function resetStaffAccountPassword(
  _previousState: AccountManagementActionState,
  formData: FormData,
): Promise<AccountManagementActionState> {
  const parsed = resetStaffAccountPasswordSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    membershipId: formData.get("membershipId"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "resolve_staff_account_for_management",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_membership_id: parsed.data.membershipId,
    },
  );
  if (error) return mapAccountManagementRpcError(error.message);

  const identity = firstRow<ResolvedAccountIdentity>(data);
  if (!identity) {
    return fail("INTERNAL_ERROR", "This account could not be resolved.");
  }

  const sendResult = await sendAccountPasswordResetLink(
    supabase,
    identity.email,
  );
  if (!sendResult.ok) return sendResult;

  await recordAuditEvent({
    context: permission.data,
    action: AUDIT_ACTIONS.ACCOUNT_PASSWORD_RESET,
    entityType: AUDIT_ENTITY_TYPES.MEMBERSHIP,
    entityId: parsed.data.membershipId,
    outcome: AUDIT_OUTCOMES.SUCCESS,
    moduleSlug: AUDIT_MODULE_SLUGS.RECORDS,
    data: { membershipId: parsed.data.membershipId },
    critical: true,
  });

  revalidatePath(staffPath(parsed.data.tenantSlug));
  return ok({ id: identity.user_profile_id }, "Password reset link sent.");
}

export async function changeStaffAccountEmail(
  _previousState: AccountManagementActionState,
  formData: FormData,
): Promise<AccountManagementActionState> {
  const parsed = changeStaffAccountEmailSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    membershipId: formData.get("membershipId"),
    email: formData.get("email"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "resolve_staff_account_for_management",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_membership_id: parsed.data.membershipId,
    },
  );
  if (error) return mapAccountManagementRpcError(error.message);

  const identity = firstRow<ResolvedAccountIdentity>(data);
  if (!identity) {
    return fail("INTERNAL_ERROR", "This account could not be resolved.");
  }

  const setResult = await setAccountEmail(
    identity.auth_user_id,
    parsed.data.email,
  );
  if (!setResult.ok) return setResult;

  const { data: confirmData, error: confirmError } = await supabase.rpc(
    "confirm_staff_account_email_change",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_membership_id: parsed.data.membershipId,
      p_new_email: parsed.data.email,
    },
  );
  if (confirmError) {
    return fail(
      "ACCOUNT_MANAGEMENT_EMAIL_RECORD_OUT_OF_SYNC",
      "The login email was changed, but this record could not be updated to match. Refresh and verify before retrying.",
    );
  }

  const confirmRow = firstRow<{ id: string }>(confirmData);

  await recordAuditEvent({
    context: permission.data,
    action: AUDIT_ACTIONS.ACCOUNT_EMAIL_CHANGED,
    entityType: AUDIT_ENTITY_TYPES.MEMBERSHIP,
    entityId: parsed.data.membershipId,
    outcome: AUDIT_OUTCOMES.SUCCESS,
    moduleSlug: AUDIT_MODULE_SLUGS.RECORDS,
    previousValues: { email: identity.email },
    newValues: { email: parsed.data.email },
    data: { membershipId: parsed.data.membershipId },
    critical: true,
  });

  revalidatePath(staffPath(parsed.data.tenantSlug));
  return ok(
    { id: confirmRow?.id ?? identity.user_profile_id },
    "Email changed.",
  );
}

export async function revokeStaffAccountAccess(
  _previousState: AccountManagementActionState,
  formData: FormData,
): Promise<AccountManagementActionState> {
  const parsed = revokeStaffAccountAccessSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    membershipId: formData.get("membershipId"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("revoke_staff_account_access", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_membership_id: parsed.data.membershipId,
  });
  if (error) return mapAccountManagementRpcError(error.message);

  const row = firstRow<{ id: string }>(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "Account access could not be revoked.");
  }

  revalidatePath(staffPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Account access revoked.");
}

// Exact inverse of revokeStaffAccountAccess - mirrors
// restoreStudentAccountAccess/restoreGuardianAccountAccess, the two entity
// types that already had this. Staff was the one missing it.
export async function restoreStaffAccountAccess(
  _previousState: AccountManagementActionState,
  formData: FormData,
): Promise<AccountManagementActionState> {
  const parsed = restoreStaffAccountAccessSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    membershipId: formData.get("membershipId"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeAccountManagement(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("restore_staff_account_access", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_membership_id: parsed.data.membershipId,
  });
  if (error) return mapAccountManagementRpcError(error.message);

  const row = firstRow<{ id: string }>(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "Account access could not be restored.");
  }

  revalidatePath(staffPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Account access restored.");
}
