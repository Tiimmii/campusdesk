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
import { fail, ok } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { PlatformTeamActionState } from "@/features/platform-team/platform-team-action-states";
import {
  deliverPlatformInvitation,
  type PlatformInvitationDeliveryResult,
} from "@/features/platform-team/platform-invitation-service";
import {
  invitePlatformTeamMemberSchema,
  removePlatformMembershipSchema,
  resendPlatformTeamInvitationSchema,
  restorePlatformMembershipAccessSchema,
  revokePlatformMembershipAccessSchema,
} from "@/features/platform-team/platform-team-schemas";

const MEMBERSHIP_PERMISSION_CODE = "membership.manage";
const PLATFORM_TENANT_SLUG = "platform";
const TEAM_PATH = "/platform/team";

function validationFailure(
  fieldErrors: Record<string, string[]>,
): PlatformTeamActionState {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

// Resolves the actor's own membership.manage grant on the singleton Platform
// platform tenant - only an active platform_super_admin (the only role granted
// this permission on a template_scope = 'platform' role today) can ever
// satisfy this, so no separate "is this actually a platform actor" check
// is needed on top.
async function authorizePlatformTeamManagement() {
  return requirePermission({
    tenantSlug: PLATFORM_TENANT_SLUG,
    permissionCode: MEMBERSHIP_PERMISSION_CODE,
  });
}

function mapPlatformMembershipRpcError(message: string): PlatformTeamActionState {
  if (message.includes("PLATFORM_MEMBERSHIP_SELF_FORBIDDEN")) {
    return fail("FORBIDDEN", "You cannot change your own Platform team access.");
  }

  if (message.includes("PLATFORM_MEMBERSHIP_NOT_FOUND")) {
    return fail("NOT_FOUND", "This Platform team member is not available.");
  }

  if (message.includes("PLATFORM_MEMBERSHIP_NOT_REVOKED")) {
    return fail(
      "CONFLICT",
      "This Platform team member's access has not been revoked.",
    );
  }

  if (message.includes("PLATFORM_MEMBERSHIP_FORBIDDEN")) {
    return fail(
      "FORBIDDEN",
      "You do not have access to manage Platform team members.",
    );
  }

  return fail(
    "INTERNAL_ERROR",
    "This Platform team member could not be updated. Try again.",
  );
}

function auditActionFor(result: PlatformInvitationDeliveryResult) {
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

function auditOutcomeFor(result: PlatformInvitationDeliveryResult) {
  if (result.outcome === "failed") {
    return AUDIT_OUTCOMES.FAILURE;
  }

  if (result.outcome === "unknown") {
    return AUDIT_OUTCOMES.PENDING;
  }

  return AUDIT_OUTCOMES.SUCCESS;
}

async function deliverAndAuditPlatformInvitation(input: {
  actorProfileId: string;
  permission: Awaited<ReturnType<typeof authorizePlatformTeamManagement>>;
  email: string;
  displayName: string;
}) {
  const deliveryResult = await deliverPlatformInvitation({
    actorProfileId: input.actorProfileId,
    data: { email: input.email, displayName: input.displayName },
  });
  if (!deliveryResult.ok) {
    return deliveryResult;
  }

  if (!input.permission.ok) {
    return deliveryResult;
  }

  const auditResult = await recordAuditEvent({
    context: input.permission.data,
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
      attemptNumber: deliveryResult.data.attemptNumber,
      deliveryPath: deliveryResult.data.deliveryPath,
    },
    critical: true,
  });

  revalidatePath(TEAM_PATH);

  if (!auditResult.ok) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "The invitation state changed, but its audit event could not be recorded.",
    );
  }

  return deliveryResult;
}

function invitationFailureState(
  result: PlatformInvitationDeliveryResult,
): PlatformTeamActionState | null {
  if (result.outcome === "failed") {
    return fail(
      "INVITATION_DELIVERY_FAILED",
      "The invitation could not be sent. You can retry.",
    );
  }

  if (result.outcome === "unknown") {
    return fail(
      "INVITATION_OUTCOME_UNKNOWN",
      "The invitation outcome could not be confirmed. Refresh the status before retrying.",
    );
  }

  return null;
}

export async function invitePlatformTeamMember(
  _previousState: PlatformTeamActionState,
  formData: FormData,
): Promise<PlatformTeamActionState> {
  const parsed = invitePlatformTeamMemberSchema.safeParse({
    email: formData.get("email"),
    displayName: formData.get("displayName"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizePlatformTeamManagement();
  if (!permission.ok) return permission;

  const deliveryResult = await deliverAndAuditPlatformInvitation({
    actorProfileId: permission.data.actor.profileId,
    permission,
    email: parsed.data.email,
    displayName: parsed.data.displayName,
  });
  if (!deliveryResult.ok) return deliveryResult;

  const failureState = invitationFailureState(deliveryResult.data);
  if (failureState) return failureState;

  return ok(
    { id: deliveryResult.data.membershipId },
    deliveryResult.data.previousInvitationStatus === "not_sent"
      ? "Platform team invitation sent."
      : "Platform team invitation retried.",
  );
}

export async function resendPlatformTeamInvitation(
  _previousState: PlatformTeamActionState,
  formData: FormData,
): Promise<PlatformTeamActionState> {
  const parsed = resendPlatformTeamInvitationSchema.safeParse({
    membershipId: formData.get("membershipId"),
    email: formData.get("email"),
    displayName: formData.get("displayName"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizePlatformTeamManagement();
  if (!permission.ok) return permission;

  const deliveryResult = await deliverAndAuditPlatformInvitation({
    actorProfileId: permission.data.actor.profileId,
    permission,
    email: parsed.data.email,
    displayName: parsed.data.displayName,
  });
  if (!deliveryResult.ok) return deliveryResult;

  const failureState = invitationFailureState(deliveryResult.data);
  if (failureState) return failureState;

  return ok({ id: parsed.data.membershipId }, "Invitation resent.");
}

export async function revokePlatformMembershipAccess(
  _previousState: PlatformTeamActionState,
  formData: FormData,
): Promise<PlatformTeamActionState> {
  const parsed = revokePlatformMembershipAccessSchema.safeParse({
    membershipId: formData.get("membershipId"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizePlatformTeamManagement();
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("revoke_platform_membership_access", {
    p_membership_id: parsed.data.membershipId,
  });
  if (error) return mapPlatformMembershipRpcError(error.message);

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id) {
    return fail("INTERNAL_ERROR", "Access could not be revoked.");
  }

  revalidatePath(TEAM_PATH);
  return ok({ id: parsed.data.membershipId }, "Team member access revoked.");
}

export async function restorePlatformMembershipAccess(
  _previousState: PlatformTeamActionState,
  formData: FormData,
): Promise<PlatformTeamActionState> {
  const parsed = restorePlatformMembershipAccessSchema.safeParse({
    membershipId: formData.get("membershipId"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizePlatformTeamManagement();
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "restore_platform_membership_access",
    { p_membership_id: parsed.data.membershipId },
  );
  if (error) return mapPlatformMembershipRpcError(error.message);

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id) {
    return fail("INTERNAL_ERROR", "Access could not be restored.");
  }

  revalidatePath(TEAM_PATH);
  return ok({ id: parsed.data.membershipId }, "Team member access restored.");
}

export async function removePlatformMembership(
  _previousState: PlatformTeamActionState,
  formData: FormData,
): Promise<PlatformTeamActionState> {
  const parsed = removePlatformMembershipSchema.safeParse({
    membershipId: formData.get("membershipId"),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizePlatformTeamManagement();
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("remove_platform_membership", {
    p_membership_id: parsed.data.membershipId,
  });
  if (error) return mapPlatformMembershipRpcError(error.message);

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id) {
    return fail("INTERNAL_ERROR", "This team member could not be removed.");
  }

  revalidatePath(TEAM_PATH);
  return ok({ id: parsed.data.membershipId }, "Team member removed.");
}
