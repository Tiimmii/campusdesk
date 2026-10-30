"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { initialInvitationRecoveryState } from "@/features/access-requests/action-states";
import type { InitialAdminInvitationSummary } from "@/features/access-requests/platform-queries";
import { retryInitialAdminInvitation } from "@/features/access-requests/invitation-actions";

const INVITATION_LABELS: Record<string, string> = {
  not_sent: "Not sent",
  pending: "Pending",
  failed: "Failed",
  expired: "Expired",
  accepted: "Accepted",
};

function formatDate(value: string | null) {
  if (!value) {
    return "No attempt recorded";
  }

  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return "Invalid date";
  }

  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function actionError(state: typeof initialInvitationRecoveryState | undefined) {
  return state?.ok === false ? state.error : null;
}

function actionSuccess(
  state: typeof initialInvitationRecoveryState | undefined,
) {
  return state?.ok === true && state.data.membershipId ? state : null;
}

function InvitationSubmitButton({
  invitationStatus,
  recoveryAvailable,
}: {
  invitationStatus: string;
  recoveryAvailable: boolean;
}) {
  const label = recoveryAvailable
    ? "Recover invitation"
    : invitationStatus === "not_sent"
      ? "Send invitation"
      : "Retry invitation";

  return (
    <PendingButton pendingLabel="Sending invitation">{label}</PendingButton>
  );
}

export function InvitationRecoveryPanel({
  requestId,
  invitation,
}: {
  requestId: string;
  invitation: InitialAdminInvitationSummary | null;
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(
    retryInitialAdminInvitation,
    initialInvitationRecoveryState,
  );
  const error = actionError(state);
  const success = actionSuccess(state);
  const shouldRefreshState =
    state !== initialInvitationRecoveryState &&
    (state.ok ||
      ["INVITATION_DELIVERY_FAILED", "INVITATION_OUTCOME_UNKNOWN"].includes(
        state.error.code,
      ));
  const auditSyncPending = error?.code === "AUDIT_WRITE_FAILED";

  useEffect(() => {
    if (shouldRefreshState) {
      router.refresh();
    }
  }, [router, shouldRefreshState]);

  if (!invitation) {
    return (
      <section className="space-y-3 rounded-lg border bg-muted/45 p-5">
        <h2 className="text-xl font-semibold">
          Initial administrator invitation
        </h2>
        <p className="text-sm leading-6 text-muted-foreground">
          No recoverable initial administrator invitation is linked to this
          provisioned request.
        </p>
      </section>
    );
  }

  const currentInvitationStatus =
    success?.data.membershipId === invitation.membershipId
      ? success.data.invitationStatus
      : invitation.invitationStatus;
  const currentRecoveryAvailable =
    success?.data.membershipId === invitation.membershipId
      ? false
      : invitation.recoveryAvailable;
  const currentLastOutcome =
    success?.data.membershipId === invitation.membershipId
      ? success.data.outcome === "confirmed"
        ? "pending"
        : success.data.outcome
      : invitation.lastOutcome;
  const retryable =
    invitation.membershipStatus === "invited" &&
    !shouldRefreshState &&
    !auditSyncPending &&
    (["not_sent", "failed", "expired"].includes(currentInvitationStatus) ||
      currentRecoveryAvailable);
  const statusLabel =
    INVITATION_LABELS[currentInvitationStatus] ?? currentInvitationStatus;

  return (
    <section className="space-y-4 rounded-lg border bg-card p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold">
            Initial administrator invitation
          </h2>
          <p className="text-sm text-muted-foreground">{invitation.email}</p>
        </div>
        <Badge className="w-fit px-3 py-1.5 text-sm" variant="outline">
          Invitation status · {statusLabel}
        </Badge>
      </div>

      <dl className="grid gap-3 text-sm sm:grid-cols-4">
        <div className="space-y-1">
          <dt className="text-muted-foreground">Membership</dt>
          <dd className="font-medium">{invitation.membershipStatus}</dd>
        </div>
        <div className="space-y-1">
          <dt className="text-muted-foreground">Last attempt</dt>
          <dd className="font-medium">
            {formatDate(invitation.lastAttemptAt)}
          </dd>
        </div>
        <div className="space-y-1">
          <dt className="text-muted-foreground">Attempts</dt>
          <dd className="font-medium">{invitation.attemptCount}</dd>
        </div>
        <div className="space-y-1">
          <dt className="text-muted-foreground">Last outcome</dt>
          <dd className="font-medium">
            {currentLastOutcome?.replaceAll("_", " ") ?? "Not recorded"}
          </dd>
        </div>
      </dl>

      {currentInvitationStatus === "failed" ? (
        <FeedbackMessage tone="warning">
          The school remains provisioned. Only the administrator invitation
          needs attention.
        </FeedbackMessage>
      ) : null}
      {currentInvitationStatus === "pending" &&
      ["claimed", "unknown"].includes(currentLastOutcome ?? "") ? (
        <FeedbackMessage tone="warning">
          The previous delivery outcome is uncertain.
          {currentRecoveryAvailable
            ? " Confirm the administrator has not received a usable link before recovering the invitation."
            : " Recovery becomes available after the safety waiting period."}
        </FeedbackMessage>
      ) : null}
      {currentInvitationStatus === "pending" &&
      currentLastOutcome === "pending" &&
      currentRecoveryAvailable ? (
        <FeedbackMessage tone="warning">
          The confirmed invitation link has passed its recovery window. Confirm
          the administrator no longer has a usable link before recovering it.
        </FeedbackMessage>
      ) : null}

      {error ? (
        <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
      ) : null}
      {success ? (
        <FeedbackMessage tone="success">
          {success.message ?? "Invitation sent."}
        </FeedbackMessage>
      ) : null}

      {retryable ? (
        <form action={formAction}>
          <input name="requestId" type="hidden" value={requestId} />
          <input name="tenantId" type="hidden" value={invitation.tenantId} />
          <input
            name="membershipId"
            type="hidden"
            value={invitation.membershipId}
          />
          <input name="confirmation" type="hidden" value="retry-invitation" />
          <InvitationSubmitButton
            invitationStatus={currentInvitationStatus}
            recoveryAvailable={currentRecoveryAvailable}
          />
        </form>
      ) : (
        <Button disabled type="button" variant="outline">
          {currentInvitationStatus === "accepted"
            ? "Invitation accepted"
            : "Invitation is not retryable"}
        </Button>
      )}
    </section>
  );
}
