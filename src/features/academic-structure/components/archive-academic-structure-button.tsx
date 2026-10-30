"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import {
  initialAcademicStructureActionState,
  type AcademicStructureActionState,
} from "@/features/academic-structure/action-states";

type ActionFn = (
  previousState: AcademicStructureActionState,
  formData: FormData,
) => Promise<AcademicStructureActionState>;

// One generic dialog shared by all five Academic Structure row menus
// (Sessions/Terms/Levels/Departments/Subjects share the same archive
// contract - only the entity noun and target action differ), triggered from
// a DropdownMenuItem via `hideTrigger` + controlled `open`, exactly like
// ArchiveStudentButton wires into student-records-table.tsx's row menu.
export function ArchiveAcademicStructureButton({
  action,
  tenantId,
  tenantSlug,
  id,
  objectLabel,
  entityLabel,
  open,
  onOpenChange,
}: {
  action: ActionFn;
  tenantId: string;
  tenantSlug: string;
  id: string;
  objectLabel: string;
  entityLabel: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    action,
    initialAcademicStructureActionState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel={`Archive ${entityLabel}`}
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, id }}
      hideTrigger
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={objectLabel}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Archiving"
      sideEffect="Marks this record archived. No unarchive/restore action exists - this cannot be undone from the UI."
      successMessage={state.ok ? state.message : null}
      title={`Confirm archiving this ${entityLabel}`}
      triggerAriaLabel={`Archive ${objectLabel}`}
      triggerLabel="Archive"
    />
  );
}
