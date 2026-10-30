"use client";

import { useActionState, useEffect, useRef } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PendingButton } from "@/components/ui/pending-button";
import { initialAdmissionPeriodActionState } from "@/features/admissions/action-states";
import { archiveAdmissionPeriod } from "@/features/admissions/period-actions";
import type { AdmissionPeriodRow } from "@/features/admissions/period-queries";

export function AdmissionPeriodArchiveDialog({
  tenantId,
  tenantSlug,
  period,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  period: AdmissionPeriodRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    archiveAdmissionPeriod,
    initialAdmissionPeriodActionState,
  );
  const error = state.ok === false ? state.error : null;
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Admission period archived.");
      onOpenChange(false);
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
  }, [onOpenChange, state]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onEscapeKeyDown={(event) => {
          if (isPending) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (isPending) event.preventDefault();
        }}
        showCloseButton={!isPending}
      >
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name="id" type="hidden" value={period.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={period.updatedAt}
          />

          <DialogHeader>
            <DialogTitle>Archive admission period</DialogTitle>
            <DialogDescription>
              Close/archive is the safe path. Archiving keeps this period in
              history and does not delete applicants or submitted data.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4 text-sm">
            <div className="rounded-lg border bg-muted/50 p-4">
              <p className="font-medium">{period.title}</p>
              <p className="mt-1 text-muted-foreground">
                Related applicants shown in this workspace:{" "}
                {period.applicantCount}. Permanent deletion is available as a
                separate, guarded action from this workspace&apos;s table if
                this period should never have existed.
              </p>
            </div>

            <label className="flex items-start gap-2 font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value="confirm-admission-period-archive"
              />
              I confirm this period should be archived, not deleted.
            </label>
            {error?.fieldErrors?.confirmation?.[0] ? (
              <p className="text-xs text-destructive">
                {error.fieldErrors.confirmation[0]}
              </p>
            ) : null}
          </div>

          <DialogFooter>
            <Button
              disabled={isPending}
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <PendingButton pendingLabel="Archiving">
              Archive period
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
