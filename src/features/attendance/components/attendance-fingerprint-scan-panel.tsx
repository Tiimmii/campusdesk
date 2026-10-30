"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { devSimulatedFingerprintCapture } from "@/features/attendance/dev-fingerprint-simulation";
import { recordFingerprintAttendance } from "@/features/attendance/actions";
import type { AttendanceRosterEntry } from "@/features/attendance/queries";

type ScannedEntry = {
  studentId: string;
  name: string;
  alreadyRecorded: boolean;
};

const inputClass =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring sm:max-w-xs";

// Live user follow-up (2026-10-03): the real-hardware capture path (a
// vendor scanner's local capture service posting a value here) was never
// actually built - this always only accepted a pasted/typed string, which
// read as a working feature when it never was one for any real deployment.
// Flagged, not silently decided: genuinely automatic capture needs a
// specific scanner vendor's local service integrated against (no browser
// can talk to a USB fingerprint reader's SDK directly - see
// deferred-work.md's "s17-4 live follow-up" entry for the full design
// question), which can't be built blind without a real device to test
// against. Production now says so plainly instead of showing a text box
// that implied manual paste was the intended real flow. Dev keeps the
// exact same downstream pipeline (recordFingerprintAttendance -> matching
// -> recording) exercised end to end - only the "how does a capture value
// get here" step is simulated, via one click per roster student instead of
// the old two-step type-an-id-then-click flow.
export function AttendanceFingerprintScanPanel({
  tenantId,
  tenantSlug,
  subjectId,
  academicLevelId,
  departmentId,
  sessionDate,
  roster,
}: {
  tenantId: string;
  tenantSlug: string;
  subjectId: string;
  academicLevelId: string;
  departmentId: string | null;
  sessionDate: string;
  roster: AttendanceRosterEntry[];
}) {
  const [search, setSearch] = useState("");
  const [submittingStudentId, setSubmittingStudentId] = useState<string | null>(
    null,
  );
  const [scanned, setScanned] = useState<ScannedEntry[]>([]);

  const normalizedSearch = search.trim().toLowerCase();
  const visibleRoster = normalizedSearch
    ? roster.filter((entry) =>
        `${entry.studentFirstName} ${entry.studentLastName}`
          .toLowerCase()
          .includes(normalizedSearch),
      )
    : roster;

  async function handleSimulate(studentId: string) {
    if (submittingStudentId) return;
    setSubmittingStudentId(studentId);
    try {
      const result = await recordFingerprintAttendance({
        tenantId,
        tenantSlug,
        subjectId,
        academicLevelId,
        departmentId,
        sessionDate,
        capture: devSimulatedFingerprintCapture(studentId),
      });

      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }

      if (!result.data.matched) {
        // Only reachable if this student was never enrolled with a
        // simulated capture (enroll them first via the Fingerprint
        // section's own dev-only "Use test fingerprint" button).
        toast.message("No enrolled template to match for that student.");
        return;
      }

      const name = `${result.data.studentFirstName} ${result.data.studentLastName}`;
      toast[result.data.alreadyRecorded ? "message" : "success"](
        `${name}: ${result.data.alreadyRecorded ? "Already recorded" : "Marked present"}`,
      );
      setScanned((prev) => [
        {
          studentId: result.data.studentId as string,
          name,
          alreadyRecorded: result.data.alreadyRecorded,
        },
        ...prev.filter((entry) => entry.studentId !== result.data.studentId),
      ]);
    } catch {
      toast.error("That scan could not be processed. Try again.");
    } finally {
      setSubmittingStudentId(null);
    }
  }

  if (process.env.NODE_ENV === "production") {
    return (
      <div className="space-y-2 rounded-lg border bg-card p-4">
        <p className="text-sm font-medium">Scan a fingerprint</p>
        <p className="text-sm text-muted-foreground">
          Fingerprint scanning needs a compatible scanner connected to this
          device, which isn&apos;t set up yet. Use Manual or Scan QR for now.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4">
      <div>
        <p className="text-sm font-medium">Simulate a fingerprint scan</p>
        <p className="text-xs text-muted-foreground">
          Dev only - real hardware capture isn&apos;t built yet. Click a student
          to simulate scanning their (dev-enrolled) fingerprint.
        </p>
      </div>

      {roster.length > 0 ? (
        <input
          aria-label="Search this class's roster"
          className={inputClass}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Find a student"
          type="search"
          value={search}
        />
      ) : null}

      {roster.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No active students match this subject, level, and department.
        </p>
      ) : visibleRoster.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No student in this class matches &ldquo;{search.trim()}&rdquo;.
        </p>
      ) : (
        <ul className="grid gap-2">
          {visibleRoster.map((entry) => (
            <li
              className="flex items-center justify-between gap-2 rounded-lg border bg-background p-3"
              key={entry.studentId}
            >
              <span className="text-sm font-medium">
                {entry.studentFirstName} {entry.studentLastName}
              </span>
              <Button
                disabled={submittingStudentId !== null}
                onClick={() => void handleSimulate(entry.studentId)}
                size="sm"
                type="button"
                variant="outline"
              >
                {submittingStudentId === entry.studentId
                  ? "Scanning…"
                  : "Simulate scan"}
              </Button>
            </li>
          ))}
        </ul>
      )}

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
