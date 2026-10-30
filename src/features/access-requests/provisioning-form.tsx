"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { initialAccessRequestProvisioningState } from "@/features/access-requests/action-states";
import type { PlatformAccessRequestDetail } from "@/features/access-requests/platform-queries";
import { provisionApprovedAccessRequest } from "@/features/access-requests/provisioning-actions";
import { tenantProvisioningModuleSlugValues } from "@/features/access-requests/schemas";

const MODULE_LABELS: Record<string, string> = {
  records: "Records",
  admissions: "Admissions",
  finance: "Finance",
  examinations: "Examinations",
};

function fieldError(
  fieldErrors: Record<string, string[]> | undefined,
  field: string,
) {
  return fieldErrors?.[field]?.[0] ?? null;
}

function actionError(
  state: typeof initialAccessRequestProvisioningState | undefined,
) {
  return state?.ok === false ? state.error : null;
}

function actionSuccess(
  state: typeof initialAccessRequestProvisioningState | undefined,
) {
  return state?.ok === true ? state : null;
}

function ProvisioningSubmitButton() {
  return (
    <PendingButton pendingLabel="Provisioning school">
      Provision school
    </PendingButton>
  );
}

function slugFromName(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function eligibleModuleSlugs(request: PlatformAccessRequestDetail) {
  const requested = new Set(request.modulesOfInterest);
  return tenantProvisioningModuleSlugValues.filter((slug) =>
    requested.has(slug),
  );
}

export function AccessRequestProvisioningForm({
  request,
}: {
  request: PlatformAccessRequestDetail;
}) {
  const [provisioningState, formAction] = useActionState(
    provisionApprovedAccessRequest,
    initialAccessRequestProvisioningState,
  );
  const provisioningError = actionError(provisioningState);
  const provisioningSuccess = actionSuccess(provisioningState);
  const availableModules = eligibleModuleSlugs(request);
  const canProvision = request.status === "approved" && !request.tenantId;

  if (!canProvision) {
    const alreadyProvisioned =
      request.status === "provisioned" || Boolean(request.tenantId);

    return (
      <div className="space-y-3 rounded-lg border bg-muted/45 p-5">
        <h2 className="text-xl font-semibold">Permitted next actions</h2>
        <p className="text-sm leading-6 text-muted-foreground">
          School provisioning starts in S2.3 and requires an approved request.
        </p>
        <Button disabled type="button" variant="outline">
          {alreadyProvisioned
            ? "School already provisioned for this request"
            : "School provisioning requires an approved request in S2.3"}
        </Button>
      </div>
    );
  }

  if (availableModules.length === 0) {
    return (
      <div className="space-y-3 rounded-lg border bg-muted/45 p-5">
        <h2 className="text-xl font-semibold">School provisioning</h2>
        <p className="text-sm leading-6 text-muted-foreground">
          This approved request has no provisionable catalog modules selected.
          Add or re-capture a request for Records, Admissions, Finance, or
          Examinations before creating a school.
        </p>
        <Button disabled type="button" variant="outline">
          No provisionable modules on this request
        </Button>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-4 rounded-lg border p-5">
      <input name="requestId" type="hidden" value={request.id} />
      <input name="confirmation" type="hidden" value="provision" />

      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          School provisioning
        </p>
        <h2 className="text-xl font-semibold">Create school</h2>
        <p className="text-sm leading-6 text-muted-foreground">
          This will create a school, activate selected modules, create an
          initial school administrator membership, link this request, and record
          platform audit events. No production email invitation is sent in S2.3.
        </p>
      </div>

      <label className="grid gap-1 text-sm font-medium">
        School display name
        <input
          className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
          defaultValue={request.schoolName}
          name="tenantDisplayName"
        />
        {fieldError(provisioningError?.fieldErrors, "tenantDisplayName") ? (
          <span className="text-sm text-destructive">
            {fieldError(provisioningError?.fieldErrors, "tenantDisplayName")}
          </span>
        ) : null}
      </label>

      <label className="grid gap-1 text-sm font-medium">
        School legal name
        <input
          className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
          defaultValue={request.schoolName}
          name="tenantLegalName"
        />
      </label>

      <label className="grid gap-1 text-sm font-medium">
        School slug
        <input
          className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
          defaultValue={slugFromName(request.schoolName)}
          name="tenantSlug"
        />
        {fieldError(provisioningError?.fieldErrors, "tenantSlug") ? (
          <span className="text-sm text-destructive">
            {fieldError(provisioningError?.fieldErrors, "tenantSlug")}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">
            Lowercase letters, numbers, and single hyphens only.
          </span>
        )}
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium">
          Initial school status
          <select
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            defaultValue="setup"
            name="tenantStatus"
          >
            <option value="setup">Setup</option>
            <option value="active">Active</option>
          </select>
        </label>

        <label className="grid gap-1 text-sm font-medium">
          Subscription status
          <select
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            defaultValue="trial"
            name="subscriptionStatus"
          >
            <option value="trial">Trial</option>
            <option value="active">Active</option>
            <option value="past_due">Past due</option>
            <option value="suspended">Suspended</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1 text-sm font-medium">
          School type
          <input
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            defaultValue={request.schoolType ?? ""}
            name="schoolType"
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Country code
          <input
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            defaultValue="NG"
            name="countryCode"
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Time zone
          <input
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            defaultValue="Africa/Lagos"
            name="timeZone"
          />
        </label>
      </div>

      <label className="grid gap-1 text-sm font-medium">
        Baseline branding accent
        <input
          className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
          defaultValue="#0F766E"
          name="brandingAccentColor"
        />
      </label>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Initial modules</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {availableModules.map((slug) => (
            <label
              className="flex items-start gap-2 rounded-md border bg-background p-3 text-sm"
              key={slug}
            >
              <input
                className="mt-1"
                defaultChecked
                name="moduleSlugs"
                type="checkbox"
                value={slug}
              />
              <span>
                <span className="block font-medium">
                  {MODULE_LABELS[slug] ?? slug}
                </span>
                <span className="text-muted-foreground">
                  Create an initial school module activation row.
                </span>
              </span>
            </label>
          ))}
        </div>
        {fieldError(provisioningError?.fieldErrors, "moduleSlugs") ? (
          <span className="text-sm text-destructive">
            {fieldError(provisioningError?.fieldErrors, "moduleSlugs")}
          </span>
        ) : null}
      </fieldset>

      <div className="space-y-3 rounded-md border bg-muted/45 p-4">
        <h3 className="text-sm font-semibold">Initial school administrator</h3>
        <label className="grid gap-1 text-sm font-medium">
          Name
          <input
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            defaultValue={request.contactName}
            name="initialAdminName"
          />
          {fieldError(provisioningError?.fieldErrors, "initialAdminName") ? (
            <span className="text-sm text-destructive">
              {fieldError(provisioningError?.fieldErrors, "initialAdminName")}
            </span>
          ) : null}
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Email
          <input
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            defaultValue={request.contactEmail}
            name="initialAdminEmail"
            type="email"
          />
          {fieldError(provisioningError?.fieldErrors, "initialAdminEmail") ? (
            <span className="text-sm text-destructive">
              {fieldError(provisioningError?.fieldErrors, "initialAdminEmail")}
            </span>
          ) : null}
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Phone
          <input
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            defaultValue={request.contactPhone ?? ""}
            name="initialAdminPhone"
          />
        </label>
      </div>

      <FeedbackMessage tone="warning">
        Side effects: school, membership, selected module activations, access
        request linkage, and platform audit events will be created. Invitation
        delivery remains a later controlled workflow.
      </FeedbackMessage>

      {provisioningError && !provisioningError.fieldErrors ? (
        <FeedbackMessage tone="error">
          {provisioningError.message}
        </FeedbackMessage>
      ) : null}
      {provisioningSuccess?.data.tenantId ? (
        <FeedbackMessage tone="success">
          School {provisioningSuccess.data.tenantSlug} was provisioned.
          Invitation status: {provisioningSuccess.data.invitationStatus}.
        </FeedbackMessage>
      ) : null}

      <ProvisioningSubmitButton />
    </form>
  );
}
