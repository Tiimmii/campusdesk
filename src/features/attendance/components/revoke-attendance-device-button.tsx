"use client";

import { useActionState } from "react";

import { CriticalActionDialog } from "@/components/admin/critical-action-dialog";
import { initialRevokeAttendanceDeviceState } from "@/features/attendance/action-states";
import { revokeAttendanceDevice } from "@/features/attendance/device-actions";

// Mirrors RotateStudentQrTokenButton's own controlled-dialog shape - every
// consequential row action in this codebase confirms via
// CriticalActionDialog, and revoking a device immediately stops that
// physical machine from recording anything further.
export function RevokeAttendanceDeviceButton({
  tenantId,
  tenantSlug,
  deviceId,
  deviceLabel,
  hideTrigger,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  deviceId: string;
  deviceLabel: string;
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, formAction, isPending] = useActionState(
    revokeAttendanceDevice,
    initialRevokeAttendanceDeviceState,
  );
  const error = state.ok === false ? state.error : null;

  return (
    <CriticalActionDialog
      confirmLabel="Revoke device"
      errorMessage={error?.message ?? null}
      formAction={formAction}
      hiddenFields={{ tenantId, tenantSlug, deviceId }}
      hideTrigger={hideTrigger}
      isPending={isPending}
      isSuccess={state.ok === true}
      objectLabel={deviceLabel}
      onOpenChange={onOpenChange}
      open={open}
      pendingLabel="Revoking"
      sideEffect="Immediately stops this physical device from recording attendance. Its key cannot be reused - connecting it again requires a fresh key."
      successMessage={state.ok ? state.message : null}
      title="Confirm revoking this device"
      triggerAriaLabel={`Revoke ${deviceLabel}`}
      triggerLabel="Revoke"
    />
  );
}
