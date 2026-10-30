"use client";

import { useEffect, useRef, useState } from "react";
import { useActionState } from "react";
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
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { proposeRoleDelete } from "@/features/custom-roles/custom-roles-actions";
import { initialProposeCustomRoleState } from "@/features/custom-roles/custom-roles-action-states";

function DeleteSubmitButton() {
  return (
    <PendingButton pendingLabel="Submitting" variant="destructive">
      Propose deletion
    </PendingButton>
  );
}

// Story 12.4: a destructive, confirm-before-submit flow - closest existing
// shape is CustomRoleResolutionControls' own Approve/Reject dialog, unlike
// CustomRoleEditForm's inline toggle (edit is non-destructive, freely
// re-editable; a deletion proposal is a one-way door worth a real
// confirmation, this story's own call per Scope Decision #5).
export function CustomRoleDeleteDialog({
  tenantId,
  tenantSlug,
  roleId,
  roleName,
  adminCount,
}: {
  tenantId: string;
  tenantSlug: string;
  roleId: string;
  roleName: string;
  adminCount: number | null;
}) {
  const [state, formAction] = useActionState(
    proposeRoleDelete,
    initialProposeCustomRoleState,
  );
  const error = state.ok === false ? state.error : null;

  const [open, setOpen] = useState(false);

  const idempotencyKeyRef = useRef<string | null>(null);
  if (idempotencyKeyRef.current === null) {
    idempotencyKeyRef.current = crypto.randomUUID();
  }
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.approvalRequestId &&
      state.data.approvalRequestId !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.approvalRequestId;
      toast.success(state.message ?? "Deletion proposed.");
      idempotencyKeyRef.current = crypto.randomUUID();
      setOpen(false);
    }
    if (!state.ok) {
      toast.error(state.error.message);
      idempotencyKeyRef.current = crypto.randomUUID();
    }
  }, [state]);

  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        size="sm"
        type="button"
        variant="destructive"
      >
        Propose deletion
      </Button>

      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete &ldquo;{roleName}&rdquo;?</DialogTitle>
            <DialogDescription>
              This needs a second School Administrator&apos;s approval before
              the role is actually deleted. If any staff are still assigned this
              role at that point, the approval will be blocked until
              they&apos;re reassigned.
            </DialogDescription>
          </DialogHeader>

          {adminCount === null ? (
            <>
              <FeedbackMessage tone="error">
                Couldn&apos;t check how many School Administrators this school
                has - refresh to try again.
              </FeedbackMessage>
              <DialogFooter>
                <Button
                  onClick={() => setOpen(false)}
                  type="button"
                  variant="outline"
                >
                  Close
                </Button>
              </DialogFooter>
            </>
          ) : adminCount < 2 ? (
            <>
              <FeedbackMessage tone="neutral">
                This school needs a second School Administrator before a role
                deletion can be proposed - every proposal requires a second
                administrator&apos;s sign-off.
              </FeedbackMessage>
              <DialogFooter>
                <Button
                  onClick={() => setOpen(false)}
                  type="button"
                  variant="outline"
                >
                  Close
                </Button>
              </DialogFooter>
            </>
          ) : (
            <form action={formAction}>
              <input name="tenantId" type="hidden" value={tenantId} />
              <input name="tenantSlug" type="hidden" value={tenantSlug} />
              <input name="roleId" type="hidden" value={roleId} />
              <input
                name="idempotencyKey"
                type="hidden"
                value={idempotencyKeyRef.current ?? ""}
              />

              {error ? (
                <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
              ) : null}

              <DialogFooter>
                <Button
                  onClick={() => setOpen(false)}
                  type="button"
                  variant="outline"
                >
                  Cancel
                </Button>
                <DeleteSubmitButton />
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
