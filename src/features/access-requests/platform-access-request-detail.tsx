"use client";

import Link from "next/link";
import { useActionState } from "react";

import { DetailItem } from "@/components/admin/detail-item";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import {
  ACCESS_REQUEST_DECISION_STATUSES,
  statusLabel,
} from "@/features/access-requests/platform-filters";
import { updateAccessRequestDecision } from "@/features/access-requests/actions";
import { initialAccessRequestDecisionState } from "@/features/access-requests/action-states";
import { AccessRequestProvisioningForm } from "@/features/access-requests/provisioning-form";
import { InvitationRecoveryPanel } from "@/features/access-requests/invitation-recovery-panel";
import type { PlatformAccessRequestDetail as AccessRequestDetail } from "@/features/access-requests/platform-queries";

function formatDate(value: string | null) {
  if (!value) {
    return "Not recorded";
  }

  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatStudentCount(value: number | null) {
  return typeof value === "number" ? value.toLocaleString() : "Not provided";
}

function summarizeSourceMetadata(metadata: Record<string, unknown>) {
  const safeKeys = [
    "route",
    "path",
    "ipSource",
    "userAgentPresent",
    "rateLimit",
    "moduleCount",
  ];

  return safeKeys
    .filter((key) => Object.prototype.hasOwnProperty.call(metadata, key))
    .map((key) => ({
      label: key,
      value: String(metadata[key]),
    }));
}

function DecisionSubmitButton() {
  return (
    <PendingButton pendingLabel="Updating decision">
      Update decision
    </PendingButton>
  );
}

function fieldError(
  fieldErrors: Record<string, string[]> | undefined,
  field: string,
) {
  return fieldErrors?.[field]?.[0] ?? null;
}

function actionError(
  state: typeof initialAccessRequestDecisionState | undefined,
) {
  return state?.ok === false ? state.error : null;
}

function actionSuccess(
  state: typeof initialAccessRequestDecisionState | undefined,
) {
  return state?.ok === true ? state : null;
}

export function PlatformAccessRequestDetail({
  request,
}: {
  request: AccessRequestDetail;
}) {
  const metadataSummary = summarizeSourceMetadata(request.sourceMetadata);
  const [decisionState, formAction] = useActionState(
    updateAccessRequestDecision,
    initialAccessRequestDecisionState,
  );
  const decisionError = actionError(decisionState);
  const decisionSuccess = actionSuccess(decisionState);
  const statusError = fieldError(decisionError?.fieldErrors, "status");
  const notesError = fieldError(decisionError?.fieldErrors, "notes");
  const requestError = fieldError(decisionError?.fieldErrors, "requestId");
  const showSuccess = decisionSuccess?.data.requestId === request.id;

  return (
    <article className="space-y-6">
      <div className="flex flex-col gap-4 border-b pb-6 md:flex-row md:items-start md:justify-between">
        <div className="space-y-3">
          <Button asChild variant="link" className="h-auto p-0">
            <Link href="/platform/access-requests">Back to access requests</Link>
          </Button>
          <div className="space-y-2">
            <p className="text-sm font-semibold uppercase tracking-normal text-primary">
              Access request detail
            </p>
            <h1 className="text-3xl font-semibold tracking-normal">
              {request.schoolName}
            </h1>
            <p className="text-muted-foreground">
              Current status:{" "}
              <span className="font-medium text-foreground">
                {statusLabel(request.status)}
              </span>
            </p>
          </div>
        </div>
        <Badge className="w-fit px-3 py-2 text-sm" variant="outline">
          Current status · {statusLabel(request.status)}
        </Badge>
      </div>

      <section className="space-y-3" aria-labelledby="request-data-heading">
        <h2 id="request-data-heading" className="text-xl font-semibold">
          Request data
        </h2>
        <dl className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <DetailItem label="Contact" value={request.contactName} />
          <DetailItem label="Email" value={request.contactEmail} />
          <DetailItem
            label="Contact phone"
            value={request.contactPhone ?? "Not provided"}
          />
          <DetailItem
            label="School type"
            value={request.schoolType ?? "Not provided"}
          />
          <DetailItem
            label="Estimated student count"
            value={formatStudentCount(request.estimatedStudentCount)}
          />
          <DetailItem label="Submitted" value={formatDate(request.createdAt)} />
        </dl>
      </section>

      <section className="space-y-3" aria-labelledby="modules-heading">
        <h2 id="modules-heading" className="text-xl font-semibold">
          Modules of interest
        </h2>
        <div className="flex flex-wrap gap-2">
          {request.modulesOfInterest.length > 0 ? (
            request.modulesOfInterest.map((module) => (
              <span
                className="rounded-md border bg-muted px-3 py-1.5 text-sm text-muted-foreground"
                key={module}
              >
                {module}
              </span>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">None selected.</p>
          )}
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-lg border bg-card p-5">
          <h2 className="text-xl font-semibold">Notes</h2>
          <p className="text-sm leading-6 text-muted-foreground">
            {request.notes?.trim() || "No review notes have been recorded."}
          </p>
        </div>
        <div className="space-y-3 rounded-lg border bg-card p-5">
          <h2 className="text-xl font-semibold">Reviewed</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Reviewed at</dt>
              <dd className="text-right font-medium">
                {formatDate(request.reviewedAt)}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Reviewer profile</dt>
              <dd className="text-right font-medium">
                {request.reviewedByProfileId ?? "Not assigned"}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="space-y-3 rounded-lg border bg-card p-5">
        <h2 className="text-xl font-semibold">Source metadata</h2>
        {metadataSummary.length > 0 ? (
          <dl className="grid gap-3 md:grid-cols-2">
            {metadataSummary.map((entry) => (
              <div className="space-y-1" key={entry.label}>
                <dt className="text-xs font-medium uppercase tracking-normal text-muted-foreground">
                  {entry.label}
                </dt>
                <dd className="break-words text-sm">{entry.value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">
            No safe source metadata summary is available.
          </p>
        )}
      </section>

      <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <p className="sr-only">
          School provisioning starts in S2.3 and requires an approved request.
          School provisioning requires an approved request in S2.3.
        </p>
        <form
          action={formAction}
          className="space-y-4 rounded-lg border bg-card p-5"
        >
          <input name="requestId" type="hidden" value={request.id} />
          <div className="space-y-2">
            <p className="text-sm font-semibold uppercase tracking-normal text-primary">
              Access request decision
            </p>
            <h2 className="text-xl font-semibold">Review outcome</h2>
            <p className="text-sm leading-6 text-muted-foreground">
              Choose the next status and leave clear review notes.{" "}
              {"This decision is audited"} and does not provision a school.
            </p>
          </div>

          <label className="grid gap-1 text-sm font-medium">
            Next status
            <select
              className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
              defaultValue={
                ACCESS_REQUEST_DECISION_STATUSES.includes(
                  request.status as (typeof ACCESS_REQUEST_DECISION_STATUSES)[number],
                )
                  ? request.status
                  : "reviewing"
              }
              name="status"
            >
              {ACCESS_REQUEST_DECISION_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {statusLabel(status)}
                </option>
              ))}
            </select>
            {statusError ? (
              <span className="text-sm text-destructive">{statusError}</span>
            ) : null}
          </label>

          <label className="grid gap-1 text-sm font-medium">
            Review notes
            <textarea
              className="min-h-32 rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              defaultValue={request.notes ?? ""}
              maxLength={2000}
              name="notes"
              placeholder="Summarize the decision or follow-up required."
            />
            {notesError ? (
              <span className="text-sm text-destructive">{notesError}</span>
            ) : (
              <span className="text-xs text-muted-foreground">
                Keep notes operational and concise. Maximum 2,000 characters.
              </span>
            )}
          </label>

          {requestError ? (
            <FeedbackMessage tone="error">{requestError}</FeedbackMessage>
          ) : null}
          {decisionError && !decisionError.fieldErrors ? (
            <FeedbackMessage tone="error">
              {decisionError.message}
            </FeedbackMessage>
          ) : null}
          {showSuccess ? (
            <FeedbackMessage tone="success">
              {decisionSuccess?.message ?? "Access request decision updated."}
            </FeedbackMessage>
          ) : null}

          <DecisionSubmitButton />
        </form>

        <AccessRequestProvisioningForm request={request} />
      </section>

      {request.status === "provisioned" && request.tenantId ? (
        <InvitationRecoveryPanel
          invitation={request.initialAdminInvitation}
          requestId={request.id}
        />
      ) : null}
    </article>
  );
}
