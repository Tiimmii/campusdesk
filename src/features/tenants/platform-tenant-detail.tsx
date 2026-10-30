"use client";

import Link from "next/link";
import {
  auditLogListHref,
  resetAuditLogListParams,
} from "@/features/audit/filters";
import {
  useActionState,
  useEffect,
  useOptimistic,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DetailItem } from "@/components/admin/detail-item";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import {
  initialBroadcastCreditsAdjustState,
  initialBroadcastCreditsGrantState,
  initialTenantModuleActivationState,
  initialTenantStatusUpdateState,
  initialTenantSubscriptionStatusUpdateState,
  type BroadcastCreditsAdjustState,
  type BroadcastCreditsGrantState,
  type TenantModuleActivationState,
} from "@/features/tenants/action-states";
import {
  updateTenantModuleActivation,
  updateTenantStatus,
  updateTenantSubscriptionStatus,
} from "@/features/tenants/actions";
import {
  grantBroadcastCredits,
  setBroadcastCreditBalance,
} from "@/features/tenants/broadcast-credits-actions";
import { PaymentCommissionSettingsControl } from "@/features/tenants/components/payment-commission-settings-control";
import type {
  PlatformTenantDetail as TenantDetail,
  PlatformTenantModule,
  getPlatformTenantAnalyticsSummary,
} from "@/features/tenants/platform-queries";
import { TenantAnalyticsView } from "@/features/analytics/components/tenant-analytics-view";
import { PlatformGrowthChart } from "@/features/analytics/components/platform-growth-chart";
import type { RecordGrowthPoint } from "@/features/analytics/platform-growth-query";
import type { CurrentTenantBranding } from "@/features/branding/queries";

function formatDate(value: string | null) {
  if (!value) {
    return "Not recorded";
  }

  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatCount(value: number | null, unavailableLabel: string) {
  return typeof value === "number" ? value.toLocaleString() : unavailableLabel;
}

function ModuleSubmitButton({ enabled }: { enabled: boolean }) {
  return (
    <PendingButton
      pendingLabel="Saving module setting"
      variant={enabled ? "outline" : "default"}
    >
      {enabled ? "Disable module" : "Enable module"}
    </PendingButton>
  );
}

function TenantStatusSubmitButton({ nextStatus }: { nextStatus: string }) {
  return (
    <PendingButton
      pendingLabel="Saving school status"
      variant={nextStatus === "suspended" ? "destructive" : "default"}
    >
      {nextStatus === "suspended" ? "Suspend school" : "Reactivate school"}
    </PendingButton>
  );
}

function TenantStatusControl({
  tenant,
  nextStatus,
}: {
  tenant: TenantDetail;
  nextStatus: "active" | "suspended";
}) {
  const [state, formAction, isPending] = useActionState(
    updateTenantStatus,
    initialTenantStatusUpdateState,
  );
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const fieldErrors = state.ok ? undefined : state.error.fieldErrors;
  const reasonError = fieldErrors?.reason?.[0];
  const confirmationError = fieldErrors?.confirmation?.[0];
  const showSuccess = state.ok && state.data.newStatus === nextStatus;
  const showError =
    !state.ok &&
    !state.error.fieldErrors &&
    state.error.code !== "VALIDATION_FAILED";
  const isSuspending = nextStatus === "suspended";

  // Close the confirmation dialog on a fresh success transition only, so
  // reopening it later — when `showSuccess` is still stale-true from a prior
  // submission — does not immediately snap it shut again.
  const previousShowSuccessRef = useRef(false);
  useEffect(() => {
    if (showSuccess && !previousShowSuccessRef.current && isDialogOpen) {
      setIsDialogOpen(false);
    }
    previousShowSuccessRef.current = showSuccess;
  }, [showSuccess, isDialogOpen]);

  // Toast on state transition (success or non-field error).
  const prevStateRef = useRef(initialTenantStatusUpdateState);
  useEffect(() => {
    if (state === prevStateRef.current) return;
    prevStateRef.current = state;
    if (state.ok && state.data.newStatus === nextStatus) {
      toast.success(state.message ?? "School status updated.");
    } else if (!state.ok && state.error.code !== "VALIDATION_FAILED") {
      toast.error(state.error.message);
    }
  }, [state, nextStatus]);

  return (
    <div className="space-y-4 rounded-lg border p-4">
      <div className="space-y-2">
        <h3 className="text-base font-semibold">
          {isSuspending ? "Suspend school" : "Reactivate school"}
        </h3>
        <p className="text-sm leading-6 text-muted-foreground">
          {isSuspending
            ? `Suspend ${tenant.displayName} and block protected school access.`
            : `Reactivate ${tenant.displayName} and restore protected school access.`}
        </p>
      </div>

      <Button
        onClick={() => setIsDialogOpen(true)}
        type="button"
        variant={isSuspending ? "destructive" : "default"}
      >
        {isSuspending ? "Suspend school" : "Reactivate school"}
      </Button>

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent
          onEscapeKeyDown={(e) => {
            if (isPending) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isPending) e.preventDefault();
          }}
          showCloseButton={!isPending}
        >
          <form action={formAction}>
            <input name="tenantId" type="hidden" value={tenant.id} />
            <input name="tenantSlug" type="hidden" value={tenant.slug} />
            <input name="nextStatus" type="hidden" value={nextStatus} />

            <DialogHeader>
              <DialogTitle>Confirm school status change</DialogTitle>
              <DialogDescription>
                Target school: {tenant.displayName}. Intended new state:{" "}
                {nextStatus}.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <label
                  className="text-sm font-medium"
                  htmlFor={`${nextStatus}-reason`}
                >
                  {isSuspending ? "Suspension reason" : "Reactivation note"}
                </label>
                <textarea
                  className="min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  id={`${nextStatus}-reason`}
                  name="reason"
                  placeholder={
                    isSuspending
                      ? "Explain why this school is being suspended."
                      : "Optional note for the reactivation audit."
                  }
                  required={isSuspending}
                />
              </div>

              <div className="space-y-2 rounded-lg border bg-muted/50 p-4 text-sm">
                <p className="font-medium">Confirmation details</p>
                <p className="text-muted-foreground">
                  Access impact: suspended schools cannot access protected
                  school application areas and will see a suspended-state
                  screen.
                </p>
                <p className="text-muted-foreground">
                  Audit consequence: Platform records the actor, school, reason,
                  previous status, and new status when this change is saved.
                </p>
                <label className="flex items-start gap-2 text-sm font-medium">
                  <input
                    className="mt-1 h-4 w-4"
                    name="confirmation"
                    required
                    type="checkbox"
                    value="confirm-tenant-status-change"
                  />
                  I confirm this Platform school status change.
                </label>
              </div>

              {reasonError ? (
                <FeedbackMessage tone="error">{reasonError}</FeedbackMessage>
              ) : null}
              {confirmationError ? (
                <FeedbackMessage tone="error">
                  {confirmationError}
                </FeedbackMessage>
              ) : null}
              {showError ? (
                <FeedbackMessage tone="error">
                  {state.error.message}
                </FeedbackMessage>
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
              <TenantStatusSubmitButton nextStatus={nextStatus} />
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function TenantStatusControls({ tenant }: { tenant: TenantDetail }) {
  const canSuspend = tenant.status === "active" || tenant.status === "setup";
  const canReactivate = tenant.status === "suspended";

  return (
    <section
      className="space-y-4 rounded-lg border bg-card p-5"
      aria-labelledby="tenant-status-controls-heading"
    >
      <div className="space-y-2">
        <h2
          id="tenant-status-controls-heading"
          className="text-xl font-semibold"
        >
          School status controls
        </h2>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Suspend or reactivate this school from Platform. Status changes are
          server-authorized, persisted with audit records, and enforced by
          protected school routes.
        </p>
      </div>

      <Badge className="w-fit px-3 py-2 text-sm" variant="muted">
        Current status: {tenant.status}
      </Badge>

      <div className="grid gap-4 lg:grid-cols-2">
        {canSuspend ? (
          <TenantStatusControl tenant={tenant} nextStatus="suspended" />
        ) : null}
        {canReactivate ? (
          <TenantStatusControl tenant={tenant} nextStatus="active" />
        ) : null}
        {!canSuspend && !canReactivate ? (
          <p className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
            School status controls are unavailable for archived or unsupported
            school states.
          </p>
        ) : null}
      </div>
    </section>
  );
}

const SUBSCRIPTION_STATUS_OPTIONS = [
  "trial",
  "active",
  "past_due",
  "suspended",
  "cancelled",
] as const;

// User-reported gap: tenants.subscription_status was only ever set once,
// at provisioning time - Platform had no way to correct/upgrade/downgrade it
// afterward despite this page displaying it as if it were live governance
// data. Mirrors TenantStatusControl's exact dialog/confirmation shape, but
// as a single select-driven form (5 valid values, no restricted state
// machine requested) rather than two separate suspend/reactivate buttons.
function TenantSubscriptionStatusControl({ tenant }: { tenant: TenantDetail }) {
  const [state, formAction, isPending] = useActionState(
    updateTenantSubscriptionStatus,
    initialTenantSubscriptionStatusUpdateState,
  );
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [nextSubscriptionStatus, setNextSubscriptionStatus] = useState(
    tenant.subscriptionStatus,
  );
  const fieldErrors = state.ok ? undefined : state.error.fieldErrors;
  const confirmationError = fieldErrors?.confirmation?.[0];
  const showError =
    !state.ok &&
    !state.error.fieldErrors &&
    state.error.code !== "VALIDATION_FAILED";

  const previousShowSuccessRef = useRef(false);
  const showSuccess =
    state.ok && state.data.newSubscriptionStatus === nextSubscriptionStatus;
  useEffect(() => {
    if (showSuccess && !previousShowSuccessRef.current && isDialogOpen) {
      setIsDialogOpen(false);
    }
    previousShowSuccessRef.current = showSuccess;
  }, [showSuccess, isDialogOpen]);

  const prevStateRef = useRef(initialTenantSubscriptionStatusUpdateState);
  useEffect(() => {
    if (state === prevStateRef.current) return;
    prevStateRef.current = state;
    if (state.ok) {
      toast.success(state.message ?? "Subscription status updated.");
    } else if (state.error.code !== "VALIDATION_FAILED") {
      toast.error(state.error.message);
    }
  }, [state]);

  return (
    <section
      className="space-y-4 rounded-lg border bg-card p-5"
      aria-labelledby="tenant-subscription-status-heading"
    >
      <div className="space-y-2">
        <h2
          id="tenant-subscription-status-heading"
          className="text-xl font-semibold"
        >
          Subscription status
        </h2>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Manually correct, upgrade, or downgrade this school&apos;s
          subscription status. This does not affect school access - use school
          status controls above for that.
        </p>
      </div>

      <Badge className="w-fit px-3 py-2 text-sm" variant="muted">
        Current: {tenant.subscriptionStatus}
      </Badge>

      <Button
        onClick={() => {
          setNextSubscriptionStatus(tenant.subscriptionStatus);
          setIsDialogOpen(true);
        }}
        type="button"
        variant="outline"
      >
        Change subscription status
      </Button>

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent
          onEscapeKeyDown={(e) => {
            if (isPending) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isPending) e.preventDefault();
          }}
          showCloseButton={!isPending}
        >
          <form action={formAction}>
            <input name="tenantId" type="hidden" value={tenant.id} />
            <input name="tenantSlug" type="hidden" value={tenant.slug} />

            <DialogHeader>
              <DialogTitle>Confirm subscription status change</DialogTitle>
              <DialogDescription>
                Target school: {tenant.displayName}. Current status:{" "}
                {tenant.subscriptionStatus}.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <label
                  className="text-sm font-medium"
                  htmlFor="nextSubscriptionStatus"
                >
                  New subscription status
                </label>
                <select
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  id="nextSubscriptionStatus"
                  name="nextSubscriptionStatus"
                  onChange={(event) =>
                    setNextSubscriptionStatus(event.target.value)
                  }
                  value={nextSubscriptionStatus}
                >
                  {SUBSCRIPTION_STATUS_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="reason">
                  Reason (optional)
                </label>
                <textarea
                  className="min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  id="reason"
                  name="reason"
                  placeholder="Optional note for the audit trail (e.g. billing correction)."
                />
              </div>

              <div className="space-y-2 rounded-lg border bg-muted/50 p-4 text-sm">
                <p className="font-medium">Confirmation details</p>
                <p className="text-muted-foreground">
                  Audit consequence: Platform records the actor, school, reason,
                  previous status, and new status when this change is saved.
                </p>
                <label className="flex items-start gap-2 text-sm font-medium">
                  <input
                    className="mt-1 h-4 w-4"
                    name="confirmation"
                    required
                    type="checkbox"
                    value="confirm-tenant-subscription-status-change"
                  />
                  I confirm this Platform subscription status change.
                </label>
              </div>

              {confirmationError ? (
                <FeedbackMessage tone="error">
                  {confirmationError}
                </FeedbackMessage>
              ) : null}
              {showError ? (
                <FeedbackMessage tone="error">
                  {state.error.message}
                </FeedbackMessage>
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
              <PendingButton pendingLabel="Saving subscription status">
                Save subscription status
              </PendingButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function ModuleControl({
  module,
  tenant,
}: {
  module: PlatformTenantModule;
  tenant: TenantDetail;
}) {
  // Optimistic state — immediately reflects the intended toggle; auto-reverts
  // to module.isEnabled (server prop) after the action settles.
  const [optimisticEnabled, setOptimisticEnabled] = useOptimistic(
    module.isEnabled,
    (_current, next: boolean) => next,
  );

  // Client wrapper fires the optimistic update in the same transition as the
  // Server Action call. useActionState runs this inside a transition automatically.
  async function clientAction(
    prevState: TenantModuleActivationState,
    formData: FormData,
  ): Promise<TenantModuleActivationState> {
    setOptimisticEnabled(formData.get("enabled") === "true");
    return updateTenantModuleActivation(prevState, formData);
  }

  const [state, formAction] = useActionState(
    clientAction,
    initialTenantModuleActivationState,
  );
  const intendedEnabled = !module.isEnabled;
  const fieldErrors = state.ok ? undefined : state.error.fieldErrors;
  const moduleError = fieldErrors?.moduleSlug?.[0];
  const confirmationError = fieldErrors?.confirmation?.[0];
  const showError =
    !state.ok &&
    !state.error.fieldErrors &&
    state.error.code !== "VALIDATION_FAILED";

  // Toast on state transition; field errors (VALIDATION_FAILED) stay inline.
  const prevStateRef = useRef(initialTenantModuleActivationState);
  useEffect(() => {
    if (state === prevStateRef.current) return;
    prevStateRef.current = state;
    if (state.ok && state.data.moduleSlug === module.slug) {
      toast.success(state.message ?? "Module activation updated.");
    } else if (!state.ok && state.error.code !== "VALIDATION_FAILED") {
      toast.error(state.error.message);
    }
  }, [state, module.slug]);

  return (
    <form
      action={formAction}
      className="space-y-4 rounded-lg border bg-card p-5"
    >
      <input name="tenantId" type="hidden" value={tenant.id} />
      <input name="tenantSlug" type="hidden" value={tenant.slug} />
      <input name="moduleSlug" type="hidden" value={module.slug} />
      <input name="enabled" type="hidden" value={String(intendedEnabled)} />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-semibold">{module.displayName}</h3>
            <span className="rounded-md border bg-muted px-2 py-1 text-xs font-medium text-muted-foreground">
              {optimisticEnabled ? "Enabled" : "Disabled"}
            </span>
          </div>
          <p className="text-sm leading-6 text-muted-foreground">
            {module.description ?? "No module description is available."}
          </p>
        </div>
        <div className="text-left text-xs uppercase tracking-normal text-muted-foreground sm:text-right">
          {module.category}
        </div>
      </div>

      <div className="space-y-2 rounded-lg border bg-muted/50 p-4 text-sm">
        <p className="font-medium">Confirm module change</p>
        <p className="text-muted-foreground">
          Target module: {module.displayName}. Intended new state:{" "}
          {intendedEnabled ? "enabled" : "disabled"}.
        </p>
        <p className="text-muted-foreground">
          Dashboard implications: disabled modules are hidden from ordinary
          school users and enabled modules may appear in school navigation.
        </p>
        <p className="text-muted-foreground">
          Dependency note: no module dependency changes are enforced by this
          action today.
        </p>
        <p className="text-muted-foreground">
          Permission implications: this changes module visibility only; it does
          not grant or revoke role permissions.
        </p>
        <p className="text-muted-foreground">
          Audit consequence: Platform records the actor, school, module, previous
          state, and new state when this change is saved.
        </p>
        <label className="flex items-start gap-2 text-sm font-medium">
          <input
            className="mt-1 h-4 w-4"
            name="confirmation"
            required
            type="checkbox"
            value="confirm-module-change"
          />
          I confirm this Platform module activation change.
        </label>
      </div>

      {moduleError ? (
        <FeedbackMessage tone="error">{moduleError}</FeedbackMessage>
      ) : null}
      {confirmationError ? (
        <FeedbackMessage tone="error">{confirmationError}</FeedbackMessage>
      ) : null}
      {showError ? (
        <FeedbackMessage tone="error">{state.error.message}</FeedbackMessage>
      ) : null}

      <ModuleSubmitButton enabled={module.isEnabled} />
    </form>
  );
}

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function GrantCreditsSubmitButton({ disabled }: { disabled: boolean }) {
  return (
    <PendingButton disabled={disabled} pendingLabel="Granting credits">
      Grant credits
    </PendingButton>
  );
}

function GrantBroadcastCreditsControl({ tenant }: { tenant: TenantDetail }) {
  const moduleActive = tenant.activeModules.includes("email_broadcasting");

  // Not a conditionally-mounted dialog (unlike RecordPaymentDialog), so the
  // key can live in local state here — rotated only after a successful
  // grant, so a retry after a failed/ambiguous submission safely reuses the
  // same key instead of risking a double-grant.
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );

  const [state, formAction] = useActionState(
    grantBroadcastCredits,
    initialBroadcastCreditsGrantState,
  );
  const fieldErrors = state.ok ? undefined : state.error.fieldErrors;
  const amountError = fieldErrors?.amount?.[0];
  // Code-review fix: this previously also excluded MODULE_DISABLED, which
  // IS a real, reachable error code here (the form's disabled state is a
  // UX nicety, not a hard block - a direct POST, or the module being
  // disabled between page load and submit, both still reach the RPC and
  // can legitimately fail this way) - excluding it left the admin with
  // zero feedback on a genuine failure. Every non-field-mapped error
  // (MODULE_DISABLED, FORBIDDEN, the idempotency-reused case, etc.) should
  // surface here; only field-mapped errors are shown inline instead.
  const showError = !state.ok && !state.error.fieldErrors;

  const prevStateRef = useRef<BroadcastCreditsGrantState>(
    initialBroadcastCreditsGrantState,
  );
  useEffect(() => {
    if (state === prevStateRef.current) return;
    prevStateRef.current = state;
    if (state.ok && state.data.tenantId === tenant.id) {
      toast.success(state.message ?? "Broadcast credits granted.");
      setIdempotencyKey(crypto.randomUUID());
    } else if (!state.ok && state.error.code !== "VALIDATION_FAILED") {
      toast.error(state.error.message);
    }
  }, [state, tenant.id]);

  return (
    <form
      action={formAction}
      className="space-y-4 rounded-lg border bg-card p-5"
    >
      <input name="tenantId" type="hidden" value={tenant.id} />
      <input name="tenantSlug" type="hidden" value={tenant.slug} />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <h3 className="text-lg font-semibold">Grant broadcast credits</h3>
          <p className="text-sm leading-6 text-muted-foreground">
            Current balance:{" "}
            {formatCount(tenant.broadcastCreditBalance, "unavailable")} credits.
          </p>
        </div>
      </div>

      {!moduleActive ? (
        <FeedbackMessage tone="neutral">
          Enable the Email Broadcasting module above before granting credits to
          this school.
        </FeedbackMessage>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Amount
          <input
            className={inputClass}
            disabled={!moduleActive}
            min="1"
            name="amount"
            required
            step="1"
            type="number"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Note (optional)
          {/* Code-review fix: matches this file's own convention for a
              freeform note/reason field (see TenantStatusControl's
              textarea) rather than a single-line input. */}
          <textarea
            className="min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            disabled={!moduleActive}
            maxLength={500}
            name="note"
          />
        </label>
      </div>

      {amountError ? (
        <FeedbackMessage tone="error">{amountError}</FeedbackMessage>
      ) : null}
      {showError ? (
        <FeedbackMessage tone="error">{state.error.message}</FeedbackMessage>
      ) : null}

      <GrantCreditsSubmitButton disabled={!moduleActive} />
    </form>
  );
}

function AdjustBalanceSubmitButton({ disabled }: { disabled: boolean }) {
  return (
    <PendingButton disabled={disabled} pendingLabel="Adjusting balance">
      Adjust balance
    </PendingButton>
  );
}

// Live feedback: Grant only ever moves the balance up (by design - see
// grant_broadcast_credits' own amount > 0 constraint). Correcting an
// over-grant meant typing a negative "grant," which the schema didn't even
// allow. This control asks for the target BALANCE instead - the operator
// never thinks in terms of a signed delta, the RPC (set_broadcast_credit_
// balance, 000140) computes it and posts one signed ledger row either way.
function AdjustBroadcastCreditBalanceControl({
  tenant,
}: {
  tenant: TenantDetail;
}) {
  const moduleActive = tenant.activeModules.includes("email_broadcasting");

  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );

  const [state, formAction] = useActionState(
    setBroadcastCreditBalance,
    initialBroadcastCreditsAdjustState,
  );
  const fieldErrors = state.ok ? undefined : state.error.fieldErrors;
  const newBalanceError = fieldErrors?.newBalance?.[0];
  const showError = !state.ok && !state.error.fieldErrors;

  const prevStateRef = useRef<BroadcastCreditsAdjustState>(
    initialBroadcastCreditsAdjustState,
  );
  useEffect(() => {
    if (state === prevStateRef.current) return;
    prevStateRef.current = state;
    if (state.ok && state.data.tenantId === tenant.id) {
      toast.success(state.message ?? "Broadcast credit balance adjusted.");
      setIdempotencyKey(crypto.randomUUID());
    } else if (!state.ok && state.error.code !== "VALIDATION_FAILED") {
      toast.error(state.error.message);
    }
  }, [state, tenant.id]);

  return (
    <form
      action={formAction}
      className="space-y-4 rounded-lg border bg-card p-5"
    >
      <input name="tenantId" type="hidden" value={tenant.id} />
      <input name="tenantSlug" type="hidden" value={tenant.slug} />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <h3 className="text-lg font-semibold">Adjust balance directly</h3>
          <p className="text-sm leading-6 text-muted-foreground">
            Current balance:{" "}
            {formatCount(tenant.broadcastCreditBalance, "unavailable")} credits.
            Set what the balance should be — the difference is recorded
            automatically, up or down.
          </p>
        </div>
      </div>

      {!moduleActive ? (
        <FeedbackMessage tone="neutral">
          Enable the Email Broadcasting module above before adjusting this
          school&apos;s balance.
        </FeedbackMessage>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm font-medium">
          New balance
          <input
            className={inputClass}
            disabled={!moduleActive}
            min="0"
            name="newBalance"
            required
            step="1"
            type="number"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Reason (optional)
          <textarea
            className="min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            disabled={!moduleActive}
            maxLength={500}
            name="note"
          />
        </label>
      </div>

      {newBalanceError ? (
        <FeedbackMessage tone="error">{newBalanceError}</FeedbackMessage>
      ) : null}
      {showError ? (
        <FeedbackMessage tone="error">{state.error.message}</FeedbackMessage>
      ) : null}

      <AdjustBalanceSubmitButton disabled={!moduleActive} />
    </form>
  );
}

export function PlatformTenantDetail({
  tenant,
  analyticsSummary,
  growthPoints,
  branding,
}: {
  tenant: TenantDetail;
  analyticsSummary: Awaited<ReturnType<typeof getPlatformTenantAnalyticsSummary>>;
  growthPoints: RecordGrowthPoint[];
  branding: CurrentTenantBranding;
}) {
  return (
    <article className="space-y-8">
      <div className="flex flex-col gap-4 border-b pb-6 md:flex-row md:items-start md:justify-between">
        <div className="space-y-3">
          <Button asChild variant="link" className="h-auto p-0">
            <Link href="/platform/access-requests">Back to Platform</Link>
          </Button>
          <div className="space-y-2">
            <p className="text-sm font-semibold uppercase tracking-normal text-primary">
              Platform school detail
            </p>
            <h1 className="text-3xl font-semibold tracking-normal">
              {tenant.displayName}
            </h1>
            <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
              Platform governance view for school summary, Module activation,
              and audit references.
            </p>
          </div>
        </div>
        <Badge className="w-fit px-3 py-2 text-sm" variant="outline">
          School status · {tenant.status}
        </Badge>
      </div>

      <section className="space-y-3" aria-labelledby="tenant-summary-heading">
        <h2 id="tenant-summary-heading" className="text-xl font-semibold">
          School summary
        </h2>
        <dl className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <DetailItem label="School name" value={tenant.displayName} />
          <DetailItem
            label="School type"
            value={tenant.schoolType ?? "Not provided"}
          />
          <DetailItem label="School status" value={tenant.status} />
          <DetailItem label="Branding" value={tenant.brandingStatus} />
          <DetailItem label="Created" value={formatDate(tenant.createdAt)} />
          <DetailItem
            label="Active modules"
            value={
              tenant.activeModules.length > 0
                ? tenant.activeModules.join(", ")
                : "None"
            }
          />
          <DetailItem
            label="Active users"
            value={
              <>
                {formatCount(tenant.activeUserCount, "Unavailable")}
                {typeof tenant.invitedUserCount === "number" &&
                tenant.invitedUserCount > 0 ? (
                  <span className="ml-1 text-xs font-normal text-muted-foreground">
                    ({tenant.invitedUserCount} invited, not yet accepted)
                  </span>
                ) : null}
              </>
            }
          />
          <DetailItem
            label="Students"
            value={formatCount(
              tenant.studentCount,
              "Student count unavailable",
            )}
          />
          <DetailItem
            label="Staff"
            value={formatCount(tenant.staffCount, "Staff count unavailable")}
          />
          <DetailItem
            label="Prospects"
            value={formatCount(
              tenant.prospectCount,
              "Prospect count unavailable",
            )}
          />
          <DetailItem
            label="Guardians"
            value={formatCount(
              tenant.guardianCount,
              "Guardian count unavailable",
            )}
          />
          <DetailItem
            label="Subscription direction"
            value={tenant.subscriptionStatus}
          />
        </dl>
      </section>

      <section className="space-y-3" aria-labelledby="tenant-analytics-heading">
        <h2 id="tenant-analytics-heading" className="text-xl font-semibold">
          School analytics
        </h2>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          {tenant.displayName}&apos;s own record growth, finance, and
          examinations data - view-only from Platform, resolved directly for this
          school.
        </p>
        <PlatformGrowthChart
          fixedTenantId={tenant.id}
          initialPoints={growthPoints}
          tenantOptions={[]}
        />
        <TenantAnalyticsView branding={branding} summary={analyticsSummary} />
      </section>

      <TenantStatusControls tenant={tenant} />

      <TenantSubscriptionStatusControl tenant={tenant} />

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-lg border bg-card p-5">
          <h2 className="text-xl font-semibold">
            Initial administrator invitation
          </h2>
          {tenant.initialAdminInvitation ? (
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Email</dt>
                <dd className="text-right font-medium">
                  {tenant.initialAdminInvitation.email}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Membership</dt>
                <dd className="text-right font-medium">
                  {tenant.initialAdminInvitation.membershipStatus}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Invitation</dt>
                <dd className="text-right font-medium">
                  {tenant.initialAdminInvitation.invitationStatus}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">
              No initial administrator invitation is linked to this school.
            </p>
          )}
        </div>

        <div className="space-y-3 rounded-lg border bg-card p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl font-semibold">Recent platform audit</h2>
            {/* Story 9.1 - links to the new filterable audit log,
                pre-filtered to this tenant. Doesn't touch this widget's own
                rendering (Resolved Decision 8). */}
            <Button asChild size="sm" variant="link" className="h-auto p-0">
              <Link
                href={auditLogListHref(
                  "/platform/audits",
                  resetAuditLogListParams(),
                  { tenantId: tenant.id },
                )}
              >
                View all →
              </Link>
            </Button>
          </div>
          {tenant.recentAuditEvents.length > 0 ? (
            <ul className="space-y-2 text-sm">
              {tenant.recentAuditEvents.map((event) => (
                <li
                  className="flex justify-between gap-3 border-b pb-2 last:border-b-0 last:pb-0"
                  key={event.id}
                >
                  <span className="text-muted-foreground">{event.action}</span>
                  <span className="text-right font-medium">
                    {event.outcome} · {formatDate(event.occurredAt)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              Recent platform audit references will appear here after audited
              school activity is recorded.
            </p>
          )}
        </div>
      </section>

      <section className="space-y-4" aria-labelledby="module-controls-heading">
        <div className="space-y-2">
          <h2 id="module-controls-heading" className="text-xl font-semibold">
            Module activation
          </h2>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            Manage platform-approved module visibility for this school. This
            surface does not create billing, finance, admissions, examinations,
            records, or school-facing self-service workflows.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {tenant.modules.map((module) => (
            <ModuleControl key={module.slug} module={module} tenant={tenant} />
          ))}
        </div>
      </section>

      <section
        className="space-y-4"
        aria-labelledby="broadcast-credits-heading"
      >
        <div className="space-y-2">
          <h2 id="broadcast-credits-heading" className="text-xl font-semibold">
            Broadcast credits
          </h2>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            Grant Email Broadcasting credits to this school. Credits are
            administered by Platform only in this release — the school cannot
            purchase credits directly yet.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <GrantBroadcastCreditsControl tenant={tenant} />
          <AdjustBroadcastCreditBalanceControl tenant={tenant} />
        </div>
      </section>

      <section
        className="space-y-4"
        aria-labelledby="payment-commission-heading"
      >
        <div className="space-y-2">
          <h2 id="payment-commission-heading" className="text-xl font-semibold">
            Commission &amp; service fee
          </h2>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            Configure CampusDesk&apos;s commission and the payer service fee for
            this school. Unconfigured schools use the platform-wide default
            until an override is saved here.
          </p>
        </div>
        <PaymentCommissionSettingsControl tenant={tenant} />
      </section>
    </article>
  );
}
