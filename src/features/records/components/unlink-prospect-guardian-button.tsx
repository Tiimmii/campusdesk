"use client";

import { useActionState, useEffect, useRef } from "react";
import { toast } from "sonner";

import { PendingButton } from "@/components/ui/pending-button";
import { initialProspectRecordActionState } from "@/features/records/prospect-action-states";
import { unlinkProspectGuardian } from "@/features/records/prospect-actions";

export function UnlinkProspectGuardianButton({
  tenantId,
  tenantSlug,
  linkId,
  guardianName,
  onSuccess,
}: {
  tenantId: string;
  tenantSlug: string;
  linkId: string;
  guardianName: string;
  onSuccess?: () => void;
}) {
  const [state, formAction] = useActionState(
    unlinkProspectGuardian,
    initialProspectRecordActionState,
  );

  const previousStateRef = useRef(state);
  useEffect(() => {
    if (state === previousStateRef.current) return;
    previousStateRef.current = state;
    if (state.ok && state.data.id) {
      toast.success(state.message ?? "Unlinked.");
      onSuccess?.();
    } else if (!state.ok) {
      toast.error(state.error.message);
    }
  }, [state, onSuccess]);

  return (
    <form action={formAction} className="space-y-1">
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="tenantSlug" type="hidden" value={tenantSlug} />
      <input name="linkId" type="hidden" value={linkId} />
      <PendingButton
        aria-label={`Unlink ${guardianName}`}
        pendingLabel="Removing"
        size="sm"
        variant="outline"
      >
        Unlink
      </PendingButton>
    </form>
  );
}
