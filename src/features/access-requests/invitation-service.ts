import "server-only";

import { getCanonicalAppUrl } from "@/lib/auth/app-url";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";
import type { RetryInitialAdminInvitationInput } from "@/features/access-requests/schemas";
import {
  isIndeterminateInvitationProviderError,
  retryInvitationFinalization,
  shouldAttemptExistingUserReconciliation,
} from "@/features/access-requests/invitation-policy.mjs";

type ClaimRow = {
  request_id: string;
  tenant_id: string;
  membership_id: string;
  profile_id: string;
  invitation_email: string;
  display_name: string;
  auth_user_id: string | null;
  previous_invitation_status: string;
  attempt_id: string;
  attempt_number: number;
  attempted_at: string;
};

type FinalizeRow = {
  tenant_id: string;
  membership_id: string;
  profile_id: string;
  invitation_status: string;
  attempt_id: string;
  attempt_number: number;
  attempted_at: string;
};

export type InvitationDeliveryResult = {
  requestId: string;
  tenantId: string;
  membershipId: string;
  profileId: string;
  invitationStatus: string;
  previousInvitationStatus: string;
  attemptId: string;
  attemptNumber: number;
  attemptedAt: string;
  deliveryPath: "invite" | "recovery";
  outcome: "confirmed" | "failed" | "unknown";
};

function firstRow<T>(data: unknown) {
  return Array.isArray(data) ? (data[0] as T | undefined) : (data as T | null);
}

function mapClaimError(message: string): ActionResult<never> {
  if (message.includes("INVITATION_NOT_RETRYABLE")) {
    return fail(
      "CONFLICT",
      "This invitation is already pending, accepted, or unavailable.",
    );
  }

  if (
    message.includes("INVITATION_TARGET_UNAVAILABLE") ||
    message.includes("INVITATION_TARGET_AMBIGUOUS")
  ) {
    return fail("NOT_FOUND", "This invitation is not available.");
  }

  return fail(
    "INVITATION_OPERATION_FAILED",
    "The invitation could not be updated. Try again.",
  );
}

async function finalizeAttempt(input: {
  membershipId: string;
  attemptId: string;
  outcome: "pending" | "failed" | "unknown";
  deliveryPath: "invite" | "recovery";
  authUserId?: string | null;
  failureCategory?: string | null;
}) {
  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase.rpc(
    "finalize_initial_admin_invitation_attempt",
    {
      p_membership_id: input.membershipId,
      p_attempt_id: input.attemptId,
      p_outcome: input.outcome,
      p_delivery_path: input.deliveryPath,
      p_auth_user_id: input.authUserId ?? null,
      p_failure_category: input.failureCategory ?? null,
    },
  );

  if (error) {
    return fail(
      "INVITATION_OUTCOME_UNKNOWN",
      "The invitation outcome could not be confirmed. Check the current status before retrying.",
    );
  }

  const row = firstRow<FinalizeRow>(data);
  return row
    ? ok(row)
    : fail(
        "INVITATION_OUTCOME_UNKNOWN",
        "The invitation outcome could not be confirmed. Check the current status before retrying.",
      );
}

async function finalizeAttemptWithRetry(
  input: Parameters<typeof finalizeAttempt>[0],
) {
  return retryInvitationFinalization(
    () => finalizeAttempt(input),
    (result) => result.ok,
  );
}

async function reconcileExistingAuthUser(email: string, redirectTo: string) {
  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase.auth.admin.generateLink({
    type: "recovery",
    email,
    options: { redirectTo },
  });

  if (error || !data.user?.id) {
    return {
      authUserId: null,
      error,
    };
  }

  return {
    authUserId: data.user.id,
    error: null,
  };
}

async function authUserAvailableForProfile(
  authUserId: string,
  profileId: string,
) {
  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase
    .from("user_profiles")
    .select("id")
    .eq("auth_user_id", authUserId)
    .neq("id", profileId)
    .is("deleted_at", null)
    .maybeSingle();

  return {
    available: !error && !data,
    error,
  };
}

export async function deliverInitialAdminInvitation(input: {
  actorProfileId: string;
  data: RetryInitialAdminInvitationInput;
}): Promise<ActionResult<InvitationDeliveryResult>> {
  let redirectTo: string;
  try {
    const appUrl = getCanonicalAppUrl();
    const completionPath = "/update-password";
    redirectTo = `${appUrl}/auth/callback?next=${encodeURIComponent(completionPath)}`;
  } catch {
    return fail(
      "APP_URL_CONFIGURATION_REQUIRED",
      "Invitation delivery is not configured. Set the canonical app URL before retrying.",
    );
  }

  // The Server Action authorizes Platform before this narrow service-role boundary.
  // RPCs claim/finalize one existing membership so provider calls cannot create
  // duplicate tenant, profile, membership, or access-request records.
  const supabase = createServiceRoleSupabaseClient();
  const { data: claimData, error: claimError } = await supabase.rpc(
    "claim_initial_admin_invitation_attempt",
    {
      p_request_id: input.data.requestId,
      p_tenant_id: input.data.tenantId,
      p_membership_id: input.data.membershipId,
      p_actor_profile_id: input.actorProfileId,
    },
  );

  if (claimError) {
    return attachDebugDetail(
      mapClaimError(claimError.message),
      claimError.message,
    );
  }

  const claim = firstRow<ClaimRow>(claimData);
  if (!claim) {
    return fail("NOT_FOUND", "This invitation is not available.");
  }

  let deliveryPath: "invite" | "recovery" = claim.auth_user_id
    ? "recovery"
    : "invite";

  let providerError: unknown = null;
  let providerOutcomeUnknown = false;
  let invitedAuthUserId = claim.auth_user_id;

  try {
    if (deliveryPath === "invite") {
      const { data, error } = await supabase.auth.admin.inviteUserByEmail(
        claim.invitation_email,
        {
          redirectTo,
          data: {
            displayName: claim.display_name,
            invitationMembershipId: claim.membership_id,
          },
        },
      );
      providerError = error;
      invitedAuthUserId = data.user?.id ?? null;

      if (shouldAttemptExistingUserReconciliation(error)) {
        const reconciled = await reconcileExistingAuthUser(
          claim.invitation_email,
          redirectTo,
        );

        if (reconciled.authUserId && !reconciled.error) {
          const availability = await authUserAvailableForProfile(
            reconciled.authUserId,
            claim.profile_id,
          );

          if (availability.error) {
            providerOutcomeUnknown = true;
            providerError = null;
          } else if (!availability.available) {
            providerError = new Error("INVITATION_AUTH_USER_CONFLICT");
          } else {
            invitedAuthUserId = reconciled.authUserId;
            providerError = null;
            deliveryPath = "recovery";
            // Live bug fix: this auth user already existed, so
            // inviteUserByEmail's `data` option above never ran for it -
            // its metadata still points at whatever invite originally
            // created the auth user, not this one. Without refreshing it
            // here, activate_initial_admin_membership()'s
            // invitationMembershipId-based target resolution (000135)
            // would silently activate the WRONG membership for anyone
            // invited a second time before accepting the first invite.
            const { error: metadataError } =
              await supabase.auth.admin.updateUserById(reconciled.authUserId, {
                user_metadata: {
                  displayName: claim.display_name,
                  invitationMembershipId: claim.membership_id,
                },
              });
            providerError = metadataError;
            if (!providerError) {
              const { error: recoveryError } =
                await supabase.auth.resetPasswordForEmail(
                  claim.invitation_email,
                  {
                    redirectTo,
                  },
                );
              providerError = recoveryError;
            }
          }
        } else if (
          reconciled.error &&
          isIndeterminateInvitationProviderError(reconciled.error)
        ) {
          providerError = reconciled.error;
        }
      }
    } else {
      const { data: authUserData, error: authUserError } =
        await supabase.auth.admin.getUserById(claim.auth_user_id as string);

      if (
        authUserError ||
        !authUserData.user?.email ||
        authUserData.user.email.trim().toLowerCase() !==
          claim.invitation_email.trim().toLowerCase()
      ) {
        providerError =
          authUserError ?? new Error("INVITATION_AUTH_EMAIL_MISMATCH");
      } else {
        // Same fix as the reconciliation branch above (metadata refresh
        // before the recovery email) - this auth user already existed
        // before this invite attempt even started.
        const { error: metadataError } =
          await supabase.auth.admin.updateUserById(
            claim.auth_user_id as string,
            {
              user_metadata: {
                displayName: claim.display_name,
                invitationMembershipId: claim.membership_id,
              },
            },
          );
        providerError = metadataError;
        if (!providerError) {
          const { error } = await supabase.auth.resetPasswordForEmail(
            claim.invitation_email,
            { redirectTo },
          );
          providerError = error;
        }
      }
    }
  } catch {
    providerOutcomeUnknown = true;
  }

  if (providerError && isIndeterminateInvitationProviderError(providerError)) {
    providerOutcomeUnknown = true;
    providerError = null;
  }

  if (
    providerOutcomeUnknown ||
    (deliveryPath === "invite" && !invitedAuthUserId && !providerError)
  ) {
    const finalized = await finalizeAttemptWithRetry({
      membershipId: claim.membership_id,
      attemptId: claim.attempt_id,
      outcome: "unknown",
      deliveryPath,
      authUserId: invitedAuthUserId,
      failureCategory: "provider_outcome_unknown",
    });

    return ok({
      requestId: claim.request_id,
      tenantId: claim.tenant_id,
      membershipId: claim.membership_id,
      profileId: claim.profile_id,
      invitationStatus: finalized.ok
        ? finalized.data.invitation_status
        : "pending",
      previousInvitationStatus: claim.previous_invitation_status,
      attemptId: claim.attempt_id,
      attemptNumber: claim.attempt_number,
      attemptedAt: claim.attempted_at,
      deliveryPath,
      outcome: "unknown",
    });
  }

  if (providerError) {
    const finalized = await finalizeAttemptWithRetry({
      membershipId: claim.membership_id,
      attemptId: claim.attempt_id,
      outcome: "failed",
      deliveryPath,
      failureCategory: "provider_rejected",
    });

    return ok({
      requestId: claim.request_id,
      tenantId: claim.tenant_id,
      membershipId: claim.membership_id,
      profileId: claim.profile_id,
      invitationStatus: finalized.ok
        ? finalized.data.invitation_status
        : "pending",
      previousInvitationStatus: claim.previous_invitation_status,
      attemptId: claim.attempt_id,
      attemptNumber: claim.attempt_number,
      attemptedAt: claim.attempted_at,
      deliveryPath,
      outcome: finalized.ok ? "failed" : "unknown",
    });
  }

  const finalized = await finalizeAttemptWithRetry({
    membershipId: claim.membership_id,
    attemptId: claim.attempt_id,
    outcome: "pending",
    deliveryPath,
    authUserId: invitedAuthUserId,
  });

  return ok({
    requestId: claim.request_id,
    tenantId: claim.tenant_id,
    membershipId: claim.membership_id,
    profileId: claim.profile_id,
    invitationStatus: finalized.ok
      ? finalized.data.invitation_status
      : "pending",
    previousInvitationStatus: claim.previous_invitation_status,
    attemptId: claim.attempt_id,
    attemptNumber: claim.attempt_number,
    attemptedAt: claim.attempted_at,
    deliveryPath,
    outcome: finalized.ok ? "confirmed" : "unknown",
  });
}
