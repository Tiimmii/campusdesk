import "server-only";

import { getCanonicalAppUrl } from "@/lib/auth/app-url";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";
import {
  isIndeterminateInvitationProviderError,
  retryInvitationFinalization,
  shouldAttemptExistingUserReconciliation,
} from "@/features/access-requests/invitation-policy.mjs";

export type StudentInvitationInput = {
  tenantId: string;
  tenantSlug: string;
  studentId: string;
  email: string;
  displayName: string;
};

export type StudentInvitationDeliveryResult = {
  membershipId: string;
  profileId: string;
  invitationEmail: string;
  invitationStatus: string;
  previousInvitationStatus: string;
  attemptId: string;
  attemptNumber: number;
  attemptedAt: string;
  deliveryPath: "invite" | "recovery";
  outcome: "confirmed" | "failed" | "unknown";
};

type ClaimRow = {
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

function firstRow<T>(data: unknown) {
  return Array.isArray(data) ? (data[0] as T | undefined) : (data as T | null);
}

// Best-effort, storage-safe description of whatever the provider actually
// returned, so a failed/unknown invitation attempt is diagnosable from
// stored data afterward instead of just "unknown" with no detail.
function describeProviderError(error: unknown): string | null {
  if (!error) {
    return null;
  }

  if (error instanceof Error) {
    const status = (error as { status?: number }).status;
    const code = (error as { code?: string }).code;
    return [
      error.name,
      status ? `status=${status}` : null,
      code ? `code=${code}` : null,
      error.message,
    ]
      .filter(Boolean)
      .join(" ");
  }

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function mapClaimError(message: string): ActionResult<never> {
  if (
    message.includes("STUDENT_INVITATION_FORBIDDEN") ||
    message.includes("STUDENT_RECORD_FORBIDDEN")
  ) {
    return fail(
      "FORBIDDEN",
      "You do not have access to create student accounts for this tenant.",
    );
  }

  if (message.includes("STUDENT_INVITATION_NOT_RETRYABLE")) {
    return fail(
      "CONFLICT",
      "This invitation has already been accepted - use Reset password or Change email instead.",
    );
  }

  if (message.includes("STUDENT_ACCOUNT_DISABLED")) {
    return fail(
      "VALIDATION_FAILED",
      "This tenant does not allow student login accounts.",
    );
  }

  if (
    message.includes("STUDENT_INVITATION_INVALID_EMAIL") ||
    message.includes("STUDENT_INVITATION_INVALID_DISPLAY_NAME") ||
    message.includes("STUDENT_INVITATION_INVALID_ROLE")
  ) {
    return fail("VALIDATION_FAILED", "Check the student account details.");
  }

  if (message.includes("STUDENT_INVITATION_PROFILE_UNAVAILABLE")) {
    return fail(
      "CONFLICT",
      "This email belongs to an account that cannot be invited right now.",
    );
  }

  if (
    message.includes("STUDENT_INVITATION_STUDENT_NOT_FOUND") ||
    message.includes("STUDENT_INVITATION_STUDENT_ARCHIVED")
  ) {
    return fail("NOT_FOUND", "This student record is not available.");
  }

  if (
    message.includes("STUDENT_INVITATION_TENANT_NOT_FOUND") ||
    message.includes("STUDENT_INVITATION_TENANT_SUSPENDED") ||
    message.includes("STUDENT_INVITATION_TENANT_NOT_ACTIVE")
  ) {
    return fail("NOT_FOUND", "This tenant is not available.");
  }

  if (message.includes("STUDENT_INVITATION_MODULE_DISABLED")) {
    return fail(
      "MODULE_DISABLED",
      "Student records are not enabled for this workspace.",
    );
  }

  return fail(
    "INVITATION_OPERATION_FAILED",
    "The student account invitation could not be sent. Try again.",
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

async function finalizeAttempt(input: {
  membershipId: string;
  attemptId: string;
  outcome: "pending" | "failed" | "unknown";
  deliveryPath: "invite" | "recovery";
  authUserId?: string | null;
  failureCategory?: string | null;
  providerErrorDetail?: string | null;
}) {
  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase.rpc(
    "finalize_student_invitation_attempt",
    {
      p_membership_id: input.membershipId,
      p_attempt_id: input.attemptId,
      p_outcome: input.outcome,
      p_delivery_path: input.deliveryPath,
      p_auth_user_id: input.authUserId ?? null,
      p_failure_category: input.failureCategory ?? null,
      p_provider_error_detail: input.providerErrorDetail ?? null,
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

export async function deliverStudentInvitation(input: {
  actorProfileId: string;
  data: StudentInvitationInput;
}): Promise<ActionResult<StudentInvitationDeliveryResult>> {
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

  const supabase = createServiceRoleSupabaseClient();
  const { data: claimData, error: claimError } = await supabase.rpc(
    "claim_student_invitation_attempt",
    {
      p_tenant_id: input.data.tenantId,
      p_actor_profile_id: input.actorProfileId,
      p_student_id: input.data.studentId,
      p_email: input.data.email,
      p_display_name: input.data.displayName,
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
    return fail(
      "NOT_FOUND",
      "This student account invitation is not available.",
    );
  }

  let deliveryPath: "invite" | "recovery" = claim.auth_user_id
    ? "recovery"
    : "invite";

  let providerError: unknown = null;
  let providerOutcomeUnknown = false;
  let invitedAuthUserId = claim.auth_user_id;
  let providerErrorDetail: string | null = null;

  try {
    if (deliveryPath === "invite") {
      const { data, error } = await supabase.auth.admin.inviteUserByEmail(
        claim.invitation_email,
        {
          redirectTo,
          data: {
            displayName: claim.display_name,
            invitationMembershipId: claim.membership_id,
            invitationStudentId: input.data.studentId,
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
            providerError = new Error("STUDENT_INVITATION_AUTH_USER_CONFLICT");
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
                  invitationStudentId: input.data.studentId,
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
      // Same fix as the reconciliation branch above (metadata refresh
      // before the recovery email) - this auth user already existed
      // before this invite attempt even started.
      const { error: metadataError } = await supabase.auth.admin.updateUserById(
        claim.auth_user_id as string,
        {
          user_metadata: {
            displayName: claim.display_name,
            invitationMembershipId: claim.membership_id,
            invitationStudentId: input.data.studentId,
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
  } catch (caughtError) {
    providerOutcomeUnknown = true;
    providerErrorDetail = describeProviderError(caughtError);
  }

  if (providerError && isIndeterminateInvitationProviderError(providerError)) {
    providerOutcomeUnknown = true;
    providerErrorDetail =
      providerErrorDetail ?? describeProviderError(providerError);
    providerError = null;
  }

  if (
    providerOutcomeUnknown ||
    (deliveryPath === "invite" && !invitedAuthUserId && !providerError)
  ) {
    if (!providerErrorDetail) {
      providerErrorDetail =
        "inviteUserByEmail returned no error and no user - ambiguous provider response";
    }

    const finalized = await finalizeAttemptWithRetry({
      membershipId: claim.membership_id,
      attemptId: claim.attempt_id,
      outcome: "unknown",
      deliveryPath,
      authUserId: invitedAuthUserId,
      failureCategory: "provider_outcome_unknown",
      providerErrorDetail,
    });

    return ok({
      membershipId: claim.membership_id,
      profileId: claim.profile_id,
      invitationEmail: claim.invitation_email,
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
      providerErrorDetail: describeProviderError(providerError),
    });

    return ok({
      membershipId: claim.membership_id,
      profileId: claim.profile_id,
      invitationEmail: claim.invitation_email,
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
    membershipId: claim.membership_id,
    profileId: claim.profile_id,
    invitationEmail: claim.invitation_email,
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
