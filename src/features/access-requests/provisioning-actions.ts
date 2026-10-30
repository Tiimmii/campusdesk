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
import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import type { AccessRequestProvisioningResult } from "@/features/access-requests/action-states";
import { provisionApprovedAccessRequestSchema } from "@/features/access-requests/schemas";
import { provisionTenantFromApprovedAccessRequest } from "@/features/access-requests/provisioning-service";

type AccessRequestProvisioningState =
  ActionResult<AccessRequestProvisioningResult>;

export async function requirePlatformActorForAccessRequestProvisioning() {
  const actor = await getCurrentProfile();

  if (actor.status === "unauthenticated") {
    return fail("UNAUTHENTICATED", "Sign in to provision schools.");
  }

  if (actor.status !== "resolved") {
    return fail("FORBIDDEN", "Your account cannot provision schools.");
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
    : fail("FORBIDDEN", "Your account cannot provision schools.");
}

function parseProvisioningFormData(formData: FormData) {
  return provisionApprovedAccessRequestSchema.safeParse({
    requestId: formData.get("requestId"),
    tenantDisplayName: formData.get("tenantDisplayName"),
    tenantLegalName: formData.get("tenantLegalName") ?? "",
    tenantSlug: formData.get("tenantSlug"),
    tenantStatus: formData.get("tenantStatus") ?? "setup",
    subscriptionStatus: formData.get("subscriptionStatus") ?? "trial",
    schoolType: formData.get("schoolType") ?? "",
    countryCode: formData.get("countryCode") ?? "NG",
    timeZone: formData.get("timeZone") ?? "Africa/Lagos",
    moduleSlugs: formData.getAll("moduleSlugs"),
    brandingAccentColor: formData.get("brandingAccentColor") ?? "",
    initialAdminName: formData.get("initialAdminName"),
    initialAdminEmail: formData.get("initialAdminEmail"),
    initialAdminPhone: formData.get("initialAdminPhone") ?? "",
    confirmation: formData.get("confirmation"),
  });
}

async function recordProvisioningAuditEvents(input: {
  actorAuthUserId: string;
  actorProfileId: string;
  platformMembershipId: string;
  result: AccessRequestProvisioningResult;
  previousAccessRequestStatus: string;
  previousAccessRequestTenantId: string | null;
}) {
  const platformActor = {
    actorAuthUserId: input.actorAuthUserId,
    actorProfileId: input.actorProfileId,
    membershipId: input.platformMembershipId,
    verifiedPlatformActor: true,
  };

  const commonData = {
    targetTenantId: input.result.tenantId,
    tenantSlug: input.result.tenantSlug,
    requestId: input.result.requestId,
  };

  const auditInputs = [
    {
      action: AUDIT_ACTIONS.TENANT_CREATED,
      entityType: AUDIT_ENTITY_TYPES.TENANT,
      entityId: input.result.tenantId,
      previousValues: null,
      newValues: {
        tenantId: input.result.tenantId,
        tenantSlug: input.result.tenantSlug,
        status: input.result.tenantStatus,
      },
      description: "School was provisioned from an approved access request.",
      data: commonData,
    },
    {
      action: AUDIT_ACTIONS.MEMBERSHIP_CREATED,
      entityType: AUDIT_ENTITY_TYPES.MEMBERSHIP,
      entityId: input.result.initialAdminMembershipId,
      previousValues: null,
      newValues: {
        profileId: input.result.initialAdminProfileId,
        membershipId: input.result.initialAdminMembershipId,
        invitationStatus: input.result.invitationStatus,
        roleTemplateSlug: "school_administrator",
      },
      description: "Initial school administrator membership was created.",
      data: {
        ...commonData,
        invitationDelivery: "not_implemented_s2_3",
      },
    },
    {
      action: AUDIT_ACTIONS.MODULE_ACTIVATION_UPDATED,
      entityType: AUDIT_ENTITY_TYPES.MODULE_ACTIVATION,
      entityId: input.result.tenantId,
      previousValues: null,
      newValues: {
        moduleSlugs: input.result.selectedModules,
      },
      description: "Initial school modules were activated.",
      data: commonData,
    },
    {
      action: AUDIT_ACTIONS.ACCESS_REQUEST_STATUS_UPDATED,
      entityType: AUDIT_ENTITY_TYPES.ACCESS_REQUEST,
      entityId: input.result.requestId,
      previousValues: {
        status: input.previousAccessRequestStatus,
        tenantId: input.previousAccessRequestTenantId,
      },
      newValues: {
        status: "provisioned",
        tenantId: input.result.tenantId,
      },
      description: "Access request was linked to a provisioned school.",
      data: commonData,
    },
  ];

  for (const auditInput of auditInputs) {
    const auditResult = await recordAuditEvent({
      platformActor,
      targetTenantId: input.result.tenantId,
      action: auditInput.action,
      entityType: auditInput.entityType,
      entityId: auditInput.entityId,
      outcome: AUDIT_OUTCOMES.SUCCESS,
      moduleSlug: AUDIT_MODULE_SLUGS.PLATFORM,
      source: AUDIT_SOURCES.SERVER_ACTION,
      previousValues: auditInput.previousValues,
      newValues: auditInput.newValues,
      data: auditInput.data,
      description: auditInput.description,
      critical: true,
    });

    if (!auditResult.ok) {
      return auditResult;
    }
  }

  return ok({ recorded: auditInputs.length });
}

export async function provisionApprovedAccessRequest(
  _previousState: AccessRequestProvisioningState,
  formData: FormData,
): Promise<AccessRequestProvisioningState> {
  const parsed = parseProvisioningFormData(formData);

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the provisioning fields.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  const actor = await requirePlatformActorForAccessRequestProvisioning();
  if (!actor.ok) {
    return actor;
  }

  const provisioningResult = await provisionTenantFromApprovedAccessRequest({
    actor: {
      profileId: actor.data.profile.id,
    },
    data: parsed.data,
  });

  if (!provisioningResult.ok) {
    return provisioningResult;
  }

  const auditResult = await recordProvisioningAuditEvents({
    actorAuthUserId: actor.data.user.id,
    actorProfileId: actor.data.profile.id,
    platformMembershipId: actor.data.platformMembership.id,
    result: provisioningResult.data,
    previousAccessRequestStatus:
      provisioningResult.data.previousAccessRequestStatus,
    previousAccessRequestTenantId:
      provisioningResult.data.previousAccessRequestTenantId,
  });

  if (!auditResult.ok) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "School was provisioned, but the audit trail could not be completed. Use recovery before making another change.",
    );
  }

  revalidatePath("/platform/access-requests");
  revalidatePath(`/platform/access-requests/${provisioningResult.data.requestId}`);

  return ok(
    {
      requestId: provisioningResult.data.requestId,
      tenantId: provisioningResult.data.tenantId,
      tenantSlug: provisioningResult.data.tenantSlug,
      tenantStatus: provisioningResult.data.tenantStatus,
      selectedModules: provisioningResult.data.selectedModules,
      initialAdminProfileId: provisioningResult.data.initialAdminProfileId,
      initialAdminMembershipId:
        provisioningResult.data.initialAdminMembershipId,
      invitationStatus: provisioningResult.data.invitationStatus,
      provisionedAt: provisioningResult.data.provisionedAt,
    },
    "School provisioned from approved access request.",
  );
}
