"use client";

import { useActionState, useEffect, useRef } from "react";

import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import {
  initialAcademicStructureActionState,
  type AcademicStructureActionState,
} from "@/features/academic-structure/action-states";

type ActionFn = (
  previousState: AcademicStructureActionState,
  formData: FormData,
) => Promise<AcademicStructureActionState>;

export function ArchiveRecordButton({
  action,
  tenantId,
  tenantSlug,
  id,
  onSuccess,
}: {
  action: ActionFn;
  tenantId: string;
  tenantSlug: string;
  id: string;
  // The archive Server Action calls revalidatePath, which only refreshes a
  // Server Component's own re-render - it doesn't touch a client-fetched
  // table's in-memory list. Callers using the client-side-fetching pattern
  // pass a refetch() here to pick up the change immediately.
  onSuccess?: () => void;
}) {
  const [state, formAction] = useActionState(
    action,
    initialAcademicStructureActionState,
  );
  const error = state.ok === false ? state.error : null;
  const previousStateRef = useRef(state);

  useEffect(() => {
    if (state === previousStateRef.current) return;
    previousStateRef.current = state;
    if (state.ok) {
      onSuccess?.();
    }
  }, [state, onSuccess]);

  return (
    <form action={formAction} className="space-y-1">
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="tenantSlug" type="hidden" value={tenantSlug} />
      <input name="id" type="hidden" value={id} />
      <PendingButton pendingLabel="Archiving" size="sm" variant="outline">
        Archive
      </PendingButton>
      {error ? (
        <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
      ) : null}
    </form>
  );
}
