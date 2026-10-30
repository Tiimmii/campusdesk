"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cancelAssessment } from "@/features/admissions/assessment-actions";
import { initialAssessmentActionState } from "@/features/admissions/action-states";

export function AssessmentCancelForm({
  tenantId,
  tenantSlug,
  prospectId,
  id,
  expectedUpdatedAt,
  onSuccess,
}: {
  tenantId: string;
  tenantSlug: string;
  prospectId: string;
  id: string;
  expectedUpdatedAt: string;
  onSuccess: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(
    cancelAssessment,
    initialAssessmentActionState,
  );
  const previous = useRef(state);
  useEffect(() => {
    if (state === previous.current) return;
    previous.current = state;
    if (state.ok) {
      toast.success(state.message ?? "Assessment cancelled.");
      setOpen(false);
      onSuccess();
    } else toast.error(state.error.message);
  }, [state, onSuccess]);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => setOpen(true)}
      >
        Cancel assessment
      </Button>
      <DialogContent
        showCloseButton={!pending}
        onEscapeKeyDown={(event) => pending && event.preventDefault()}
        onInteractOutside={(event) => pending && event.preventDefault()}
      >
        <form action={action}>
          <input type="hidden" name="tenantId" value={tenantId} />
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <input type="hidden" name="prospectId" value={prospectId} />
          <input type="hidden" name="id" value={id} />
          <input
            type="hidden"
            name="expectedUpdatedAt"
            value={expectedUpdatedAt}
          />
          <DialogHeader>
            <DialogTitle>Cancel assessment</DialogTitle>
            <DialogDescription>
              The activity stays in the applicant history and the cancellation
              is audited.
            </DialogDescription>
          </DialogHeader>
          <label className="my-5 flex items-start gap-2 text-sm font-medium">
            <input
              className="mt-1 h-4 w-4"
              type="checkbox"
              name="confirmation"
              required
              value="confirm-assessment-cancel"
            />
            I confirm this assessment should be cancelled.
          </label>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setOpen(false)}
            >
              Keep assessment
            </Button>
            <PendingButton pendingLabel="Cancelling" variant="destructive">
              Cancel assessment
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
