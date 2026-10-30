"use client";

import { useActionState, useEffect, useRef } from "react";
import { toast } from "sonner";
import { PendingButton } from "@/components/ui/pending-button";
import { updateApplicationDecision } from "@/features/admissions/application-review-actions";
import { initialProspectRecordActionState } from "@/features/records/prospect-action-states";
import {
  PROSPECT_ELIGIBILITY_STATUS_VALUES,
  PROSPECT_STATUS_OPTIONS,
  prospectEligibilityStatusLabel,
} from "@/features/records/prospect-constants";

export function ApplicationDecisionForm({
  tenantId,
  tenantSlug,
  admissionPeriodId,
  id,
  status,
  eligibilityStatus,
  onSuccess,
}: {
  tenantId: string;
  tenantSlug: string;
  admissionPeriodId: string;
  id: string;
  status: string;
  eligibilityStatus: string;
  onSuccess: () => void;
}) {
  const [state, action] = useActionState(
    updateApplicationDecision,
    initialProspectRecordActionState,
  );
  const previous = useRef(state);
  useEffect(() => {
    if (state === previous.current) return;
    previous.current = state;
    if (state.ok) {
      toast.success(state.message ?? "Decision saved.");
      onSuccess();
    } else toast.error(state.error.message);
  }, [state, onSuccess]);
  if (status === "converted") return null;
  const selectClass =
    "h-10 rounded-md border border-input bg-background px-3 text-sm";
  return (
    <form action={action} className="space-y-4 rounded-lg border p-4">
      <input type="hidden" name="tenantId" value={tenantId} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="admissionPeriodId" value={admissionPeriodId} />
      <input type="hidden" name="id" value={id} />
      <div>
        <h3 className="text-sm font-semibold">Update eligibility decision</h3>
        <p className="text-sm text-muted-foreground">
          Only decision fields are changed; applicant identity data remains
          untouched.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium">
          Decision status
          <select className={selectClass} name="status" defaultValue={status}>
            {PROSPECT_STATUS_OPTIONS.filter(
              (option) =>
                option.value !== "archived" && option.value !== "converted",
            ).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Eligibility
          <select
            className={selectClass}
            name="eligibilityStatus"
            defaultValue={eligibilityStatus}
          >
            {PROSPECT_ELIGIBILITY_STATUS_VALUES.map((value) => (
              <option key={value} value={value}>
                {prospectEligibilityStatusLabel(value)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <PendingButton pendingLabel="Saving decision">
        Save decision
      </PendingButton>
    </form>
  );
}
