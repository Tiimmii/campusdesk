import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { OwnLinkedStudentAttendanceLogEntry } from "@/features/attendance/own-attendance-queries";

// Code review fix: "late" previously fell into the same generic "default"
// styling as any unrecognized/future status value would, defeating the
// whole point of a log whose job is letting a parent tell outcomes apart
// at a glance. attendance_records.status is DB-constrained to exactly
// present/absent/late (000168's own check constraint) - there is no
// genuine "unknown" status reachable here, but "late" still deserves its
// own distinct color, not "whatever's left over." The Badge component has
// no dedicated amber/warning variant, so this layers amber tokens on via
// className (cn() resolves the conflict with the base "default" classes),
// matching the border/25-bg/10-text shape success/destructive already use.
function statusVariant(status: string) {
  if (status === "present") return "success" as const;
  if (status === "absent") return "destructive" as const;
  return "default" as const;
}

function statusClassName(status: string) {
  if (status === "late") {
    return "border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400";
  }
  return undefined;
}

const METHOD_LABELS: Record<string, string> = {
  manual: "Manual",
  qr: "QR code",
  device: "Device",
  fingerprint: "Fingerprint",
};

// Purely presentational - no interactivity of its own, so this stays a
// plain Server Component (no "use client"). The parent, OwnAttendanceSummary,
// owns which student's log this is for via the URL.
export function OwnAttendanceLog({
  studentName,
  entries,
}: {
  studentName: string;
  entries: OwnLinkedStudentAttendanceLogEntry[];
}) {
  return (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold tracking-normal">
        {studentName}&apos;s day-by-day log
      </h2>
      {entries.length === 0 ? (
        <p className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
          No attendance recorded for this date range.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Subject</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Method</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((entry, index) => (
                <TableRow
                  key={`${entry.sessionDate}-${entry.subjectName}-${index}`}
                >
                  <TableCell>{entry.sessionDate}</TableCell>
                  <TableCell>{entry.subjectName}</TableCell>
                  <TableCell>
                    <Badge
                      className={statusClassName(entry.status)}
                      variant={statusVariant(entry.status)}
                    >
                      {entry.status}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {METHOD_LABELS[entry.method] ?? entry.method}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
