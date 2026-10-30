"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import type { OwnLinkedStudentAttendanceSummary } from "@/features/attendance/own-attendance-queries";

const inputClass =
  "rounded-md border bg-background px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring";

function percentLabel(rate: number | null) {
  if (rate === null) return "—";
  return `${Math.round(rate * 100)}%`;
}

// URL-backed (docs/rendering-and-interaction-patterns.md), mirroring
// AttendanceReportFilters' own convention exactly - including this
// session's own useTransition pending-state fix (Dev Notes: do not ship
// the same "stiff, no loading feedback" bug already reported twice this
// session). Owns BOTH the date-range form and the per-child "view this
// child's log" selection (a ?studentId= URL param) under one shared
// isPending indicator, since both drive the same server refetch.
export function OwnAttendanceSummary({
  tenantSlug,
  rows,
  fromDate,
  toDate,
  selectedStudentId,
}: {
  tenantSlug: string;
  rows: OwnLinkedStudentAttendanceSummary[];
  fromDate: string;
  toDate: string;
  selectedStudentId: string | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [from, setFrom] = useState(fromDate);
  const [to, setTo] = useState(toDate);
  const [isPending, startTransition] = useTransition();

  function navigate(params: URLSearchParams) {
    startTransition(() => {
      router.push(`/${tenantSlug}/my-attendance?${params.toString()}`);
    });
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams(searchParams.toString());
    params.set("fromDate", from);
    params.set("toDate", to);
    navigate(params);
  }

  function selectStudent(studentId: string) {
    if (studentId === selectedStudentId) return;
    const params = new URLSearchParams(searchParams.toString());
    params.set("studentId", studentId);
    navigate(params);
  }

  return (
    <div className="space-y-4">
      <form
        className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4"
        onSubmit={handleSubmit}
      >
        <label className="grid gap-1 text-sm font-medium">
          From
          <input
            className={inputClass}
            max={to}
            onChange={(event) => setFrom(event.target.value)}
            required
            type="date"
            value={from}
          />
        </label>

        <label className="grid gap-1 text-sm font-medium">
          To
          <input
            className={inputClass}
            min={from}
            onChange={(event) => setTo(event.target.value)}
            required
            type="date"
            value={to}
          />
        </label>

        <Button disabled={isPending} type="submit">
          {isPending ? <Spinner aria-hidden="true" label="Loading" /> : null}
          <span aria-live="polite">{isPending ? "Loading…" : "Apply"}</span>
        </Button>
      </form>

      <div
        aria-busy={isPending}
        className={cn("grid gap-3 sm:grid-cols-2", isPending && "opacity-60")}
      >
        {rows.map((row) => {
          const isSelected = row.studentId === selectedStudentId;
          return (
            <button
              className={cn(
                "flex flex-col gap-2 rounded-lg border p-4 text-left transition-colors",
                isSelected ? "border-primary bg-primary/5" : "hover:bg-accent",
              )}
              disabled={isPending}
              key={row.studentId}
              onClick={() => selectStudent(row.studentId)}
              type="button"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold">
                  {row.firstName} {row.lastName}
                </p>
                <p className="text-lg font-semibold">
                  {percentLabel(row.attendanceRate)}
                </p>
              </div>
              <div className="flex gap-4 text-sm text-muted-foreground">
                <span>{row.presentCount} present</span>
                <span>{row.absentCount} absent</span>
                <span>{row.lateCount} late</span>
              </div>
              {rows.length > 1 ? (
                <span className="text-xs font-medium text-primary">
                  {isSelected
                    ? "Viewing day-by-day log"
                    : "View day-by-day log"}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
