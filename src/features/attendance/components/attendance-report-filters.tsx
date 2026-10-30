"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

const inputClass =
  "rounded-md border bg-background px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring";

// URL-backed (docs/rendering-and-interaction-patterns.md), matching
// AttendanceSlotPicker's own convention - a filtered report view is
// shareable/deep-linkable (e.g. "last term's JSS1 attendance"), not
// local-only UI state that resets on refresh.
export function AttendanceReportFilters({
  tenantSlug,
  academicLevels,
  departments,
  fromDate,
  toDate,
  academicLevelId,
  departmentId,
}: {
  tenantSlug: string;
  academicLevels: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  fromDate: string;
  toDate: string;
  academicLevelId: string;
  departmentId: string;
}) {
  const router = useRouter();
  const [from, setFrom] = useState(fromDate);
  const [to, setTo] = useState(toDate);
  const [academicLevel, setAcademicLevel] = useState(academicLevelId);
  const [department, setDepartment] = useState(departmentId);
  // User-reported bug: same root cause as AttendanceSlotPicker's own
  // "Load class" button - a plain router.push() gave zero visual feedback
  // while the dashboard/charts/student table below re-fetched for the new
  // filters. Same useTransition fix.
  const [isPending, startTransition] = useTransition();

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams();
    params.set("fromDate", from);
    params.set("toDate", to);
    if (academicLevel) params.set("academicLevelId", academicLevel);
    if (department) params.set("departmentId", department);
    startTransition(() => {
      router.push(`/${tenantSlug}/attendance/reports?${params.toString()}`);
    });
  }

  return (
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

      <label className="grid gap-1 text-sm font-medium">
        Academic level
        <select
          className={inputClass}
          onChange={(event) => setAcademicLevel(event.target.value)}
          value={academicLevel}
        >
          <option value="">Every level</option>
          {academicLevels.map((level) => (
            <option key={level.id} value={level.id}>
              {level.name}
            </option>
          ))}
        </select>
      </label>

      <label className="grid gap-1 text-sm font-medium">
        Department
        <select
          className={inputClass}
          onChange={(event) => setDepartment(event.target.value)}
          value={department}
        >
          <option value="">Every department</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>

      <Button disabled={isPending} type="submit">
        {isPending ? <Spinner aria-hidden="true" label="Loading" /> : null}
        <span aria-live="polite">{isPending ? "Loading…" : "Apply"}</span>
      </Button>
    </form>
  );
}
