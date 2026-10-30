"use server";

import { revalidatePath } from "next/cache";

import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  AUDIT_MODULE_SLUGS,
  AUDIT_OUTCOMES,
} from "@/lib/audit/events";
import { recordAuditEvent } from "@/lib/audit/record-event";
import { fail, ok } from "@/lib/errors/action-result";
import { authorizeMembershipAssignment } from "@/features/records/staff-actions";
import type { StaffRecordActionState } from "@/features/records/staff-action-states";
import { inviteStaffMemberSchema } from "@/features/records/staff-schemas";
import {
  deliverStaffInvitation,
  type StaffInvitationDeliveryResult,
} from "@/features/records/staff-invitation-service";

function validationFailure(
  fieldErrors: Record<string, string[]>,
): StaffRecordActionState {
  return fail("VALIDATION_FAILED", "Check the invitation details.", {
    fieldErrors,
  });
}

function auditActionFor(result: StaffInvitationDeliveryResult) {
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

function auditOutcomeFor(result: StaffInvitationDeliveryResult) {
  if (result.outcome === "failed") {
    return AUDIT_OUTCOMES.FAILURE;
  }

  if (result.outcome === "unknown") {
    return AUDIT_OUTCOMES.PENDING;
  }

  return AUDIT_OUTCOMES.SUCCESS;
}

export async function inviteStaffMember(
  _previousState: StaffRecordActionState,
  formData: FormData,
): Promise<StaffRecordActionState> {
  const parsed = inviteStaffMemberSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    email: formData.get("email"),
    displayName: formData.get("displayName"),
    roleTemplateId: formData.get("roleTemplateId"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMembershipAssignment(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const deliveryResult = await deliverStaffInvitation({
    actorProfileId: permission.data.actor.profileId,
    data: parsed.data,
  });
  if (!deliveryResult.ok) {
    return deliveryResult;
  }

  const auditResult = await recordAuditEvent({
    context: permission.data,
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
      tenantId: parsed.data.tenantId,
      attemptNumber: deliveryResult.data.attemptNumber,
      deliveryPath: deliveryResult.data.deliveryPath,
    },
    critical: true,
  });

  revalidatePath(`/${parsed.data.tenantSlug}/records/staff`);

  if (!auditResult.ok) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "The invitation state changed, but its audit event could not be recorded.",
    );
  }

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

  return ok(
    { id: deliveryResult.data.membershipId },
    deliveryResult.data.previousInvitationStatus === "not_sent"
      ? "Staff invitation sent."
      : "Staff invitation retried.",
  );
}
