"use client";

import { useActionState, useEffect, useState } from "react";

import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import {
  initialInstitutionProfileUpdateState,
  type InstitutionProfileUpdateState,
} from "@/features/tenants/action-states";
import { updateInstitutionProfile } from "@/features/tenants/actions";
import {
  formatInstitutionTypeLabel,
  institutionTypeValues,
} from "@/features/tenants/institution-profile-options";
import type { SchoolTenantSettingsSummary } from "@/features/tenants/school-settings-queries";

function fieldError(
  fieldErrors: Record<string, string[]> | undefined,
  field: string,
) {
  return fieldErrors?.[field]?.[0] ?? null;
}

function actionError(state: InstitutionProfileUpdateState | undefined) {
  return state?.ok === false ? state.error : null;
}

function actionSuccess(state: InstitutionProfileUpdateState | undefined) {
  return state?.ok === true && state.data.tenantId ? state : null;
}

const countryCodeRegex = /^[A-Za-z]{2}$/;

// Live feedback (2026-09-03): this form previously had no disabled logic at
// all - no required fields, no validity check, no dirty-check, so it was
// submittable completely empty AND resubmittable unchanged indefinitely.
// Mirrors FeeCategoryPaymentPlanRow's lastSaved*/isValid/isDirty pattern
// (project-context.md's UI standard). Not a full duplicate of
// institutionProfileSchema's server-side regexes - just enough to catch a
// genuinely empty/incomplete submission; the RPC remains the real
// authority.
function InstitutionProfileSubmitButton({ disabled }: { disabled: boolean }) {
  return (
    <PendingButton disabled={disabled} pendingLabel="Saving profile">
      Save profile
    </PendingButton>
  );
}

export function InstitutionProfileForm({
  settings,
}: {
  settings: SchoolTenantSettingsSummary;
}) {
  const [state, formAction] = useActionState(
    updateInstitutionProfile,
    initialInstitutionProfileUpdateState,
  );
  const error = actionError(state);
  const success = actionSuccess(state);
  const initialSelectedTypes =
    settings.institutionTypes.length > 0
      ? settings.institutionTypes
      : settings.primaryInstitutionType
        ? [settings.primaryInstitutionType]
        : [];

  const [displayName, setDisplayName] = useState(settings.displayName);
  const [legalName, setLegalName] = useState(settings.legalName ?? "");
  const [selectedTypes, setSelectedTypes] =
    useState<string[]>(initialSelectedTypes);
  const [primaryInstitutionType, setPrimaryInstitutionType] = useState<string>(
    settings.primaryInstitutionType ?? "",
  );
  const [countryCode, setCountryCode] = useState(settings.countryCode ?? "NG");
  const [timeZone, setTimeZone] = useState(settings.timeZone);

  const [lastSaved, setLastSaved] = useState({
    displayName: settings.displayName,
    legalName: settings.legalName ?? "",
    selectedTypes: initialSelectedTypes as string[],
    primaryInstitutionType: settings.primaryInstitutionType ?? "",
    countryCode: settings.countryCode ?? "NG",
    timeZone: settings.timeZone,
  });

  useEffect(() => {
    if (state.ok) {
      setLastSaved({
        displayName,
        legalName,
        selectedTypes,
        primaryInstitutionType,
        countryCode,
        timeZone,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  function toggleInstitutionType(value: string, checked: boolean) {
    setSelectedTypes((prev) =>
      checked ? [...prev, value] : prev.filter((v) => v !== value),
    );
  }

  const isValid =
    displayName.trim().length >= 2 &&
    selectedTypes.length > 0 &&
    primaryInstitutionType !== "" &&
    selectedTypes.includes(primaryInstitutionType) &&
    timeZone.trim().length >= 3 &&
    (countryCode.trim() === "" || countryCodeRegex.test(countryCode.trim()));

  const isDirty =
    displayName !== lastSaved.displayName ||
    legalName !== lastSaved.legalName ||
    primaryInstitutionType !== lastSaved.primaryInstitutionType ||
    countryCode !== lastSaved.countryCode ||
    timeZone !== lastSaved.timeZone ||
    selectedTypes.length !== lastSaved.selectedTypes.length ||
    selectedTypes.some((v) => !lastSaved.selectedTypes.includes(v));

  return (
    <form action={formAction} className="space-y-5 rounded-lg border p-5">
      <input name="tenantId" type="hidden" value={settings.id} />
      <input name="tenantSlug" type="hidden" value={settings.slug} />

      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Institution profile
        </p>
        <h2 className="text-xl font-semibold">Configure institution model</h2>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Update the school identity and choose every institution type that
          applies. Academic sessions, classes, departments, and subjects are
          configured in later school setup workflows.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium">
          Display name
          <input
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            name="displayName"
            onChange={(e) => setDisplayName(e.target.value)}
            required
            value={displayName}
          />
          {fieldError(error?.fieldErrors, "displayName") ? (
            <span className="text-sm text-destructive">
              {fieldError(error?.fieldErrors, "displayName")}
            </span>
          ) : null}
        </label>

        <label className="grid gap-1 text-sm font-medium">
          Legal name
          <input
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            name="legalName"
            onChange={(e) => setLegalName(e.target.value)}
            value={legalName}
          />
          {fieldError(error?.fieldErrors, "legalName") ? (
            <span className="text-sm text-destructive">
              {fieldError(error?.fieldErrors, "legalName")}
            </span>
          ) : null}
        </label>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Institution types</legend>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {institutionTypeValues.map((value) => (
            <label
              className="flex min-h-20 items-start gap-2 rounded-md border bg-background p-3 text-sm"
              key={value}
            >
              <input
                checked={selectedTypes.includes(value)}
                className="mt-1"
                name="institutionTypes"
                onChange={(e) => toggleInstitutionType(value, e.target.checked)}
                type="checkbox"
                value={value}
              />
              <span>
                <span className="block font-medium">
                  {formatInstitutionTypeLabel(value)}
                </span>
                <span className="text-muted-foreground">
                  Include this operating model for the school profile.
                </span>
              </span>
            </label>
          ))}
        </div>
        {fieldError(error?.fieldErrors, "institutionTypes") ? (
          <span className="block text-sm text-destructive">
            {fieldError(error?.fieldErrors, "institutionTypes")}
          </span>
        ) : null}
      </fieldset>

      <div className="grid gap-4 md:grid-cols-3">
        <label className="grid gap-1 text-sm font-medium">
          Primary institution type
          <select
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            name="primaryInstitutionType"
            onChange={(e) => setPrimaryInstitutionType(e.target.value)}
            required
            value={primaryInstitutionType}
          >
            <option disabled value="">
              Choose primary type
            </option>
            {institutionTypeValues.map((value) => (
              <option key={value} value={value}>
                {formatInstitutionTypeLabel(value)}
              </option>
            ))}
          </select>
          {fieldError(error?.fieldErrors, "primaryInstitutionType") ? (
            <span className="text-sm text-destructive">
              {fieldError(error?.fieldErrors, "primaryInstitutionType")}
            </span>
          ) : null}
        </label>

        <label className="grid gap-1 text-sm font-medium">
          Country code
          <input
            className="h-10 rounded-md border border-input bg-background px-3 text-sm uppercase outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            maxLength={2}
            name="countryCode"
            onChange={(e) => setCountryCode(e.target.value)}
            value={countryCode}
          />
          {fieldError(error?.fieldErrors, "countryCode") ? (
            <span className="text-sm text-destructive">
              {fieldError(error?.fieldErrors, "countryCode")}
            </span>
          ) : null}
        </label>

        <label className="grid gap-1 text-sm font-medium">
          Time zone
          <input
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            name="timeZone"
            onChange={(e) => setTimeZone(e.target.value)}
            required
            value={timeZone}
          />
          {fieldError(error?.fieldErrors, "timeZone") ? (
            <span className="text-sm text-destructive">
              {fieldError(error?.fieldErrors, "timeZone")}
            </span>
          ) : null}
        </label>
      </div>

      <FeedbackMessage tone="neutral">
        Saving updates the school profile, keeps the primary type compatible
        with existing school type reads, and writes an audit event with previous
        and new values.
      </FeedbackMessage>

      {error && !error.fieldErrors ? (
        <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
      ) : null}

      {success ? (
        <FeedbackMessage tone="success">
          Institution profile saved for {success.data.tenantSlug}.
        </FeedbackMessage>
      ) : null}

      <InstitutionProfileSubmitButton disabled={!isValid || !isDirty} />
    </form>
  );
}
