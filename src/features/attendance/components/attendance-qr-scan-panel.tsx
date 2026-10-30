"use client";

import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2 } from "lucide-react";
import type { Html5Qrcode as Html5QrcodeType } from "html5-qrcode";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { recordQrAttendance } from "@/features/attendance/actions";

type ScannedEntry = {
  studentId: string;
  name: string;
  alreadyRecorded: boolean;
};

// "confirmed": live between a successful scan and the user choosing to
// scan the next student - the camera is stopped (closed, per the user's
// own request) and a checked confirmation card shows instead, so the
// actor gets an unambiguous "that worked" moment before presenting the
// next card, rather than the camera continuing to decode in the
// background while a toast silently appears.
type ScanStatus = "idle" | "starting" | "running" | "confirmed" | "stopping";

// Code review fix: html5-qrcode reads the scan-region container's
// clientWidth/clientHeight when start() is called to size its internal
// video/canvas - if the container is still display:none at that moment
// (as it was when visibility was driven by the post-start "running"
// state), it can initialize at 0x0 and silently never decode anything,
// even though the camera light turns on. "starting" now makes the
// container visible BEFORE start() is invoked (the state update commits
// synchronously before the effect below runs it), so the container
// always has real dimensions by the time html5-qrcode reads them.

// Code review fix: a card held continuously in front of the camera would
// otherwise re-trigger a fresh recordQrAttendance round trip on every
// decode cycle (~every 100ms at fps:10) once the previous call finished -
// harmless given the RPC's own idempotency, but needless load and toast
// spam. This cooldown only suppresses an immediate repeat of the SAME
// token; a different card scanned right after is still processed.
const RESCAN_COOLDOWN_MS = 1500;

// Task 5, Subtask 5.2 - camera-based scanning via html5-qrcode (Scope
// Decision 12), used directly (not Html5QrcodeScanner) so this component
// owns its own present/already-recorded/error feedback and running scan
// list, matching this codebase's own toast/feedback conventions rather
// than the library's built-in UI chrome.
export function AttendanceQrScanPanel({
  tenantId,
  tenantSlug,
  subjectId,
  academicLevelId,
  departmentId,
  sessionDate,
}: {
  tenantId: string;
  tenantSlug: string;
  subjectId: string;
  academicLevelId: string | null;
  departmentId: string | null;
  sessionDate: string;
}) {
  // Code review fix: a static, non-unique id risked a rapid slot switch
  // (which remounts this component via the parent's own `key`) attaching
  // a new scanner to a stale, still-tearing-down DOM node sharing the
  // same id. useId() gives every mounted instance its own id.
  const scanRegionId = useId();
  const [status, setStatus] = useState<ScanStatus>("idle");
  const [scanned, setScanned] = useState<ScannedEntry[]>([]);
  const [lastResult, setLastResult] = useState<{
    name: string;
    alreadyRecorded: boolean;
  } | null>(null);
  // Guards against overlapping decode callbacks - the camera keeps
  // decoding frames continuously, but a scan already being recorded must
  // finish (and revalidate) before the next decode is acted on.
  const processingRef = useRef(false);
  const lastDecodedRef = useRef<{ token: string; at: number } | null>(null);
  const scannerRef = useRef<Html5QrcodeType | null>(null);
  // Code review fix: tracks whether this instance is still mounted, so a
  // scanner.start() that resolves after an unmount/mode-switch (while it
  // was still in flight) tears its just-opened camera stream back down
  // instead of setting "running" state nobody can see or ever stop.
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function handleDecoded(token: string) {
    if (processingRef.current) return;
    const last = lastDecodedRef.current;
    if (
      last &&
      last.token === token &&
      Date.now() - last.at < RESCAN_COOLDOWN_MS
    ) {
      return;
    }
    processingRef.current = true;
    try {
      const result = await recordQrAttendance({
        tenantId,
        tenantSlug,
        subjectId,
        academicLevelId,
        departmentId,
        sessionDate,
        qrToken: token,
      });

      lastDecodedRef.current = { token, at: Date.now() };

      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }

      const name = `${result.data.studentFirstName} ${result.data.studentLastName}`;
      toast[result.data.alreadyRecorded ? "message" : "success"](
        `${name}: ${result.data.alreadyRecorded ? "Already recorded" : "Marked present"}`,
      );
      setScanned((prev) => [
        {
          studentId: result.data.studentId,
          name,
          alreadyRecorded: result.data.alreadyRecorded,
        },
        ...prev.filter((entry) => entry.studentId !== result.data.studentId),
      ]);
      // A resolved scan (present or already-recorded, either way a real
      // result) closes the camera and shows the confirmation card - an
      // RPC error below does NOT do this, so a transient failure can be
      // retried immediately without an extra click.
      setLastResult({ name, alreadyRecorded: result.data.alreadyRecorded });
      await teardownScanner();
      if (mountedRef.current) setStatus("confirmed");
    } catch {
      // Code review fix: previously only try/finally - any exception
      // outside the awaited call (a state-setter throwing, an unexpected
      // response shape) became an unhandled rejection with zero user
      // feedback. The scan just silently produced nothing.
      toast.error("That scan could not be processed. Try again.");
    } finally {
      processingRef.current = false;
    }
  }

  async function startScanning() {
    const { Html5Qrcode } = await import("html5-qrcode");
    const scanner = new Html5Qrcode(scanRegionId);
    scannerRef.current = scanner;
    try {
      await scanner.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: 220 },
        (decodedText: string) => {
          void handleDecoded(decodedText);
        },
        // Per-frame decode failures are expected constantly while no code
        // is in view - not an error worth surfacing.
        () => {},
      );
      if (!mountedRef.current) {
        try {
          await scanner.stop();
          scanner.clear();
        } catch {
          // best effort teardown of a stream nobody can see anymore
        }
        return;
      }
      setStatus("running");
    } catch (error) {
      if (!mountedRef.current) return;
      setStatus("idle");
      toast.error(cameraErrorMessage(error));
    }
  }

  // Camera teardown only - does not touch `status`, since callers need
  // different post-teardown states (idle for an explicit "Stop scanning",
  // confirmed for a resolved scan).
  async function teardownScanner() {
    const scanner = scannerRef.current;
    scannerRef.current = null;
    if (scanner) {
      try {
        await scanner.stop();
        scanner.clear();
      } catch {
        // Already stopped/torn down - nothing to do.
      }
    }
  }

  async function stopScanning() {
    await teardownScanner();
    if (mountedRef.current) setStatus("idle");
  }

  useEffect(() => {
    return () => {
      void stopScanning();
    };
    // Intentionally runs teardown only on unmount, using whatever
    // scannerRef/mountedRef hold at that time.
  }, []);

  // Code review fix: starting/stopping is now driven by `status` rather
  // than calling startScanning()/stopScanning() straight from onClick, so
  // a rapid double-click can't construct a second Html5Qrcode instance
  // (and orphan the first one's camera stream) while the first call is
  // still in flight - the button is disabled and the toggle handler
  // itself ignores clicks during "starting"/"stopping".
  useEffect(() => {
    if (status !== "starting") return;
    void startScanning();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  function handleToggle() {
    if (status === "starting" || status === "stopping") return;
    if (status === "running") {
      setStatus("stopping");
      void stopScanning();
      return;
    }
    // "confirmed" already has no live camera to tear down - just resets
    // the session (same end state "Stop scanning" always lands on).
    if (status === "confirmed") {
      setLastResult(null);
      setStatus("idle");
      return;
    }
    setStatus("starting");
  }

  function handleScanAnother() {
    setLastResult(null);
    setStatus("starting");
  }

  const isVisible = status === "starting" || status === "running";
  const isRunning = status === "running";
  // "confirmed" keeps the session semantically active (no live camera, but
  // the actor is still mid-flow) - "Stop scanning" stays the top button's
  // label/affordance there too, distinct from the inline "Scan another"
  // button that resumes the camera for the next student.
  const isSessionActive = isRunning || status === "confirmed";

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">Scan student QR codes</p>
        <Button
          disabled={status === "starting" || status === "stopping"}
          onClick={handleToggle}
          type="button"
          variant={isSessionActive ? "outline" : "default"}
        >
          {isSessionActive ? "Stop scanning" : "Start scanning"}
        </Button>
      </div>

      <div
        className={cn("overflow-hidden rounded-lg", !isVisible && "hidden")}
        id={scanRegionId}
      />

      {status === "confirmed" && lastResult ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-emerald-600/30 bg-emerald-50 p-6 text-center dark:bg-emerald-950/30">
          <CheckCircle2
            aria-hidden="true"
            className="size-10 text-emerald-600"
          />
          <p className="text-sm font-medium">
            {lastResult.name}
            <span className="block font-normal text-muted-foreground">
              {lastResult.alreadyRecorded
                ? "Already recorded"
                : "Marked present"}
            </span>
          </p>
          <Button onClick={handleScanAnother} type="button">
            Scan another student
          </Button>
        </div>
      ) : null}

      {status === "idle" ? (
        <p className="text-sm text-muted-foreground">
          Start scanning, then hold each student&apos;s ID card up to the
          camera.
        </p>
      ) : null}

      {scanned.length > 0 ? (
        <ul className="space-y-1 text-sm">
          {scanned.map((entry) => (
            <li
              className="flex items-center justify-between rounded-md border bg-background px-3 py-2"
              key={entry.studentId}
            >
              <span>{entry.name}</span>
              <span
                className={
                  entry.alreadyRecorded
                    ? "text-muted-foreground"
                    : "text-emerald-600"
                }
              >
                {entry.alreadyRecorded ? "Already recorded" : "Marked present"}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

// Code review fix: the old catch showed the same "Check permissions and
// try again." toast for every failure mode, including no-camera-hardware
// and insecure-context (non-HTTPS) cases where no permission prompt will
// ever appear, making that copy actively misleading.
function cameraErrorMessage(error: unknown): string {
  const name =
    error instanceof DOMException
      ? error.name
      : error && typeof error === "object" && "name" in error
        ? String((error as { name?: unknown }).name)
        : undefined;

  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Camera access was denied. Allow camera permission and try again.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No usable camera was found on this device.";
  }
  if (typeof window !== "undefined" && !window.isSecureContext) {
    return "Camera scanning requires a secure (HTTPS) connection.";
  }
  return "Could not access the camera. Check permissions and try again.";
}
