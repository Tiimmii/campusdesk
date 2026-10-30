"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";

const inputClass =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring";

type ApiResponse<T> =
  | { ok: true; data: T; message?: string; requestId: string }
  | {
      ok: false;
      error: { code: string; message: string; details?: unknown };
      requestId: string;
    };

type SimulatedScanResult = {
  attendanceSessionId: string;
  studentId: string;
  studentFirstName: string;
  studentLastName: string;
  alreadyRecorded: boolean;
};

// Code review fix: this panel used to render the raw ATTENDANCE_* code
// string returned by the Edge Function directly, contradicting this
// story's own human-smoke-test check #6 ("a message that the student
// isn't expected in this class"). Kept local (not imported from
// attendance-action-helpers.ts's mapAttendanceRpcError) because that
// module transitively imports "server-only" - importing it as a value
// into this client component would break the build, the same trap this
// codebase has already hit once before (custom-roles' own
// permission-grouping split).
function friendlyDeviceScanError(code: string, message: string): string {
  switch (code) {
    case "ATTENDANCE_DEVICE_KEY_INVALID":
      return "That device key isn't recognized.";
    case "ATTENDANCE_DEVICE_REVOKED":
      return "This device's key has been revoked.";
    case "ATTENDANCE_QR_TOKEN_INVALID":
      return "That QR code isn't recognized.";
    case "ATTENDANCE_QR_STUDENT_NOT_IN_ROSTER":
      return "This student isn't expected in this class.";
    case "ATTENDANCE_SESSION_DATE_REQUIRED":
      return "Choose an event date/time.";
    case "ATTENDANCE_SESSION_DATE_IN_FUTURE":
      return "The event date/time can't be in the future.";
    case "ATTENDANCE_TENANT_SUSPENDED":
    case "ATTENDANCE_TENANT_NOT_ACTIVE":
      return "This school workspace is unavailable right now.";
    case "ATTENDANCE_MODULE_DISABLED":
      return "Attendance is not enabled for this tenant.";
    case "ATTENDANCE_DEVICE_INVALID_REQUEST":
      return "Fill in every field with a valid value.";
    default:
      return message;
  }
}

// Task 5 (Scope Decision 10, project memory: hardware device attendance
// simulation plan) - dev-only, hidden in production (gated by the page
// itself checking process.env.NODE_ENV, matching this codebase's own
// established convention - src/lib/errors/action-result.ts,
// src/lib/email/resend.ts). Only the "hardware recognized a person" step
// is faked (there is no real device to press a button on) - this sends a
// REAL request at the REAL attendance-device-intake function, exercising
// the actual record_device_attendance RPC/roster/idempotency pipeline
// end to end. Deliberately calls a plain fetch(), not
// supabase.functions.invoke() (which assumes a Supabase client/session
// context a simulated "device" doesn't have either) - a real device
// integration would do exactly this same fetch, just with real hardware
// providing the qrToken instead of a pasted value.
function nowForDatetimeLocalInput(): string {
  const now = new Date();
  now.setSeconds(0, 0);
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

export function AttendanceDeviceSimulatorPanel() {
  const [deviceKey, setDeviceKey] = useState("");
  const [qrToken, setQrToken] = useState("");
  // Code review fix: this was hardcoded to `new Date().toISOString()` with
  // no input, making the story's own smoke-test check #5 ("simulate a
  // device scan for that same [different] date") impossible to run as
  // written. Defaults to now, overridable for testing a different date.
  const [eventTimestamp, setEventTimestamp] = useState(
    nowForDatetimeLocalInput,
  );
  const [isSending, setIsSending] = useState(false);
  const [result, setResult] = useState<
    | { kind: "success"; data: SimulatedScanResult }
    | { kind: "error"; message: string }
    | null
  >(null);

  async function handleSimulate() {
    setIsSending(true);
    setResult(null);
    try {
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
      if (!supabaseUrl || !anonKey) {
        setResult({
          kind: "error",
          message: "Supabase environment variables are not configured.",
        });
        return;
      }

      const response = await fetch(
        `${supabaseUrl}/functions/v1/attendance-device-intake`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            apikey: anonKey,
            authorization: `Bearer ${anonKey}`,
          },
          body: JSON.stringify({
            deviceKey,
            qrToken,
            eventTimestamp: new Date(eventTimestamp).toISOString(),
          }),
        },
      );
      const body = (await response.json()) as ApiResponse<SimulatedScanResult>;

      if (!body.ok) {
        const message = friendlyDeviceScanError(
          body.error.code,
          body.error.message,
        );
        setResult({ kind: "error", message });
        toast.error(message);
        return;
      }

      setResult({ kind: "success", data: body.data });
      toast.success(
        body.data.alreadyRecorded ? "Already recorded." : "Marked present.",
      );
    } catch {
      setResult({
        kind: "error",
        message: "Could not reach the simulated device endpoint.",
      });
    } finally {
      setIsSending(false);
    }
  }

  return (
    <div className="space-y-4 rounded-lg border border-dashed bg-muted/20 p-4">
      <div>
        <p className="text-sm font-medium">Simulate a device scan (dev only)</p>
        <p className="text-sm text-muted-foreground">
          No real hardware exists yet - this sends a real event through the real
          attendance-device-intake function, exercising the actual recording
          pipeline end to end.
        </p>
      </div>

      <label className="grid gap-1 text-sm font-medium">
        Device key
        <input
          className={inputClass}
          onChange={(event) => setDeviceKey(event.target.value)}
          placeholder="publicId.secret, from Connect a device"
          value={deviceKey}
        />
      </label>

      <label className="grid gap-1 text-sm font-medium">
        Student QR token
        <input
          className={inputClass}
          onChange={(event) => setQrToken(event.target.value)}
          placeholder="A student's issued qr_token"
          value={qrToken}
        />
      </label>

      <label className="grid gap-1 text-sm font-medium">
        Event date/time
        <input
          className={inputClass}
          max={nowForDatetimeLocalInput()}
          onChange={(event) => setEventTimestamp(event.target.value)}
          type="datetime-local"
          value={eventTimestamp}
        />
      </label>

      <Button
        disabled={isSending || !deviceKey || !qrToken || !eventTimestamp}
        onClick={handleSimulate}
        type="button"
      >
        {isSending ? "Simulating…" : "Simulate scan"}
      </Button>

      {result?.kind === "success" ? (
        <FeedbackMessage tone="success">
          {result.data.studentFirstName} {result.data.studentLastName}:{" "}
          {result.data.alreadyRecorded ? "Already recorded" : "Marked present"}
        </FeedbackMessage>
      ) : null}
      {result?.kind === "error" ? (
        <FeedbackMessage tone="error">{result.message}</FeedbackMessage>
      ) : null}
    </div>
  );
}
