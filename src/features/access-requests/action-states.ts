import type { InvitationDeliveryResult } from "@/features/access-requests/invitation-service";
import type { AccessRequestDecisionStatus } from "@/features/access-requests/platform-filters";
import { ok, type ActionResult } from "@/lib/errors/action-result";

export type AccessRequestDecisionResult = {
  requestId: string;
  status: AccessRequestDecisionStatus;
  notes: string;
  reviewedByProfileId: string;
  reviewedAt: string;
};

export type AccessRequestDecisionState =
  ActionResult<AccessRequestDecisionResult>;

export const initialAccessRequestDecisionState: AccessRequestDecisionState = ok(
  {
    requestId: "",
    status: "reviewing",
    notes: "",
    reviewedByProfileId: "",
    reviewedAt: "",
  },
);

export type AccessRequestProvisioningResult = {
  requestId: string;
  tenantId: string;
  tenantSlug: string;
  tenantStatus: string;
  selectedModules: string[];
  initialAdminProfileId: string;
  initialAdminMembershipId: string;
  invitationStatus: string;
  provisionedAt: string;
};

export type AccessRequestProvisioningState =
  ActionResult<AccessRequestProvisioningResult>;

export const initialAccessRequestProvisioningState: AccessRequestProvisioningState =
  ok({
    requestId: "",
    tenantId: "",
    tenantSlug: "",
    tenantStatus: "setup",
    selectedModules: [],
    initialAdminProfileId: "",
    initialAdminMembershipId: "",
    invitationStatus: "not_sent",
    provisionedAt: "",
  });

export type InvitationRecoveryResult = InvitationDeliveryResult;
export type InvitationRecoveryState = ActionResult<InvitationRecoveryResult>;

export const initialInvitationRecoveryState: InvitationRecoveryState = ok({
  requestId: "",
  tenantId: "",
  membershipId: "",
  profileId: "",
  invitationStatus: "not_sent",
  previousInvitationStatus: "not_sent",
  attemptId: "",
  attemptNumber: 0,
  attemptedAt: "",
  deliveryPath: "invite",
  outcome: "confirmed",
});
