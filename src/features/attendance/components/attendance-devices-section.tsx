"use client";

import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { AttendanceDeviceRow } from "@/features/attendance/queries";
import { AttendanceDeviceConnectDialog } from "@/features/attendance/components/attendance-device-connect-dialog";
import { RevokeAttendanceDeviceButton } from "@/features/attendance/components/revoke-attendance-device-button";

// Task 4, Subtask 4.3 - device management lives under Attendance (Scope
// Decision 9), not Records - unlike QR-token/photo management (13.2's own
// follow-up), connecting/revoking a device is an Attendance-domain
// configuration action.
export function AttendanceDevicesSection({
  tenantId,
  tenantSlug,
  devices,
  subjects,
  academicLevels,
  departments,
}: {
  tenantId: string;
  tenantSlug: string;
  devices: AttendanceDeviceRow[] | null;
  subjects: { id: string; name: string }[];
  academicLevels: { id: string; name: string }[];
  departments: { id: string; name: string }[];
}) {
  const [connectOpen, setConnectOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<AttendanceDeviceRow | null>(
    null,
  );

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium">Devices</p>
          <p className="text-sm text-muted-foreground">
            Self-matching biometric or RFID hardware connected to this school.
          </p>
        </div>
        <Button onClick={() => setConnectOpen(true)} type="button">
          Connect a device
        </Button>
      </div>

      {devices === null ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          Couldn&apos;t load connected devices - refresh to try again.
        </p>
      ) : devices.length === 0 ? (
        <p className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
          No devices connected yet.
        </p>
      ) : (
        <ul className="grid gap-2">
          {devices.map((device) => (
            <li
              className="flex flex-col gap-2 rounded-lg border bg-background p-3 sm:flex-row sm:items-center sm:justify-between"
              key={device.deviceId}
            >
              <div>
                <p className="text-sm font-medium">{device.label}</p>
                <p className="text-xs text-muted-foreground">
                  {device.subjectName} · {device.academicLevelName}
                  {device.departmentName ? ` · ${device.departmentName}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge
                  variant={device.status === "active" ? "success" : "muted"}
                >
                  {device.status === "active" ? "Active" : "Revoked"}
                </Badge>
                {device.status === "active" ? (
                  <RevokeAttendanceDeviceButton
                    deviceId={device.deviceId}
                    deviceLabel={device.label}
                    hideTrigger
                    onOpenChange={(open) =>
                      setRevokeTarget(open ? device : null)
                    }
                    open={revokeTarget?.deviceId === device.deviceId}
                    tenantId={tenantId}
                    tenantSlug={tenantSlug}
                  />
                ) : null}
                {device.status === "active" ? (
                  <Button
                    onClick={() => setRevokeTarget(device)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Revoke
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {connectOpen ? (
        <AttendanceDeviceConnectDialog
          academicLevels={academicLevels}
          departments={departments}
          onOpenChange={setConnectOpen}
          open={connectOpen}
          subjects={subjects}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </div>
  );
}
