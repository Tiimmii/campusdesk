"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  listStudentAttendanceSummary,
  type StudentAttendanceSummaryRow,
} from "@/features/attendance/report-queries";

const SEARCH_DEBOUNCE_MS = 350;

const inputClass =
  "h-10 w-full max-w-sm rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function percent(rate: number | null) {
  return rate == null ? "-" : `${Math.round(rate * 100)}%`;
}

// Subtask 3.4 - a browsing view (search-as-you-type over
// list_student_attendance_summary), not a picker - no selection/submit
// step, mirrors the debounce shape FingerprintEnrollmentDialog's own
// search input already established in this feature.
export function AttendanceStudentReportTable({
  tenantId,
  tenantSlug,
  fromDate,
  toDate,
  academicLevelId,
  departmentId,
}: {
  tenantId: string;
  tenantSlug: string;
  fromDate: string;
  toDate: string;
  academicLevelId: string | null;
  departmentId: string | null;
}) {
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<StudentAttendanceSummaryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const searchDebounceRef = useRef<number | null>(null);
  const requestIdRef = useRef(0);

  function fetchRows(term: string) {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    listStudentAttendanceSummary({
      tenantId,
      tenantSlug,
      fromDate,
      toDate,
      academicLevelId,
      departmentId,
      search: term || undefined,
    })
      .then((result) => {
        if (requestId !== requestIdRef.current) return;
        if (!result.ok) {
          toast.error(result.error.message);
          setRows([]);
          return;
        }
        setRows(result.data);
      })
      .finally(() => {
        if (requestId === requestIdRef.current) setLoading(false);
      });
  }

  useEffect(() => {
    fetchRows(search);
    // Re-fetch whenever the active report filters change (not just on
    // search input), so this table always matches the charts above it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, tenantSlug, fromDate, toDate, academicLevelId, departmentId]);

  // Code review fix: a pending debounced search could fire after this
  // component unmounts (e.g. navigating away mid-debounce), calling
  // setRows/setLoading on an unmounted instance.
  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) {
        window.clearTimeout(searchDebounceRef.current);
      }
    };
  }, []);

  function handleSearchChange(value: string) {
    setSearch(value);
    if (searchDebounceRef.current) {
      window.clearTimeout(searchDebounceRef.current);
    }
    searchDebounceRef.current = window.setTimeout(() => {
      searchDebounceRef.current = null;
      fetchRows(value.trim());
    }, SEARCH_DEBOUNCE_MS);
  }

  return (
    <div className="space-y-3 rounded-lg border bg-card p-4">
      <div>
        <p className="text-sm font-medium">By student</p>
        <p className="text-sm text-muted-foreground">
          Search any active student to see their present/absent/late counts for
          this range.
        </p>
      </div>

      <input
        className={inputClass}
        onChange={(event) => handleSearchChange(event.target.value)}
        placeholder="Search by name or admission number"
        value={search}
      />

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Student</th>
              <th className="px-3 py-2">Class</th>
              <th className="px-3 py-2">Department</th>
              <th className="px-3 py-2 text-right">Present</th>
              <th className="px-3 py-2 text-right">Absent</th>
              <th className="px-3 py-2 text-right">Late</th>
              <th className="px-3 py-2 text-right">Rate</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td
                  className="px-3 py-6 text-center text-muted-foreground"
                  colSpan={7}
                >
                  Loading…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td
                  className="px-3 py-6 text-center text-muted-foreground"
                  colSpan={7}
                >
                  No students found.
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr className="border-t" key={row.studentId}>
                  <td className="px-3 py-2">
                    {row.firstName} {row.lastName}
                    {row.admissionNumber ? (
                      <span className="ml-1 text-xs text-muted-foreground">
                        ({row.admissionNumber})
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">{row.academicLevelName ?? "-"}</td>
                  <td className="px-3 py-2">{row.departmentName ?? "-"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {row.presentCount}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {row.absentCount}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {row.lateCount}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {percent(row.attendanceRate)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
