"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import {
  initialSetAttendanceNotificationSettingsState,
  initialSetAttendanceParentVisibilitySettingState,
} from "@/features/attendance/action-states";
import {
  setAttendanceNotificationSettings,
  setAttendanceParentVisibilitySetting,
} from "@/features/attendance/notification-settings-actions";
import type {
  AttendanceNotificationSettings,
  AttendanceParentVisibilitySetting,
} from "@/features/attendance/notification-settings-actions";

const inputClass =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

// Subtask 4.2 - a plain settings form (two numeric inputs, pre-filled from
// the server-loaded current values), mirroring every other mutation in
// this feature's own useActionState/FormData convention.
export function AttendanceNotificationSettingsForm({
  tenantId,
  tenantSlug,
  initialSettings,
}: {
  tenantId: string;
  tenantSlug: string;
  initialSettings: AttendanceNotificationSettings;
}) {
  const [state, formAction, isPending] = useActionState(
    setAttendanceNotificationSettings,
    initialSetAttendanceNotificationSettingsState,
  );
  const error = state.ok === false ? state.error : null;

  const previousStateRef = useRef(state);
  useEffect(() => {
    if (state === previousStateRef.current) return;
    previousStateRef.current = state;
    if (state.ok) {
      toast.success(state.message ?? "Notification settings saved.");
    } else if (!state.error.fieldErrors) {
      toast.error(state.error.message);
    }
  }, [state]);

  // Code review fix: the initial useActionState value is itself an
  // `ok({3, 30})` result (required so TypeScript's discriminated union
  // narrows correctly before any submission), so `state.ok` is true from
  // the very first render regardless of the tenant's REAL saved settings
  // - this used to always show the hardcoded 3/30 default until the user
  // submitted once, even for a tenant with real configured values. Only
  // trust `state.data` after a genuine submission (tracked via the same
  // previousStateRef transition the toast effect below already uses).
  const hasSubmitted = state !== initialSetAttendanceNotificationSettingsState;
  const current = hasSubmitted && state.ok ? state.data : initialSettings;

  return (
    <Card>
      <CardContent className="pt-6">
        <form action={formAction} className="space-y-4">
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />

          {error && !error.fieldErrors ? (
            <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
          ) : null}

          <label className="grid gap-1 text-sm font-medium">
            Absence count
            <input
              className={inputClass}
              defaultValue={current.absenceThresholdCount}
              key={current.absenceThresholdCount}
              min={1}
              name="absenceThresholdCount"
              required
              step={1}
              type="number"
            />
            <span className="text-sm text-muted-foreground">
              How many absences within the window below trigger an alert.
            </span>
            {error?.fieldErrors?.absenceThresholdCount?.[0] ? (
              <span className="text-sm text-destructive">
                {error.fieldErrors.absenceThresholdCount[0]}
              </span>
            ) : null}
          </label>

          <label className="grid gap-1 text-sm font-medium">
            Day window
            <input
              className={inputClass}
              defaultValue={current.absenceThresholdWindowDays}
              key={current.absenceThresholdWindowDays}
              min={1}
              name="absenceThresholdWindowDays"
              required
              step={1}
              type="number"
            />
            <span className="text-sm text-muted-foreground">
              How many trailing days to count absences over.
            </span>
            {error?.fieldErrors?.absenceThresholdWindowDays?.[0] ? (
              <span className="text-sm text-destructive">
                {error.fieldErrors.absenceThresholdWindowDays[0]}
              </span>
            ) : null}
          </label>

          <div className="flex justify-end">
            <PendingButton disabled={isPending} pendingLabel="Saving">
              Save
            </PendingButton>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

// S17-7 (Story 13.7), Subtask 4.1 - a separate form/action pair from the
// one above (Scope Decision 9: two distinct settings concerns, two
// distinct RPC pairs, loaded/saved independently), on the same settings
// page. Save stays disabled both while invalid-mid-submit AND while
// unchanged from the last saved value (project-context.md's own
// persistent-settings Save-button rule) - tracks `lastSaved` separately
// from `checked` so a successful save refreshes the baseline the Save
// button compares against, not just the value initially loaded on page
// render.
export function AttendanceParentVisibilitySettingForm({
  tenantId,
  tenantSlug,
  initialSetting,
}: {
  tenantId: string;
  tenantSlug: string;
  initialSetting: AttendanceParentVisibilitySetting;
}) {
  const [state, formAction, isPending] = useActionState(
    setAttendanceParentVisibilitySetting,
    initialSetAttendanceParentVisibilitySettingState,
  );
  const error = state.ok === false ? state.error : null;

  const [checked, setChecked] = useState(initialSetting.enabled);
  const [lastSaved, setLastSaved] = useState(initialSetting.enabled);

  const previousStateRef = useRef(state);
  useEffect(() => {
    if (state === previousStateRef.current) return;
    previousStateRef.current = state;
    if (state.ok) {
      toast.success(state.message ?? "Parent attendance visibility updated.");
      setLastSaved(state.data.enabled);
      setChecked(state.data.enabled);
    } else if (!state.error.fieldErrors) {
      toast.error(state.error.message);
    }
  }, [state]);

  return (
    <Card>
      <CardContent className="pt-6">
        <form action={formAction} className="space-y-4">
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />

          {error && !error.fieldErrors ? (
            <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
          ) : null}

          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              checked={checked}
              name="enabled"
              onCheckedChange={(next) => setChecked(next === true)}
            />
            <span>
              Let parents view their child&apos;s attendance
              <span className="block font-normal text-muted-foreground">
                Shows summary totals and a day-by-day log on the parent&apos;s
                own &ldquo;My Attendance&rdquo; page.
              </span>
            </span>
          </label>
          {/* Code review fix: a fieldErrors-shaped failure suppressed the
              generic FeedbackMessage above (error && !error.fieldErrors)
              but nothing re-displayed the field-specific message, so this
              checkbox could fail validation with zero visible feedback -
              matches the sibling form's own per-field error pattern. */}
          {error?.fieldErrors?.enabled?.[0] ? (
            <span className="text-sm text-destructive">
              {error.fieldErrors.enabled[0]}
            </span>
          ) : null}

          <div className="flex justify-end">
            <PendingButton
              disabled={isPending || checked === lastSaved}
              pendingLabel="Saving"
            >
              Save
            </PendingButton>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
