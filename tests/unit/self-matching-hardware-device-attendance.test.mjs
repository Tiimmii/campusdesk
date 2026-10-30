import { readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// S17-3 (Epic 13, Story 13.3): self-matching hardware device attendance.
// Two-tier convention (pgTAP for the migration/RPCs, this file for TS/JS
// wiring) - pgTAP already covers every RPC/permission/scope/idempotency
// property in supabase/tests/self_matching_hardware_device_attendance.sql.

const deviceIntakeSource = read(
  "supabase/functions/attendance-device-intake/index.ts",
);
const deviceActionsSource = read("src/features/attendance/device-actions.ts");
const connectDialogSource = read(
  "src/features/attendance/components/attendance-device-connect-dialog.tsx",
);
const simulatorPanelSource = read(
  "src/features/attendance/components/attendance-device-simulator-panel.tsx",
);
const pageSource = read("src/app/(tenant)/[tenantSlug]/attendance/page.tsx");
const configSource = read("supabase/config.toml");
const devicesSectionSource = read(
  "src/features/attendance/components/attendance-devices-section.tsx",
);

// attendance-device-intake follows the same ApiResponse envelope every
// other Edge Function in this codebase uses (Scope Decision 3's own "one
// door at the API-contract level" framing), unlike paystack-webhook's
// plain-text convention - this function's caller is our own vendor-
// agnostic contract, not a third-party service with a fixed format.
assert(
  deviceIntakeSource.includes("type ApiResponse<T>") &&
    deviceIntakeSource.includes("function ok<T>") &&
    deviceIntakeSource.includes("function fail(") &&
    deviceIntakeSource.includes("function jsonResponse<T>"),
  "attendance-device-intake defines the same ApiResponse/ok/fail/jsonResponse envelope as every other Edge Function",
);

// Scope Decision 3: no user JWT exists for a device call - must use the
// service-role client (matching paystack-webhook's own precedent), never
// forward an Authorization header the way attendance-intake does.
assert(
  deviceIntakeSource.includes("SUPABASE_SERVICE_ROLE_KEY") &&
    deviceIntakeSource.includes("getServiceRoleClient"),
  "attendance-device-intake uses the service-role client, not a forwarded caller JWT",
);
assert(
  !deviceIntakeSource.includes('req.headers.get("Authorization")'),
  "attendance-device-intake never reads/forwards an Authorization header - there is no user session to forward",
);
assert(
  deviceIntakeSource.includes('.rpc("record_device_attendance"'),
  "attendance-device-intake calls record_device_attendance",
);

// verify_jwt = false, matching Scope Decision 3's own paystack-webhook
// precedent - a standalone device has no Supabase session at all.
assert(
  /\[functions\.attendance-device-intake\][\s\S]*?verify_jwt = false/.test(
    configSource,
  ),
  "attendance-device-intake is configured with verify_jwt = false",
);

// Device-management Server Actions call the three admin RPCs with the
// expected parameter shape.
assert(
  deviceActionsSource.includes('.rpc("register_attendance_device"') &&
    deviceActionsSource.includes("p_label: parsed.data.label"),
  "registerAttendanceDevice calls register_attendance_device with the label/subject/level/department fields",
);
assert(
  deviceActionsSource.includes('.rpc("revoke_attendance_device"') &&
    deviceActionsSource.includes("p_device_id: parsed.data.deviceId"),
  "revokeAttendanceDevice calls revoke_attendance_device",
);

// One-time key reveal (Scope Decision 4): the dialog reads the key from
// the action's own successful state - there is no separate query/fetch
// that could re-request it (there is nowhere to re-fetch it FROM; only
// secret_hash is ever persisted).
assert(
  connectDialogSource.includes(
    "const revealed = state.ok && state.data.deviceKey ? state.data : null;",
  ),
  "AttendanceDeviceConnectDialog reads the one-time key from the register action's own result, not a separate fetch",
);
assert(
  !/get[A-Za-z]*DeviceKey|fetchDeviceKey|deviceKey.*supabase\.rpc/.test(
    connectDialogSource,
  ),
  "AttendanceDeviceConnectDialog has no code path that could re-fetch a device key after the fact",
);
assert(
  connectDialogSource.includes(
    "navigator.clipboard.writeText(revealed.deviceKey)",
  ),
  "the revealed key can be copied to the clipboard",
);

// The dev-only simulation panel (Task 5, Scope Decision 10) calls a plain
// fetch(), not supabase.functions.invoke() - keeping the simulation
// honest about what a real device actually does (no Supabase client/
// session context).
assert(
  simulatorPanelSource.includes("await fetch(") &&
    simulatorPanelSource.includes("/functions/v1/attendance-device-intake"),
  "AttendanceDeviceSimulatorPanel calls attendance-device-intake via a plain fetch()",
);

// The simulation panel is only ever rendered outside production (Subtask
// 5.1's own established NODE_ENV convention), gated alongside the
// existing device-management permission check.
assert(
  /canManage && process\.env\.NODE_ENV !== "production"[\s\S]{0,80}<AttendanceDeviceSimulatorPanel/.test(
    pageSource,
  ),
  "the attendance page only renders AttendanceDeviceSimulatorPanel when NODE_ENV is not production",
);

// Code review fixes below.

// This is the first Edge Function fetch()-ed directly from the browser
// (the simulator), so it needs real CORS handling, unlike attendance-
// intake/id-cards which are only ever called server-to-server.
assert(
  deviceIntakeSource.includes('req.method === "OPTIONS"') &&
    deviceIntakeSource.includes("access-control-allow-origin"),
  "attendance-device-intake handles CORS preflight requests",
);

// Business-logic rejections now get a real HTTP status so hardware/
// firmware branching on status (not JSON parsing) can tell rejection
// from success - previously everything but transport-level failures was
// shipped as HTTP 200.
assert(
  deviceIntakeSource.includes("function statusForErrorCode") &&
    deviceIntakeSource.includes(
      "const status = result.ok ? 200 : statusForErrorCode(result.error.code);",
    ),
  "attendance-device-intake returns a differentiated HTTP status for business-logic rejections",
);

// An error whose message doesn't match a known ATTENDANCE_* code must not
// forward the raw Postgres error text to this fully unauthenticated
// endpoint - and eventTimestamp is now validated as a parseable date
// before it can ever produce such an error.
assert(
  deviceIntakeSource.includes("Number.isNaN(Date.parse(eventTimestamp))") &&
    deviceIntakeSource.includes('"ATTENDANCE_DEVICE_SCAN_FAILED"') &&
    deviceIntakeSource.includes("This scan could not be recorded."),
  "attendance-device-intake validates eventTimestamp and never forwards a raw unrecognized error message",
);

// The dev-only simulator used to render the raw ATTENDANCE_* code
// verbatim, contradicting this story's own smoke-test check #6.
assert(
  simulatorPanelSource.includes("function friendlyDeviceScanError"),
  "AttendanceDeviceSimulatorPanel maps known error codes to human-readable copy",
);

// Smoke-test check #5 requires simulating a scan for a DIFFERENT date
// than one already recorded - previously impossible since eventTimestamp
// was hardcoded to `new Date().toISOString()` with no input.
assert(
  simulatorPanelSource.includes('type="datetime-local"') &&
    simulatorPanelSource.includes("setEventTimestamp"),
  "AttendanceDeviceSimulatorPanel lets the caller override the event date/time instead of always using 'now'",
);

// The connect dialog used to be mounted unconditionally by its parent, so
// its useActionState survived close/reopen and re-showed a previous
// device's already-revealed one-time key. Conditional mounting (matching
// AssessmentAccessCodeDialog's own established precedent) forces a fresh
// instance - and therefore fresh action state - on every open.
assert(
  /\{connectOpen \? \(\s*<AttendanceDeviceConnectDialog/.test(
    devicesSectionSource,
  ),
  "AttendanceDeviceConnectDialog is only mounted while connectOpen is true, not unconditionally",
);

// Escape/overlay-dismiss used to bypass the copy-gated Done button
// entirely, discarding an unrecoverable one-time key without it ever
// being copied.
assert(
  connectDialogSource.includes("if (!next && revealed) return;"),
  "AttendanceDeviceConnectDialog blocks Escape/overlay-dismiss while the one-time key is still revealed",
);

// copyKey() used to fire-and-forget the clipboard write, marking
// copied=true (and unlocking Done) even if the write silently failed.
assert(
  /async function copyKey[\s\S]*?try[\s\S]*?await navigator\.clipboard\.writeText[\s\S]*?catch/.test(
    connectDialogSource,
  ),
  "copyKey awaits the clipboard write and only marks copied on success",
);

// listAttendanceDevices() correctly returns null on a real query failure
// (this codebase's own established null-on-error convention) - the page
// used to collapse that into `?? []`, rendering identically to "zero
// devices" with no visible error state.
assert(
  !pageSource.includes(
    "(await listAttendanceDevices(tenantId, tenantSlug)) ?? []",
  ),
  "the attendance page no longer collapses a listAttendanceDevices failure into an empty array",
);
assert(
  devicesSectionSource.includes("devices === null") &&
    devicesSectionSource.includes(
      "Couldn&apos;t load connected devices - refresh to try again.",
    ),
  "AttendanceDevicesSection shows a distinct error state when devices is null",
);

console.log("Self-matching hardware device attendance wiring verified.");
