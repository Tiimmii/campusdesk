"use server";

import { revalidatePath } from "next/cache";

import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  AUDIT_MODULE_SLUGS,
  AUDIT_OUTCOMES,
  AUDIT_SOURCES,
} from "@/lib/audit/events";
import { recordAuditEvent } from "@/lib/audit/record-event";
import { isPlatformMembership } from "@/lib/authorization/roles";
import { getCurrentProfile } from "@/lib/auth/current-profile";
import { fail, ok } from "@/lib/errors/action-result";
import type { InvitationRecoveryState } from "@/features/access-requests/action-states";
import {
  deliverInitialAdminInvitation,
  type InvitationDeliveryResult,
} from "@/features/access-requests/invitation-service";
import { retryInitialAdminInvitationSchema } from "@/features/access-requests/schemas";

export async function requirePlatformActorForInvitationRecovery() {
  const actor = await getCurrentProfile();

  if (actor.status === "unauthenticated") {
    return fail("UNAUTHENTICATED", "Sign in to manage invitations.");
  }

  if (actor.status !== "resolved") {
    return fail("FORBIDDEN", "Your account cannot manage invitations.");
  }

  const platformMembership = actor.memberships.find(
    ({ roleTemplateSlug, tenantType, tenantStatus, tenantDeletedAt }) =>
      isPlatformMembership({
        roleTemplateSlug,
        tenantType,
        tenantStatus,
        tenantDeletedAt,
      }),
  );

  return platformMembership
    ? ok({ ...actor, platformMembership })
    : fail("FORBIDDEN", "Your account cannot manage invitations.");
}

function parseInvitationFormData(formData: FormData) {
  return retryInitialAdminInvitationSchema.safeParse({
    requestId: formData.get("requestId"),
    tenantId: formData.get("tenantId"),
    membershipId: formData.get("membershipId"),
    confirmation: formData.get("confirmation"),
  });
}

function auditActionFor(result: InvitationDeliveryResult) {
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

function auditOutcomeFor(result: InvitationDeliveryResult) {
  if (result.outcome === "failed") {
    return AUDIT_OUTCOMES.FAILURE;
  }

  if (result.outcome === "unknown") {
    return AUDIT_OUTCOMES.PENDING;
  }

  return AUDIT_OUTCOMES.SUCCESS;
}

async function recordInvitationDeliveryAudit(input: {
  actorAuthUserId: string;
  actorProfileId: string;
  platformMembershipId: string;
  result: InvitationDeliveryResult;
}) {
  return recordAuditEvent({
    platformActor: {
      actorAuthUserId: input.actorAuthUserId,
      actorProfileId: input.actorProfileId,
      membershipId: input.platformMembershipId,
      verifiedPlatformActor: true,
    },
    targetTenantId: input.result.tenantId,
    action: auditActionFor(input.result),
    entityType: AUDIT_ENTITY_TYPES.MEMBERSHIP,
    entityId: input.result.membershipId,
    outcome: auditOutcomeFor(input.result),
    moduleSlug: AUDIT_MODULE_SLUGS.PLATFORM,
    source: AUDIT_SOURCES.SERVER_ACTION,
    previousValues: {
      invitationStatus: input.result.previousInvitationStatus,
    },
    newValues: {
      invitationStatus: input.result.invitationStatus,
      outcome: input.result.outcome,
    },
    data: {
      requestId: input.result.requestId,
      tenantId: input.result.tenantId,
      attemptNumber: input.result.attemptNumber,
      deliveryPath: input.result.deliveryPath,
    },
    critical: true,
  });
}

export async function retryInitialAdminInvitation(
  _previousState: InvitationRecoveryState,
  formData: FormData,
): Promise<InvitationRecoveryState> {
  const parsed = parseInvitationFormData(formData);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the invitation request.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  const actor = await requirePlatformActorForInvitationRecovery();
  if (!actor.ok) {
    return actor;
  }

  const deliveryResult = await deliverInitialAdminInvitation({
    actorProfileId: actor.data.profile.id,
    data: parsed.data,
  });
  if (!deliveryResult.ok) {
    return deliveryResult;
  }

  const auditResult = await recordInvitationDeliveryAudit({
    actorAuthUserId: actor.data.user.id,
    actorProfileId: actor.data.profile.id,
    platformMembershipId: actor.data.platformMembership.id,
    result: deliveryResult.data,
  });

  revalidatePath("/platform/access-requests");
  revalidatePath(`/platform/access-requests/${deliveryResult.data.requestId}`);

  if (!auditResult.ok) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "The invitation state changed, but its audit event could not be recorded.",
    );
  }

  if (deliveryResult.data.outcome === "failed") {
    return fail(
      "INVITATION_DELIVERY_FAILED",
      "The invitation could not be sent. The school remains provisioned and you can retry.",
    );
  }

  if (deliveryResult.data.outcome === "unknown") {
    return fail(
      "INVITATION_OUTCOME_UNKNOWN",
      "The invitation outcome could not be confirmed. Refresh the status before retrying.",
    );
  }

  return ok(
    deliveryResult.data,
    deliveryResult.data.previousInvitationStatus === "not_sent"
      ? "Initial administrator invitation sent."
      : "Initial administrator invitation retried.",
  );
}
