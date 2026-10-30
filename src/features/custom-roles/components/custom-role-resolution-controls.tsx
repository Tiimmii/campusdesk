"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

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
import { resolveRoleTemplateChange } from "@/features/custom-roles/custom-roles-actions";
import { initialResolveRoleTemplateChangeState } from "@/features/custom-roles/custom-roles-action-states";

function ResolveSubmitButton({ decision }: { decision: "approve" | "reject" }) {
  return (
    <PendingButton
      pendingLabel={decision === "approve" ? "Approving" : "Rejecting"}
      variant={decision === "reject" ? "destructive" : "default"}
    >
      {decision === "approve" ? "Confirm approval" : "Confirm rejection"}
    </PendingButton>
  );
}

// Story 12.3: copy is conditional on the proposal's action - a 'create'
// approval makes a new role live, an 'edit' approval changes an EXISTING
// role's permissions (it's not becoming "a live role" for the first time).
function approveDescription(action: string) {
  if (action === "edit") return "The role's permissions change immediately.";
  if (action === "delete")
    return "The role is deleted and can no longer be assigned, immediately.";
  return "It becomes a live, assignable role immediately.";
}

function rejectDescription(action: string) {
  if (action === "edit") return "The role's permissions stay unchanged.";
  if (action === "delete") return "The role stays live and unaffected.";
  return "It will not become a live role.";
}

export function CustomRoleResolutionControls({
  tenantId,
  tenantSlug,
  approvalRequestId,
  roleName,
  action,
  blockedByActiveAssignees = false,
}: {
  tenantId: string;
  tenantSlug: string;
  approvalRequestId: string;
  roleName: string;
  action: string;
  // Story 12.4: true for a 'delete' proposal whose target still has active
  // assignees (server-checked authoritatively in resolve_role_template_change
  // - CUSTOM_ROLE_DELETE_HAS_ACTIVE_ASSIGNEES - this is a courtesy that
  // prevents the doomed attempt, not a substitute for that check).
  blockedByActiveAssignees?: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<{ message: string } | null>(null);

  const [openDialog, setOpenDialog] = useState<"approve" | "reject" | null>(
    null,
  );

  const idempotencyKeyRef = useRef<string | null>(null);
  if (idempotencyKeyRef.current === null) {
    idempotencyKeyRef.current = crypto.randomUUID();
  }

  // Code review fix: approving/rejecting removes this exact row from the
  // pending list on success (revalidatePath refetches it without this
  // item) - the component showing the toast is the SAME one whose parent
  // stops rendering it. Driving the toast off a useActionState-returned
  // state via useEffect lost the race: React can unmount this component as
  // part of the very same transition that would have committed the new
  // "success" state, so the effect never runs. Calling the Server Action
  // directly and firing the toast synchronously in this function's own
  // body (not in a later render/effect) means it always runs, regardless
  // of what happens to this component afterward.
  async function handleSubmit(formData: FormData) {
    const result = await resolveRoleTemplateChange(
      initialResolveRoleTemplateChangeState,
      formData,
    );
    if (result.ok) {
      toast.success(result.message ?? "Resolved.");
      setOpenDialog(null);
      // Story 12.5 (Approvals worklist): resolveRoleTemplateChange only
      // revalidates /permissions - refresh unconditionally so a caller
      // rendering this on a different page (the worklist) also sees fresh
      // data. Harmless when already fresh (e.g. on /permissions itself,
      // where revalidatePath already covers it).
      router.refresh();
    } else {
      setError(result.error);
      toast.error(result.error.message);
    }
    idempotencyKeyRef.current = crypto.randomUUID();
  }

  return (
    <div className="flex items-center gap-2">
      <Button
        onClick={() => {
          setError(null);
          setOpenDialog("reject");
        }}
        size="sm"
        type="button"
        variant="outline"
      >
        Reject
      </Button>
      <Button
        disabled={blockedByActiveAssignees}
        onClick={() => {
          setError(null);
          setOpenDialog("approve");
        }}
        size="sm"
        type="button"
      >
        Approve
      </Button>

      <Dialog
        onOpenChange={(open) => !open && setOpenDialog(null)}
        open={openDialog !== null}
      >
        <DialogContent>
          <form action={handleSubmit}>
            <input name="tenantId" type="hidden" value={tenantId} />
            <input name="tenantSlug" type="hidden" value={tenantSlug} />
            <input
              name="approvalRequestId"
              type="hidden"
              value={approvalRequestId}
            />
            <input name="decision" type="hidden" value={openDialog ?? ""} />
            <input
              name="idempotencyKey"
              type="hidden"
              value={idempotencyKeyRef.current ?? ""}
            />

            <DialogHeader>
              <DialogTitle>
                {openDialog === "approve"
                  ? "Approve this custom role?"
                  : "Reject this proposal?"}
              </DialogTitle>
              <DialogDescription>
                {roleName}.{" "}
                {openDialog === "approve"
                  ? approveDescription(action)
                  : rejectDescription(action)}
              </DialogDescription>
            </DialogHeader>

            {error ? (
              <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
            ) : null}

            <DialogFooter>
              <Button
                onClick={() => setOpenDialog(null)}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <ResolveSubmitButton decision={openDialog ?? "approve"} />
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
