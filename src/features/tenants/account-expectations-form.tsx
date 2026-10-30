"use client";

import { useActionState, useEffect, useRef, useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import {
  initialAccountExpectationsUpdateState,
  type AccountExpectationsUpdateState,
} from "@/features/tenants/action-states";
import { updateAccountExpectations } from "@/features/tenants/actions";
import type { SchoolTenantSettingsSummary } from "@/features/tenants/school-settings-queries";

type AccountRequirement = "required" | "optional" | "disabled";

const ACCOUNT_REQUIREMENT_OPTIONS: {
  value: AccountRequirement;
  label: string;
  description: string;
}[] = [
  {
    value: "required",
    label: "Required",
    description: "An account must exist before related access is granted.",
  },
  {
    value: "optional",
    label: "Optional",
    description: "An account may exist; access is not blocked without one.",
  },
  {
    value: "disabled",
    label: "Disabled",
    description: "Accounts are not expected for this group.",
  },
];

function formatRequirementLabel(value: string) {
  return (
    ACCOUNT_REQUIREMENT_OPTIONS.find((option) => option.value === value)
      ?.label ?? value
  );
}

function actionError(state: AccountExpectationsUpdateState | undefined) {
  return state?.ok === false ? state.error : null;
}

function actionSuccess(state: AccountExpectationsUpdateState | undefined) {
  return state?.ok === true && state.data.tenantId ? state : null;
}

function AccountExpectationsSubmitButton() {
  return (
    <PendingButton pendingLabel="Saving account expectations">
      Save account expectations
    </PendingButton>
  );
}

export function AccountExpectationsForm({
  settings,
}: {
  settings: SchoolTenantSettingsSummary;
}) {
  const [state, formAction, isPending] = useActionState(
    updateAccountExpectations,
    initialAccountExpectationsUpdateState,
  );
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [parentAccountRequirement, setParentAccountRequirement] =
    useState<AccountRequirement>(settings.parentAccountRequirement);
  const [studentAccountRequirement, setStudentAccountRequirement] =
    useState<AccountRequirement>(settings.studentAccountRequirement);

  const error = actionError(state);
  const success = actionSuccess(state);
  const confirmationError = error?.fieldErrors?.confirmation?.[0];
  const showError = Boolean(error && !error.fieldErrors);
  const hasChanges =
    parentAccountRequirement !== settings.parentAccountRequirement ||
    studentAccountRequirement !== settings.studentAccountRequirement;

  // Resync local draft selections when the saved settings change from an
  // external source (e.g. another admin's concurrent edit, or a fresh
  // server read after revalidation), so `hasChanges` and the dialog's
  // displayed values never compare against a stale baseline.
  useEffect(() => {
    setParentAccountRequirement(settings.parentAccountRequirement);
    setStudentAccountRequirement(settings.studentAccountRequirement);
  }, [settings.parentAccountRequirement, settings.studentAccountRequirement]);

  // Close the confirmation dialog on a fresh success transition only, so
  // reopening it later — when `success` is still stale-truthy from a prior
  // submission — does not immediately snap it shut again.
  const previousShowSuccessRef = useRef(false);
  useEffect(() => {
    const showSuccess = Boolean(success);
    if (showSuccess && !previousShowSuccessRef.current && isDialogOpen) {
      setIsDialogOpen(false);
    }
    previousShowSuccessRef.current = showSuccess;
  }, [success, isDialogOpen]);

  return (
    <section
      aria-labelledby="account-expectations-heading"
      className="space-y-5 rounded-lg border p-5"
    >
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Account expectations
        </p>
        <h2 className="text-xl font-semibold" id="account-expectations-heading">
          Configure parent and student accounts
        </h2>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Set whether parent and student accounts are required, optional, or
          disabled for this school. This is a policy setting only — onboarding,
          portal access, admissions, and exam behavior will read this
          configuration once those features ship. Nothing is enforced today.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium">
          Parent account requirement
          <select
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            onChange={(event) =>
              setParentAccountRequirement(
                event.target.value as AccountRequirement,
              )
            }
            value={parentAccountRequirement}
          >
            {ACCOUNT_REQUIREMENT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <span className="text-xs text-muted-foreground">
            {
              ACCOUNT_REQUIREMENT_OPTIONS.find(
                (option) => option.value === parentAccountRequirement,
              )?.description
            }
          </span>
        </label>

        <label className="grid gap-1 text-sm font-medium">
          Student account requirement
          <select
            className="h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            onChange={(event) =>
              setStudentAccountRequirement(
                event.target.value as AccountRequirement,
              )
            }
            value={studentAccountRequirement}
          >
            {ACCOUNT_REQUIREMENT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <span className="text-xs text-muted-foreground">
            {
              ACCOUNT_REQUIREMENT_OPTIONS.find(
                (option) => option.value === studentAccountRequirement,
              )?.description
            }
          </span>
        </label>
      </div>

      {success ? (
        <FeedbackMessage tone="success">
          Account expectations saved for {success.data.tenantSlug}.
        </FeedbackMessage>
      ) : null}

      <Button
        disabled={!hasChanges}
        onClick={() => setIsDialogOpen(true)}
        type="button"
      >
        Save account expectations
      </Button>

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent
          showCloseButton={!isPending}
          onEscapeKeyDown={(e) => {
            if (isPending) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isPending) e.preventDefault();
          }}
        >
          <form action={formAction}>
            <input name="tenantId" type="hidden" value={settings.id} />
            <input name="tenantSlug" type="hidden" value={settings.slug} />
            <input
              name="parentAccountRequirement"
              type="hidden"
              value={parentAccountRequirement}
            />
            <input
              name="studentAccountRequirement"
              type="hidden"
              value={studentAccountRequirement}
            />

            <DialogHeader>
              <DialogTitle>Confirm account expectations change</DialogTitle>
              <DialogDescription>
                Target school: {settings.displayName}.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4">
              <div className="space-y-2 rounded-lg border bg-muted/50 p-4 text-sm">
                <p className="font-medium">Parent account requirement</p>
                <p className="text-muted-foreground">
                  {formatRequirementLabel(settings.parentAccountRequirement)}{" "}
                  &rarr; {formatRequirementLabel(parentAccountRequirement)}
                </p>
                <p className="font-medium">Student account requirement</p>
                <p className="text-muted-foreground">
                  {formatRequirementLabel(settings.studentAccountRequirement)}{" "}
                  &rarr; {formatRequirementLabel(studentAccountRequirement)}
                </p>
              </div>

              <div className="space-y-2 rounded-lg border bg-muted/50 p-4 text-sm">
                <p className="font-medium">Confirmation details</p>
                <p className="text-muted-foreground">
                  Future impact: once onboarding, portal access, admissions, and
                  exam features ship, they will read these settings to decide
                  whether parent and student accounts are required. No such
                  enforcement happens today.
                </p>
                <p className="text-muted-foreground">
                  Audit consequence: this change is recorded with the actor,
                  school, previous values, and new values.
                </p>
                <label className="flex items-start gap-2 text-sm font-medium">
                  <input
                    className="mt-1 h-4 w-4"
                    name="confirmation"
                    required
                    type="checkbox"
                    value="confirm-account-expectations-change"
                  />
                  I confirm this account expectations change.
                </label>
              </div>

              {confirmationError ? (
                <FeedbackMessage tone="error">
                  {confirmationError}
                </FeedbackMessage>
              ) : null}
              {showError && error ? (
                <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
              ) : null}
            </div>

            <DialogFooter>
              <Button
                disabled={isPending}
                onClick={() => setIsDialogOpen(false)}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <AccountExpectationsSubmitButton />
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
