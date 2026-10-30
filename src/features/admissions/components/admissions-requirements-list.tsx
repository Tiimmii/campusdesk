"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import {
  ADMISSIONS_REQUIREMENT_FIELD_KEY_VALUES,
  ADMISSIONS_REQUIREMENT_KIND_LABELS,
  type AdmissionsRequirementFieldKey,
} from "@/features/admissions/constants";
import type {
  AdmissionsRequirementPeriodOption,
  AdmissionsRequirementRow,
} from "@/features/admissions/queries";
import { initialAdmissionsRequirementActionState } from "@/features/admissions/action-states";
import { initializeAdmissionsRequirements } from "@/features/admissions/actions";
import { AdmissionsRequirementCreateDialog } from "@/features/admissions/components/admissions-requirement-create-dialog";
import { AdmissionsRequirementEditDialog } from "@/features/admissions/components/admissions-requirement-edit-dialog";
import { AdmissionsRequirementArchiveDialog } from "@/features/admissions/components/admissions-requirement-archive-dialog";

function formatDate(value: string | null) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function RequirementsInitializer({
  tenantId,
  tenantSlug,
  selectedPeriod,
  availableSourcePeriods,
}: {
  tenantId: string;
  tenantSlug: string;
  selectedPeriod: AdmissionsRequirementPeriodOption;
  availableSourcePeriods: AdmissionsRequirementPeriodOption[];
}) {
  const [state, formAction, isPending] = useActionState(
    initializeAdmissionsRequirements,
    initialAdmissionsRequirementActionState,
  );
  const previousSuccessIdRef = useRef("");
  const error = state.ok === false ? state.error : null;

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Requirements initialized.");
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
  }, [state]);

  return (
    <div className="space-y-4 rounded-lg border border-dashed p-6">
      <div className="space-y-1 text-center">
        <h2 className="font-semibold">No requirements for this period yet.</h2>
        <p className="text-sm text-muted-foreground">
          Start blank or copy from a previous period. Either way, the result is
          a snapshot for {selectedPeriod.title}; future edits will not mutate
          another period.
        </p>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <form action={formAction} className="rounded-lg border p-4">
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input
            name="admissionPeriodId"
            type="hidden"
            value={selectedPeriod.id}
          />
          <input name="mode" type="hidden" value="blank" />
          <input
            name="confirmation"
            type="hidden"
            value="confirm-admissions-requirements-initialize"
          />
          <h3 className="font-medium">Start blank</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Create an empty configuration for this admission period and add
            requirements manually.
          </p>
          <PendingButton
            className="mt-4"
            pendingLabel="Starting"
            disabled={isPending}
            variant="outline"
          >
            Start blank
          </PendingButton>
        </form>

        <form action={formAction} className="rounded-lg border p-4">
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input
            name="admissionPeriodId"
            type="hidden"
            value={selectedPeriod.id}
          />
          <input name="mode" type="hidden" value="copy" />
          <input
            name="confirmation"
            type="hidden"
            value="confirm-admissions-requirements-initialize"
          />
          <h3 className="font-medium">Copy from previous period</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Copy active requirements into {selectedPeriod.title} as independent
            rows.
          </p>
          <label className="mt-3 grid gap-1 text-sm font-medium">
            Source period
            <select
              className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
              disabled={availableSourcePeriods.length === 0 || isPending}
              name="sourceAdmissionPeriodId"
              required
            >
              <option value="">Choose a source period</option>
              {availableSourcePeriods.map((period) => (
                <option key={period.id} value={period.id}>
                  {period.title} ({period.requirementsCount} requirements)
                </option>
              ))}
            </select>
          </label>
          {error?.fieldErrors?.sourceAdmissionPeriodId?.[0] ? (
            <p className="mt-2 text-xs text-destructive">
              {error.fieldErrors.sourceAdmissionPeriodId[0]}
            </p>
          ) : null}
          <PendingButton
            className="mt-4"
            pendingLabel="Copying"
            disabled={availableSourcePeriods.length === 0 || isPending}
          >
            Copy requirements
          </PendingButton>
        </form>
      </div>
    </div>
  );
}

export function AdmissionsRequirementsList({
  tenantId,
  tenantSlug,
  periods,
  selectedPeriod,
  invalidRequestedPeriod,
  availableSourcePeriods,
  requirements,
  canManage,
}: {
  tenantId: string;
  tenantSlug: string;
  periods: AdmissionsRequirementPeriodOption[];
  selectedPeriod: AdmissionsRequirementPeriodOption | null;
  invalidRequestedPeriod: boolean;
  availableSourcePeriods: AdmissionsRequirementPeriodOption[];
  requirements: AdmissionsRequirementRow[];
  canManage: boolean;
}) {
  const [editTarget, setEditTarget] = useState<AdmissionsRequirementRow | null>(
    null,
  );
  const [archiveTarget, setArchiveTarget] =
    useState<AdmissionsRequirementRow | null>(null);

  const usedFieldKeys = new Set(
    requirements
      .filter((requirement) => requirement.kind === "field")
      .map((requirement) => requirement.fieldKey),
  );
  const availableFieldKeys = ADMISSIONS_REQUIREMENT_FIELD_KEY_VALUES.filter(
    (key) => !usedFieldKeys.has(key),
  ) as AdmissionsRequirementFieldKey[];

  if (!selectedPeriod) {
    return (
      <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
        Create an admission period before configuring period-specific
        requirements.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {invalidRequestedPeriod ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          The selected admission period link is no longer valid. Showing{" "}
          {selectedPeriod.title} instead.
        </div>
      ) : null}

      <div className="rounded-lg border p-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold">{selectedPeriod.title}</h2>
              <Badge variant="outline">{selectedPeriod.statusLabel}</Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              Opens: {formatDate(selectedPeriod.opensAt)} · Closes:{" "}
              {formatDate(selectedPeriod.closesAt)}
            </p>
            <p className="text-sm text-muted-foreground">
              Public link preview:{" "}
              <code className="rounded bg-muted px-2 py-1 text-xs">
                {selectedPeriod.publicLinkPreview}
              </code>
            </p>
          </div>
          <label className="grid gap-1 text-sm font-medium">
            Admission period
            <select
              className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(event) => {
                window.location.href = `/${tenantSlug}/admissions/requirements?period=${event.target.value}`;
              }}
              value={selectedPeriod.id}
            >
              {periods.map((period) => (
                <option key={period.id} value={period.id}>
                  {period.title} ({period.requirementsCount})
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="flex items-center justify-between gap-4">
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Applicants for {selectedPeriod.title} must satisfy every required item
          below to submit an application. Optional requirements can still be
          filled in but will not block submission.
        </p>
        {canManage ? (
          <AdmissionsRequirementCreateDialog
            admissionPeriodId={selectedPeriod.id}
            availableFieldKeys={availableFieldKeys}
            selectedPeriodTitle={selectedPeriod.title}
            tenantId={tenantId}
            tenantSlug={tenantSlug}
          />
        ) : null}
      </div>

      {requirements.length === 0 ? (
        selectedPeriod.requirementsInitialized ? (
          <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            This period is initialized with no extra requirements. Applicants
            will only provide the base application fields until you add a
            requirement.
          </div>
        ) : canManage ? (
          <RequirementsInitializer
            availableSourcePeriods={availableSourcePeriods}
            selectedPeriod={selectedPeriod}
            tenantId={tenantId}
            tenantSlug={tenantSlug}
          />
        ) : (
          <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            No admissions requirements configured for this period yet. The
            public application will only ask for an applicant&apos;s first and
            last name until one is added.
          </div>
        )
      ) : (
        <ul className="space-y-3">
          {requirements.map((requirement) => (
            <li
              className="flex items-start justify-between gap-4 rounded-lg border p-4"
              key={requirement.id}
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Badge variant="outline">
                    {ADMISSIONS_REQUIREMENT_KIND_LABELS[requirement.kind]}
                  </Badge>
                  <Badge variant={requirement.isRequired ? "default" : "muted"}>
                    {requirement.isRequired ? "Required" : "Optional"}
                  </Badge>
                </div>
                <p className="font-medium">{requirement.label}</p>
                {requirement.helperText ? (
                  <p className="text-sm text-muted-foreground">
                    {requirement.helperText}
                  </p>
                ) : null}
              </div>

              {canManage ? (
                <div className="flex shrink-0 gap-2">
                  <Button
                    onClick={() => setEditTarget(requirement)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Edit
                  </Button>
                  <Button
                    onClick={() => setArchiveTarget(requirement)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Archive
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {editTarget ? (
        <AdmissionsRequirementEditDialog
          admissionPeriodId={selectedPeriod.id}
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          open={Boolean(editTarget)}
          requirement={editTarget}
          selectedPeriodTitle={selectedPeriod.title}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}

      {archiveTarget ? (
        <AdmissionsRequirementArchiveDialog
          admissionPeriodId={selectedPeriod.id}
          onOpenChange={(open) => {
            if (!open) setArchiveTarget(null);
          }}
          open={Boolean(archiveTarget)}
          requirement={archiveTarget}
          selectedPeriodTitle={selectedPeriod.title}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}

      <Link
        className="inline-flex text-sm font-medium text-primary underline-offset-4 hover:underline"
        href={`/${tenantSlug}/admissions`}
      >
        Back to admission periods
      </Link>
    </div>
  );
}
