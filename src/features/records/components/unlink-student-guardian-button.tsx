"use client";

import { useActionState, useEffect, useRef } from "react";
import { toast } from "sonner";

import { PendingButton } from "@/components/ui/pending-button";
import { initialGuardianRecordActionState } from "@/features/records/guardian-action-states";
import { unlinkStudentGuardian } from "@/features/records/guardian-actions";

export function UnlinkStudentGuardianButton({
  tenantId,
  tenantSlug,
  linkId,
  studentName,
  onSuccess,
}: {
  tenantId: string;
  tenantSlug: string;
  linkId: string;
  studentName: string;
  onSuccess?: () => void;
}) {
  const [state, formAction] = useActionState(
    unlinkStudentGuardian,
    initialGuardianRecordActionState,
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
        aria-label={`Unlink ${studentName}`}
        pendingLabel="Removing"
        size="sm"
        variant="outline"
      >
        Unlink
      </PendingButton>
    </form>
  );
}
