"use client";

import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";

import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { cn } from "@/lib/utils";
import { recordAttendance } from "@/features/attendance/actions";
import { initialRecordAttendanceState } from "@/features/attendance/action-states";
import type { AttendanceRosterEntry } from "@/features/attendance/queries";

type Status = "present" | "absent" | "late";

const STATUS_OPTIONS: { value: Status; label: string }[] = [
  { value: "present", label: "Present" },
  { value: "absent", label: "Absent" },
  { value: "late", label: "Late" },
];

function StatusToggle({
  value,
  onChange,
}: {
  value: Status | null;
  onChange: (status: Status) => void;
}) {
  return (
    <div className="inline-flex rounded-md border" role="radiogroup">
      {STATUS_OPTIONS.map((option) => (
        <button
          aria-checked={value === option.value}
          className={cn(
            "px-3 py-1.5 text-xs font-medium first:rounded-l-md last:rounded-r-md",
            value === option.value
              ? option.value === "present"
                ? "bg-emerald-600 text-white"
                : option.value === "late"
                  ? "bg-amber-500 text-white"
                  : "bg-destructive text-destructive-foreground"
              : "bg-background text-muted-foreground hover:bg-accent",
          )}
          key={option.value}
          onClick={() => onChange(option.value)}
          role="radio"
          type="button"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function AttendanceRosterForm({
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
  academicLevelId: string | null;
  departmentId: string | null;
  sessionDate: string;
  roster: AttendanceRosterEntry[];
}) {
  const [state, formAction] = useActionState(
    recordAttendance,
    initialRecordAttendanceState,
  );
  const error = state.ok === false ? state.error : null;

  // Keyed by studentId - undefined means "not yet recorded" (AC2's own
  // "blank, not pre-marked absent" requirement), distinct from any real
  // status value.
  const [marks, setMarks] = useState<Record<string, Status>>(() => {
    const initial: Record<string, Status> = {};
    for (const entry of roster) {
      if (entry.status) initial[entry.studentId] = entry.status;
    }
    return initial;
  });

  useEffect(() => {
    if (state.ok && state.message) {
      toast.success(state.message);
    }
    if (!state.ok) {
      toast.error(state.error.message);
    }
  }, [state]);

  const markedCount = Object.keys(marks).length;

  // Client-side only - the roster for a single loaded class is already
  // fully in memory, so there's no reason to round-trip for this. Filters
  // the visible list only; markedCount/roster.length (the "X of Y marked"
  // progress counter) stay against the FULL roster regardless of search,
  // since that's tracking save-readiness, not what's currently visible.
  const [search, setSearch] = useState("");
  const normalizedSearch = search.trim().toLowerCase();
  const visibleRoster = normalizedSearch
    ? roster.filter((entry) =>
        `${entry.studentFirstName} ${entry.studentLastName}`
          .toLowerCase()
          .includes(normalizedSearch),
      )
    : roster;

  return (
    <form action={formAction} className="space-y-4">
      <input name="tenantId" type="hidden" value={tenantId} />
      <input name="tenantSlug" type="hidden" value={tenantSlug} />
      <input name="subjectId" type="hidden" value={subjectId} />
      <input
        name="academicLevelId"
        type="hidden"
        value={academicLevelId ?? ""}
      />
      <input name="departmentId" type="hidden" value={departmentId ?? ""} />
      <input name="sessionDate" type="hidden" value={sessionDate} />
      <input
        name="entries"
        type="hidden"
        value={JSON.stringify(
          Object.entries(marks).map(([studentId, status]) => ({
            studentId,
            status,
          })),
        )}
      />

      {error ? (
        <FeedbackMessage tone="error">{error.message}</FeedbackMessage>
      ) : null}

      {roster.length === 0 ? (
        <p className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
          No active students match this subject, level, and department.
        </p>
      ) : (
        <>
          <label className="grid gap-1 text-sm font-medium">
            Search
            <input
              aria-label="Search this class's roster"
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring sm:max-w-xs"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Find a student"
              type="search"
              value={search}
            />
          </label>
          {visibleRoster.length === 0 ? (
            <p className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
              No student in this class matches &ldquo;{search.trim()}&rdquo;.
            </p>
          ) : (
            <ul className="grid gap-2">
              {visibleRoster.map((entry) => (
                <li
                  className="flex flex-col gap-2 rounded-lg border bg-card p-3 sm:flex-row sm:items-center sm:justify-between"
                  key={entry.studentId}
                >
                  <p className="text-sm font-medium">
                    {entry.studentFirstName} {entry.studentLastName}
                  </p>
                  <StatusToggle
                    onChange={(status) =>
                      setMarks((prev) => ({
                        ...prev,
                        [entry.studentId]: status,
                      }))
                    }
                    value={marks[entry.studentId] ?? null}
                  />
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <div className="flex items-center gap-3">
        <PendingButton disabled={markedCount === 0} pendingLabel="Saving">
          Save attendance
        </PendingButton>
        {roster.length > 0 ? (
          <span className="text-xs text-muted-foreground">
            {markedCount} of {roster.length} marked
          </span>
        ) : null}
      </div>
    </form>
  );
}
